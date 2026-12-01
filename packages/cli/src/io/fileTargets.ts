import { closeSync, lstatSync, openSync, readlinkSync, realpathSync, statSync, unlinkSync } from "fs";
import { basename, dirname, resolve } from "path";

export function canonical(path: string, depth = 0): string {
  const absolute = resolve(path);
  try {
    return realpathSync(absolute);
  } catch {
    // A dangling symlink names the place its target will be written, so follow it before falling back.
    try {
      if (depth < 32 && lstatSync(absolute).isSymbolicLink()) {
        return canonical(resolve(dirname(absolute), readlinkSync(absolute)), depth + 1);
      }
    } catch {
      // Not a link. Fall through to the parent.
    }
    // A file that does not exist yet is named by its nearest existing parent's realpath, so a symlinked
    // directory still resolves to the place the file will be written.
    const parent = dirname(absolute);
    return parent === absolute ? absolute : resolve(canonical(parent, depth), basename(absolute));
  }
}

function existingDirectory(path: string): { path: string; dev: number; ino: number } | null {
  let directory = dirname(path);
  for (;;) {
    try {
      const stat = statSync(directory);
      return stat.isDirectory() ? { path: directory, dev: stat.dev, ino: stat.ino } : null;
    } catch {
      const parent = dirname(directory);
      if (parent === directory) return null;
      directory = parent;
    }
  }
}

/** Probe the actual directory, including a case-sensitive Windows directory or a case-folded mount. */
function ignoresCase(directory: string): boolean {
  const name = `.idlekit-case-${crypto.randomUUID()}`;
  const path = resolve(directory, name);
  let fd: number | undefined;
  try {
    fd = openSync(path, "wx");
    const original = statSync(path);
    const folded = statSync(resolve(directory, name.toUpperCase()));
    return original.dev === folded.dev && original.ino === folded.ino;
  } catch {
    // An unwritable directory cannot create these targets. On Windows keep the guard conservative.
    return fd === undefined && process.platform === "win32";
  } finally {
    if (fd !== undefined) {
      try { closeSync(fd); } finally { unlinkSync(path); }
    }
  }
}

/**
 * Two paths name the same file when their text resolves alike, or when both exist and share a realpath or a
 * device and inode, so a symlink or a hard link to an input counts too.
 */
export function sameFile(left: string, right: string): boolean {
  const aPath = canonical(left);
  const bPath = canonical(right);
  if (aPath === bPath) return true;
  try {
    const a = statSync(left);
    const b = statSync(right);
    return a.dev === b.dev && a.ino === b.ino;
  } catch {
    if (aPath.toLowerCase() !== bPath.toLowerCase()) return false;
    const a = existingDirectory(aPath);
    const b = existingDirectory(bPath);
    return a !== null && b !== null && a.dev === b.dev && a.ino === b.ino && ignoresCase(a.path);
  }
}

export function ancestorFile(parent: string, child: string): boolean {
  let directory = dirname(canonical(child));
  for (;;) {
    if (sameFile(parent, directory)) return true;
    const next = dirname(directory);
    if (next === directory) return false;
    directory = next;
  }
}
