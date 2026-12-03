import path from "node:path";

/**
 * Resolves an untrusted relative path against a base directory and rejects
 * empty paths, null bytes, absolute paths, and directory traversal / prefix escapes.
 */
export function resolveContainedPath(baseDir: string, untrustedPath: string): string {
  if (
    typeof untrustedPath !== "string" ||
    untrustedPath.length === 0 ||
    untrustedPath.includes("\0")
  ) {
    throw new Error(`Invalid archive or subject path: '${String(untrustedPath)}'`);
  }

  if (
    path.isAbsolute(untrustedPath) ||
    path.posix.isAbsolute(untrustedPath) ||
    path.win32.isAbsolute(untrustedPath) ||
    /^[a-zA-Z]:/.test(untrustedPath)
  ) {
    throw new Error(`Absolute path is not permitted: '${untrustedPath}'`);
  }

  const resolvedBase = path.resolve(baseDir);
  const resolvedTarget = path.resolve(resolvedBase, untrustedPath);
  const baseWithSep = resolvedBase.endsWith(path.sep) ? resolvedBase : `${resolvedBase}${path.sep}`;
  const rel = path.relative(resolvedBase, resolvedTarget);

  if (
    resolvedTarget === resolvedBase ||
    !resolvedTarget.startsWith(baseWithSep) ||
    rel === "" ||
    rel === "." ||
    rel === ".." ||
    rel.startsWith(`..${path.sep}`) ||
    path.isAbsolute(rel)
  ) {
    throw new Error(`Path traversal detected: '${untrustedPath}' escapes '${resolvedBase}'`);
  }

  return resolvedTarget;
}
