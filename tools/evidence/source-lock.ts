import { chmodSync, existsSync, readFileSync, realpathSync, statSync, writeFileSync } from "fs";
import { join } from "path";

// IDLEKIT_EVIDENCE_LOCK names a file with one locked path per line. The list itself
// would not fit in one environment string on Linux, which caps each at 128 KiB (E2BIG).
const GUARD = [
  'import fs from "fs";',
  "const locked = new Set();",
  'const lockList = process.env.IDLEKIT_EVIDENCE_LOCK ? fs.readFileSync(process.env.IDLEKIT_EVIDENCE_LOCK, "utf8") : "";',
  'for (const line of lockList.split("\\n")) {',
  "  if (line.length === 0) continue;",
  "  try {",
  "    locked.add(fs.realpathSync(line));",
  "  } catch {",
  "    locked.add(line);",
  "  }",
  "}",
  "function pathOf(value) {",
  '  if (typeof value === "string" || value instanceof URL) return value;',
  '  if (value && typeof value === "object" && typeof value.name === "string") return value.name;',
  "  return undefined;",
  "}",
  "function lockedTarget(value) {",
  "  const target = pathOf(value);",
  "  if (target === undefined) return false;",
  "  try {",
  "    return locked.has(fs.realpathSync(target));",
  "  } catch {",
  "    return false;",
  "  }",
  "}",
  "function reject(value, operation) {",
  '  if (lockedTarget(value)) throw new Error("evidence source is read-only: " + operation + ": " + String(pathOf(value)));',
  "}",
  "const write = Bun.write.bind(Bun);",
  "Bun.write = (dest, input) => {",
  '  reject(dest, "Bun.write");',
  "  return write(dest, input);",
  "};",
  // Data and options are not write targets. Copy reads its first path; rename mutates both.
  "const targets = [",
  '  ["writeFileSync", [0]],',
  '  ["writeFile", [0]],',
  '  ["appendFileSync", [0]],',
  '  ["appendFile", [0]],',
  '  ["rmSync", [0]],',
  '  ["unlinkSync", [0]],',
  '  ["renameSync", [0, 1]],',
  '  ["copyFileSync", [1]],',
  "];",
  "for (const [name, positions] of targets) {",
  "  const original = fs[name];",
  '  if (typeof original !== "function") continue;',
  "  fs[name] = (...args) => {",
  "    for (const position of positions) reject(args[position], name);",
  "    return original.apply(fs, args);",
  "  };",
  "}",
  "",
].join("\n");

/** `--preload` sits with the test options, before a `--` pattern separator. */
export function preloadTestArgs(args: readonly string[], preload: string): string[] {
  const testAt = args.indexOf("test");
  const flag = ["--preload", preload];
  if (testAt < 0) return [...flag, ...args];
  return [...args.slice(0, testAt + 1), ...flag, ...args.slice(testAt + 1)];
}

export function installSourceLock(
  directory: string,
  files: readonly string[],
): { preload: string; env: string } {
  const preload = join(directory, "source-lock.mjs");
  const list = join(directory, "source-lock.list");
  writeFileSync(preload, GUARD);
  writeFileSync(list, files.map((file) => `${file}\n`).join(""));
  return { preload, env: list };
}

export function sourceDigests(files: readonly string[]): Map<string, string> {
  const digests = new Map<string, string>();
  for (const file of files) digests.set(file, Bun.hash(readFileSync(file)).toString());
  return digests;
}

export function changedSources(digests: ReadonlyMap<string, string>): string[] {
  const changed: string[] = [];
  for (const [file, digest] of digests) {
    let next = "";
    try {
      next = Bun.hash(readFileSync(file)).toString();
    } catch {
      next = "";
    }
    if (next !== digest) changed.push(file);
  }
  return changed;
}

/** Clear write bits so a test cannot replace a file the scanner already read. */
export function sealSources(files: readonly string[]): Map<string, number> {
  const modes = new Map<string, number>();
  try {
    for (const file of files) {
      const mode = statSync(file).mode;
      modes.set(file, mode);
      chmodSync(file, mode & ~0o222);
    }
  } catch (error) {
    unsealSources(modes);
    throw error;
  }
  return modes;
}

export function unsealSources(modes: ReadonlyMap<string, number>): void {
  for (const [file, mode] of modes) {
    try {
      chmodSync(file, mode);
    } catch {
      continue;
    }
  }
}

const LINUX_SEAL = [
  "#!/bin/bash",
  "set -euo pipefail",
  "seal() {",
  '  while IFS= read -r file || [ -n "$file" ]; do',
  '    [ -n "$file" ] || continue',
  '    target=$(readlink -f -- "$file")',
  '    mount --bind -- "$target" "$target"',
  '    mount -o remount,bind,ro -- "$target"',
  '  done < "${IDLEKIT_EVIDENCE_LOCK:-/dev/null}"',
  "}",
  'if [ "${IDLEKIT_EVIDENCE_SEALED:-}" = "1" ]; then',
  "  seal",
  "  unset IDLEKIT_EVIDENCE_SEALED",
  '  if [ "$(id -u)" = "0" ] && [ -n "${SUDO_UID:-}" ]; then',
  '    exec setpriv --reuid="$SUDO_UID" --regid="$SUDO_GID" --init-groups -- "$@"',
  "  fi",
  '  exec "$@"',
  "fi",
  "if unshare --user --map-root-user --mount --propagation private \\",
  "  /bin/bash -c 'mount --bind /etc/hosts /etc/hosts' >/dev/null 2>&1; then",
  "  export IDLEKIT_EVIDENCE_SEALED=1",
  "  exec unshare --user --map-root-user --mount --propagation private \\",
  '    /bin/bash "$0" "$@"',
  "fi",
  // Root needs no sudo; re-entering sudo without the sealed flag would loop.
  'if [ "$(id -u)" = "0" ]; then',
  "  export IDLEKIT_EVIDENCE_SEALED=1",
  '  exec unshare --mount --propagation private /bin/bash "$0" "$@"',
  "fi",
  // sudo-rs (Ubuntu 26.04) ignores -E, so the environment crosses sudo as env(1) arguments.
  "if sudo -n true >/dev/null 2>&1; then",
  "  mapfile -d '' -t environment < <(env -0)",
  '  exec sudo -n /usr/bin/env "${environment[@]}" IDLEKIT_EVIDENCE_SEALED=1 \\',
  "    unshare --mount --propagation private \\",
  '    /bin/bash "$0" "$@"',
  "fi",
  'echo "evidence source lock could not sandbox the test" >&2',
  "exit 1",
  "",
].join("\n");

function sandboxQuoted(path: string): string {
  const escaped = path.split("\\").join("\\\\").split('"').join('\\"');
  return `"${escaped}"`;
}

function sealedPaths(files: readonly string[]): string[] {
  const paths = new Set<string>();
  for (const file of files) {
    paths.add(file);
    try {
      paths.add(realpathSync(file));
    } catch {
      continue;
    }
  }
  return [...paths];
}

function darwinProfile(files: readonly string[]): string {
  const lines = ["(version 1)", "(allow default)", "(deny file-write*"];
  for (const file of sealedPaths(files)) lines.push(`  (literal ${sandboxQuoted(file)})`);
  lines.push(")", "");
  return lines.join("\n");
}

function sandboxArgv(
  platform: string,
  directory: string,
  command: readonly string[],
  files: readonly string[],
): string[] | undefined {
  if (platform === "darwin") {
    if (!existsSync("/usr/bin/sandbox-exec")) return undefined;
    const profile = join(directory, "source-lock.sb");
    writeFileSync(profile, darwinProfile(files));
    return ["/usr/bin/sandbox-exec", "-f", profile, ...command];
  }
  if (platform === "linux") {
    const script = join(directory, "source-lock-mount.sh");
    writeFileSync(script, LINUX_SEAL);
    return ["/bin/bash", script, ...command];
  }
  return undefined;
}

/**
 * Darwin uses `sandbox-exec`. Linux uses a mount namespace.
 * Other platforms have no sandbox: the result is `undefined`, not an unsealed command.
 * An empty file list is the command unchanged on every platform.
 */
export function sourceLockCommand(
  platform: string,
  directory: string,
  command: readonly string[],
  files: readonly string[],
): string[] | undefined {
  if (files.length === 0) return [...command];
  if (platform !== "darwin" && platform !== "linux") return undefined;
  const wrapped = sandboxArgv(platform, directory, command, files);
  if (!wrapped) throw new Error("evidence source lock could not sandbox the test");
  return wrapped;
}

/** Run the test where it cannot chmod, replace, or unlink the scanned files. */
export function sealedCommand(
  directory: string,
  command: readonly string[],
  files: readonly string[],
): string[] {
  const wrapped = sourceLockCommand(process.platform, directory, command, files);
  if (!wrapped) throw new Error("evidence source lock could not sandbox the test");
  return wrapped;
}
