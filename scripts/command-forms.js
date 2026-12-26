// How this computer's programs read a path, a command line and an environment name, per OS as data; an OS without an entry reads them as written. Win32: the Unix tools of Git for Windows, and `cmd.exe` for a command string.
import os from 'node:os';

// `/c/Users/x` (WSL: `/mnt/c/Users/x`) is `C:\Users\x`, `/tmp` is the temp folder, and `C:` counts as the top of the drive.
const NATIVE_PATH = {
  win32: (p, temp) => p.replace(/^\/tmp(?=\/|$)/, () => temp).replace(/^[a-z]:$/i, '$&/').replace(/^\/(?:mnt\/)?([a-z])(?:\/|$)/i, (_, drive) => `${drive.toUpperCase()}:/`).replaceAll('/', '\\'),
};
export const nativePath = (p, { platform = process.platform, temp = os.tmpdir() } = {}) => NATIVE_PATH[platform]?.(p, temp) ?? p;

// Programs that expand wildcards themselves when no shell did it for them (rimraf up to version 3).
const EXPANDS_WILDCARDS = { win32: /^(?:rm|rimraf|unlink|mv|chmod|chown|find)$/ };
export const expandsWildcards = (program) => EXPANDS_WILDCARDS[process.platform]?.test(program) ?? false;

// A command string for the system's own shell as the shell reader understands it. `cmd.exe` has other rules for quotes, brackets, `if` and `for`, so only a string without them is changed.
const CMD_OWN_SYNTAX = /["'`^()]|\b(?:if|for)\s/i;
const SYSTEM_SHELL_TEXT = {
  win32: (given) => {
    const text = given.replace(/(?<![\w-])cd\s{0,9}\/d(?=\s)/gi, 'cd');
    if (CMD_OWN_SYNTAX.test(text)) return text;
    return text
      .replaceAll('\\', '/')
      .replace(/%(\w+)%/g, (_, name) => `\${${name.toUpperCase()}}`)
      .replace(/(?<![&>])&(?!&)/g, ';')
      .replace(/(?<=(?:^|[;&|\n])\s{0,9})(?:rd|rmdir)(?:\s{0,9}\/[a-z])+(?=\s)(?![^;&|\n]{0,1000}\s\/[a-z]\b)/gi, (call) => (/\/s/i.test(call) ? 'rm -rf' : call));
  },
};
export const systemShellText = (text) => SYSTEM_SHELL_TEXT[process.platform]?.(text) ?? text;

// Deletes only that shell knows, with everything below or by a pattern: what they take counts as not readable.
const SYSTEM_SHELL_DELETE = { win32: /(?<![\w.:\\/-])(?:(?:rd|rmdir)(?=[\s/])[^;&|\n]{0,1000}?\/s(?!\w)|(?:del|erase)(?=[\s/])[^;&|\n]{0,1000}?(?:\/s(?!\w)|\*))/i };
export const namesSystemDelete = (text) => SYSTEM_SHELL_DELETE[process.platform]?.test(text) ?? false;

// A pattern as the matcher reads it, with `/` between folders.
const PATTERN_TEXT = { win32: (word) => word.replaceAll('\\', '/') };
export const patternText = (word) => PATTERN_TEXT[process.platform]?.(word) ?? word;

const TEMP_NAMES = { win32: ['TMPDIR', 'TEMP', 'TMP'] };
export const tempNames = () => TEMP_NAMES[process.platform] ?? ['TMPDIR'];

const ENV_NAME = { win32: (name) => name.toUpperCase() };
export const envName = (name) => ENV_NAME[process.platform]?.(name) ?? name;
