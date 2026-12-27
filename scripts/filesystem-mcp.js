// Native filesystem MCP tools — replaces the third-party @modelcontextprotocol/server-filesystem
// child. Security logic (symlink-safe path validation, atomic write) ported from that package's
// lib.js/path-validation.js, layered on roots.js:resolveRealUnderRoot() instead of a spawn-time-frozen
// allowedDirectories array, so a folder edit in the panel takes effect on the next call like every
// other tool (docs/plan/done/2.0.0-improve.md #7).
//
// Tool surface is trimmed from the original 14 to 7: list_directory/list_directory_with_sizes/
// directory_tree/search_files are dropped — README/the AI instruction prompt already forbid them in
// favor of find_path/search_content (search-mcp.js), which return both files and directories,
// whole-tree, in one call. read_file (deprecated alias), read_multiple_files, and read_media_file are
// dropped as YAGNI; all three are cheap to add back if a real need shows up.
import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import readline from 'node:readline';
import { StringDecoder } from 'node:string_decoder';
import { randomBytes } from 'node:crypto';
import { createTwoFilesPatch } from 'diff';
import { z } from 'zod';
import { getRoots, resolveRealUnderRoot, resolveRealWritable, resolveRealWritableDir, refuseRedactedWrite } from './roots.js';
import { ok, fail } from './mcp-tool.js';
import { acceptSessionPath, shapeNote } from './session-file.js';

const normalizeLineEndings = (text) => text.replace(/\r\n/g, '\n');

function createUnifiedDiff(original, modified, filepath) {
  return createTwoFilesPatch(filepath, filepath, normalizeLineEndings(original), normalizeLineEndings(modified), 'original', 'modified');
}

const LINE_COUNT_SIZE_LIMIT = 2 * 1024 * 1024;

// Memory-efficient tail: collects raw chunks from the end before UTF-8 decoding so multi-byte sequences never split across chunk boundaries.
async function tailFile(filePath, numLines) {
  if (numLines <= 0) return '';
  const CHUNK_SIZE = 1024;
  const { size: fileSize } = await fs.stat(filePath);
  if (fileSize === 0) return '';
  const handle = await fs.open(filePath, 'r');
  try {
    const chunks = [];
    let position = fileSize;
    let newlines = 0;
    const chunk = Buffer.alloc(CHUNK_SIZE);
    while (position > 0 && newlines <= numLines) {
      const size = Math.min(CHUNK_SIZE, position);
      position -= size;
      const { bytesRead } = await handle.read(chunk, 0, size, position);
      if (!bytesRead) break;
      const slice = Buffer.from(chunk.subarray(0, bytesRead));
      for (let i = 0; i < slice.length; i++) if (slice[i] === 0x0a) newlines++;
      chunks.push(slice);
    }
    let buf = Buffer.concat(chunks.reverse());
    if (position > 0) {
      const firstNl = buf.indexOf(0x0a);
      if (firstNl !== -1) buf = buf.subarray(firstNl + 1);
    }
    return normalizeLineEndings(buf.toString('utf-8')).split('\n').slice(-numLines).join('\n');
  } finally {
    await handle.close();
  }
}

async function headFile(filePath, numLines) {
  if (numLines <= 0) return '';
  const handle = await fs.open(filePath, 'r');
  try {
    const lines = [];
    const decoder = new StringDecoder('utf8');
    let buffer = '';
    let offset = 0;
    const chunk = Buffer.alloc(1024);
    while (lines.length < numLines) {
      const { bytesRead } = await handle.read(chunk, 0, chunk.length, offset);
      if (!bytesRead) {
        buffer += decoder.end();
        break;
      }
      offset += bytesRead;
      buffer += decoder.write(chunk.subarray(0, bytesRead));
      const newlineIdx = buffer.lastIndexOf('\n');
      if (newlineIdx !== -1) {
        const complete = buffer.slice(0, newlineIdx).split('\n');
        buffer = buffer.slice(newlineIdx + 1);
        for (const line of complete) {
          lines.push(line.replace(/\r$/, ''));
          if (lines.length >= numLines) break;
        }
      }
    }
    if (buffer.length && lines.length < numLines) lines.push(buffer.replace(/\r$/, ''));
    return lines.join('\n');
  } finally {
    await handle.close();
  }
}

function countFileLines(filePath) {
  return new Promise((resolve, reject) => {
    let newlines = 0;
    let totalBytes = 0;
    let lastByte = -1;
    const stream = fsSync.createReadStream(filePath);
    stream.on('data', (buf) => {
      totalBytes += buf.length;
      if (buf.length) lastByte = buf[buf.length - 1];
      for (let i = 0; i < buf.length; i++) if (buf[i] === 0x0a) newlines++;
    });
    stream.on('error', reject);
    stream.on('end', () => resolve(totalBytes === 0 ? 0 : newlines + (lastByte === 0x0a ? 0 : 1)));
  });
}

async function readLineRange(filePath, startLine = 1, endLine = Infinity) {
  const { size } = await fs.stat(filePath);
  const endLabel = Number.isFinite(endLine) ? endLine : 'EOF';
  if (size === 0) return `[lines ${startLine}–${endLabel}: beyond EOF (file has 0 lines)]`;
  const stream = fsSync.createReadStream(filePath, { encoding: 'utf8' });
  const rl = readline.createInterface({ input: stream, crlfDelay: Infinity });
  const collected = [];
  let lineNum = 0;
  let hasMore = false;
  try {
    for await (const line of rl) {
      lineNum++;
      if (lineNum < startLine) continue;
      if (lineNum <= endLine) {
        collected.push(line);
      } else {
        hasMore = true;
        break;
      }
    }
  } finally {
    rl.close();
    stream.destroy();
  }
  if (!collected.length) return `[lines ${startLine}–${endLabel}: beyond EOF (file has ${lineNum} lines)]`;
  const actualEnd = startLine + collected.length - 1;
  const body = collected.join('\n');
  if (size <= LINE_COUNT_SIZE_LIMIT) {
    const totalLines = hasMore ? await countFileLines(filePath) : actualEnd;
    return `[lines ${startLine}–${actualEnd} of ${totalLines}]\n${body}`;
  }
  if (hasMore) return `[lines ${startLine}–${actualEnd}; more lines follow — ${(size / 1024 / 1024).toFixed(1)} MB]\n${body}`;
  return `[lines ${startLine}–${actualEnd} of ${actualEnd} (EOF)]\n${body}`;
}

// 'wx' fails if the target already exists (including as a symlink) — no silent follow-through a
// pre-existing symlink. On EEXIST, write to a random temp path and atomically rename over the
// target: rename replaces the destination without following it as a symlink, closing the TOCTOU gap
// between resolveRealUnderRoot()'s check and the actual write.
async function writeFileAtomic(filePath, content) {
  try {
    await fs.writeFile(filePath, content, { encoding: 'utf-8', flag: 'wx' });
    return;
  } catch (e) {
    if (e.code !== 'EEXIST') throw e;
  }
  const tempPath = `${filePath}.${randomBytes(16).toString('hex')}.tmp`;
  try {
    await fs.writeFile(tempPath, content, 'utf-8');
    // The temp file is born with the umask's mode; carry the replaced file's, or a rewrite drops a script's exec bit and widens a 0600 file.
    await fs.chmod(tempPath, (await fs.stat(filePath)).mode & 0o7777);
    await fs.rename(tempPath, filePath);
  } catch (e) {
    await fs.unlink(tempPath).catch(() => {});
    throw e;
  }
}

const foldCase = (p) => p.normalize('NFC').toLowerCase();

// The system's rename replaces an existing file without a word. On a disk that ignores case, a file asked to change only the case of its name finds itself at the destination.
async function freeDestination(realSource, realDest, destination) {
  const taken = await fs.lstat(realDest, { bigint: true }).catch((e) => {
    if (e.code === 'ENOENT') return null;
    throw e;
  });
  if (!taken) return realDest;
  const source = await fs.lstat(realSource, { bigint: true });
  const respelled = path.join(path.dirname(realDest), path.basename(destination));
  if (taken.dev === source.dev && taken.ino === source.ino && respelled !== realSource && foldCase(respelled) === foldCase(realSource)) return respelled;
  throw new Error(`${destination} already exists; nothing was moved. Move it away first, or choose another name.`);
}

function formatMatchLines(lineNumbers) {
  return lineNumbers.length > 5 ? `${lineNumbers.slice(0, 5).join(', ')}…` : lineNumbers.join(', ');
}

function lineNumberAt(text, index) {
  let line = 1;
  for (let i = 0; i < index; i++) if (text.charCodeAt(i) === 10) line++;
  return line;
}

async function applyFileEdits(filePath, edits, dryRun) {
  const original = normalizeLineEndings(await fs.readFile(filePath, 'utf-8'));
  let content = original;
  for (const edit of edits) {
    const oldText = normalizeLineEndings(edit.oldText);
    const newText = normalizeLineEndings(edit.newText);
    if (oldText === '') throw new Error('oldText must not be empty');
    const exactOffsets = [];
    let pos = content.indexOf(oldText);
    while (pos !== -1) {
      exactOffsets.push(pos);
      pos = content.indexOf(oldText, pos + 1);
    }
    if (exactOffsets.length > 1) {
      const lines = exactOffsets.map((idx) => lineNumberAt(content, idx));
      throw new Error(`oldText matched ${exactOffsets.length} times (lines ${formatMatchLines(lines)}); add surrounding context so the match is unique`);
    }
    if (exactOffsets.length === 1) {
      const idx = exactOffsets[0];
      content = content.slice(0, idx) + newText + content.slice(idx + oldText.length);
      continue;
    }
    // Exact match failed — retry line-by-line with whitespace tolerance, preserving indentation.
    const oldLines = oldText.split('\n');
    const contentLines = content.split('\n');
    const matchStarts = [];
    for (let i = 0; i <= contentLines.length - oldLines.length; i++) {
      const isMatch = oldLines.every((oldLine, j) => oldLine.trim() === contentLines[i + j].trim());
      if (isMatch) matchStarts.push(i);
    }
    if (matchStarts.length === 0) throw new Error(`could not find exact match for edit:\n${edit.oldText}`);
    if (matchStarts.length > 1) {
      const lines = matchStarts.map((i) => i + 1);
      throw new Error(`oldText matched ${matchStarts.length} times (lines ${formatMatchLines(lines)}); add surrounding context so the match is unique`);
    }
    const i = matchStarts[0];
    const baseIndent = contentLines[i].match(/^\s*/)[0];
    const newLines = newText.split('\n').map((line, j) => {
      if (j === 0) return baseIndent + line.trimStart();
      const oldIndent = (oldLines[j]?.match(/^\s*/) || [''])[0];
      const newIndent = (line.match(/^\s*/) || [''])[0];
      if (oldIndent && newIndent) {
        const relative = Math.max(0, newIndent.length - oldIndent.length);
        return baseIndent + ' '.repeat(relative) + line.trimStart();
      }
      return line;
    });
    contentLines.splice(i, oldLines.length, ...newLines);
    content = contentLines.join('\n');
  }
  refuseRedactedWrite(original, content);

  const diff = createUnifiedDiff(original, content, filePath);
  let fence = 3;
  while (diff.includes('`'.repeat(fence))) fence++;
  const formatted = `${'`'.repeat(fence)}diff\n${diff}${'`'.repeat(fence)}\n`;

  if (!dryRun) await writeFileAtomic(filePath, content);
  return { diff: formatted, content };
}

// docs/plan/done/ss-session-file.md D9, v2 D4 and D6: the line states a fact, never an order (host firewalls stop on orders); a council seat file gets none.
const withSessionLine = (real, text, content) => (acceptSessionPath(real) ? `${text}\nss file written: ${real} · ${shapeNote(content)}` : text);

export const provider = { id: 'filesystem', title: 'Filesystem', required: true, register };

export function register(server) {

  server.registerTool(
    'read_text_file',
    {
      title: 'Read Text File',
      annotations: { readOnlyHint: true, openWorldHint: false },
      description: 'Read the complete contents of a text file. Only works under the configured roots.',
      inputSchema: {
        path: z.string(),
        tail: z.number().optional().describe('If provided, returns only the last N lines'),
        head: z.number().optional().describe('If provided, returns only the first N lines'),
        startLine: z.number().int().min(1).optional().describe('1-based start line'),
        endLine: z.number().int().min(1).optional().describe('1-based end line, inclusive'),
      },
    },
    async ({ path: p, tail, head, startLine, endLine }) => {
      try {
        const hasRange = startLine !== undefined || endLine !== undefined;
        if (hasRange && (head !== undefined || tail !== undefined)) throw new Error('cannot combine startLine/endLine with head/tail');
        if (tail && head) throw new Error('cannot specify both head and tail');
        if (startLine !== undefined && endLine !== undefined && endLine < startLine) throw new Error('endLine must be >= startLine');
        const real = await resolveRealUnderRoot(p);
        const text = hasRange
          ? await readLineRange(real, startLine ?? 1, endLine ?? Infinity)
          : tail ? await tailFile(real, tail) : head ? await headFile(real, head) : await fs.readFile(real, 'utf-8');
        return ok(text);
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    'write_file',
    {
      title: 'Write File',
      annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: false },
      description: 'Create a new file or completely overwrite an existing one. Use with caution — overwrites without warning. Only works under the configured roots.',
      inputSchema: { path: z.string(), content: z.string() },
    },
    async ({ path: p, content }) => {
      try {
        const real = await resolveRealWritable(p);
        refuseRedactedWrite(await fs.readFile(real, 'utf-8').catch(() => null), content);
        await writeFileAtomic(real, content);
        return ok(withSessionLine(real, `wrote ${real}`, content));
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    'edit_file',
    {
      title: 'Edit File',
      annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: false },
      description: 'Make targeted edits to a text file: each edit replaces an exact (or whitespace-tolerant) text match with new text. Returns a git-style diff of what changed. Set dryRun to preview without writing.',
      inputSchema: {
        path: z.string(),
        edits: z.array(z.object({ oldText: z.string().describe('Text to match'), newText: z.string() })),
        dryRun: z.boolean().optional().default(false),
      },
    },
    async ({ path: p, edits, dryRun }) => {
      try {
        const real = await resolveRealWritable(p);
        const { diff, content } = await applyFileEdits(real, edits, dryRun);
        return ok(dryRun ? diff : withSessionLine(real, diff, content));
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    'create_directory',
    {
      title: 'Create Directory',
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
      description: 'Create a directory (and any missing parents). Succeeds silently if it already exists.',
      inputSchema: { path: z.string() },
    },
    async ({ path: p }) => {
      try {
        // mkdir -p: the target and any number of missing parents are created. resolveRealWritableDir climbs to the nearest existing ancestor for the symlink-safe containment check, so a deep path whose immediate parent does not exist yet still resolves (resolveRealWritable would reject it).
        const real = await resolveRealWritableDir(p);
        await fs.mkdir(real, { recursive: true });
        return ok(`created ${p}`);
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    'move_file',
    {
      title: 'Move File',
      annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: false },
      description: 'Move or rename a file/directory. Fails if the destination already exists. Both source and destination must be under the configured roots — this is the only sanctioned move/rename path (the shell tool\'s allowlist deliberately excludes mv).',
      inputSchema: { source: z.string(), destination: z.string() },
    },
    async ({ source, destination }) => {
      try {
        const realSource = await resolveRealWritable(source);
        const realDest = await resolveRealWritable(destination);
        await fs.rename(realSource, await freeDestination(realSource, realDest, destination));
        return ok(`moved ${source} to ${destination}`);
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    'get_file_info',
    {
      title: 'Get File Info',
      annotations: { readOnlyHint: true, openWorldHint: false },
      description: 'Get size, timestamps, permissions, and type for a file or directory, without reading its content.',
      inputSchema: { path: z.string() },
    },
    async ({ path: p }) => {
      try {
        const real = await resolveRealUnderRoot(p);
        const stats = await fs.stat(real);
        const info = {
          size: stats.size,
          created: stats.birthtime,
          modified: stats.mtime,
          accessed: stats.atime,
          isDirectory: stats.isDirectory(),
          isFile: stats.isFile(),
          permissions: stats.mode.toString(8).slice(-3),
        };
        return ok(Object.entries(info).map(([k, v]) => `${k}: ${v}`).join('\n'));
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    'list_allowed_directories',
    {
      title: 'List Allowed Directories',
      annotations: { readOnlyHint: true, openWorldHint: false },
      description: 'List the directories this server can currently read/write. Subdirectories within them are also accessible.',
      inputSchema: {},
    },
    async () => ok(`Allowed directories:\n${getRoots().join('\n')}`),
  );
}
