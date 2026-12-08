import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const SOURCE_HASH_IGNORED_DIRS = new Set([
  ".git",
  ".hg",
  ".svn",
  "node_modules",
  ".venv",
  "venv",
  ".pytest_cache",
  ".mypy_cache",
  ".ruff_cache",
  "__pycache__",
  "dist",
  "build",
  "out",
  ".next",
  "target",
  "bin",
  "pkg",
  ".turbo",
  ".poly",
  "coverage",
]);

const SOURCE_HASH_IGNORED_FILES = new Set([".poly-task-meta.json", ".DS_Store", "Thumbs.db"]);

/**
 * Computes a short SHA-256 digest of workspace lock/config inputs (`poly.lock` + `poly.toml`).
 */
export function computeLockfileHash(workspaceDir: string): string {
  const hash = crypto.createHash("sha256");
  const polyLockPath = path.join(workspaceDir, "poly.lock");
  let hasInput = false;

  if (fs.existsSync(polyLockPath)) {
    hash.update("poly.lock:");
    hash.update(fs.readFileSync(polyLockPath));
    hasInput = true;
  }

  return hasInput ? hash.digest("hex").substring(0, 16) : "initial";
}

/**
 * Computes a deterministic cross-platform cache key based on poly.lock and system architecture.
 */
export function computeCacheKey(workspaceDir: string, prefix = "poly-cache-v1"): string {
  const os = process.platform;
  const arch = process.arch;
  const lockHash = computeLockfileHash(workspaceDir);

  return `${prefix}-${os}-${arch}-${lockHash}`;
}

/**
 * Computes a deterministic SHA-256 content hash over a member's source files and manifests,
 * skipping generated build artifacts, dependency folders, and VCS metadata.
 */
export function computeMemberSourceHash(
  memberDir: string,
  options?: { excludeSubdirs?: Set<string> },
): string {
  if (!fs.existsSync(memberDir)) {
    return "missing";
  }

  const hash = crypto.createHash("sha256");
  const walk = (currentDir: string, relPrefix: string) => {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(currentDir, { withFileTypes: true });
    } catch {
      return;
    }

    entries.sort((a, b) => a.name.localeCompare(b.name));

    for (const entry of entries) {
      if (SOURCE_HASH_IGNORED_FILES.has(entry.name)) continue;

      const relPath = relPrefix ? `${relPrefix}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        if (SOURCE_HASH_IGNORED_DIRS.has(entry.name)) continue;
        if (options?.excludeSubdirs?.has(relPath)) continue;
        walk(path.join(currentDir, entry.name), relPath);
      } else if (entry.isFile()) {
        hash.update(`file:${relPath}\0`);
        try {
          hash.update(fs.readFileSync(path.join(currentDir, entry.name)));
        } catch {
          hash.update("unreadable");
        }
        hash.update("\0");
      }
    }
  };

  walk(memberDir, "");
  return hash.digest("hex").substring(0, 16);
}

/**
 * Computes a combined hash over all transitive upstream workspace dependencies
 * of a member so upstream edits invalidate downstream build/test caches.
 */
export function computeUpstreamGraphHash(
  memberRelativeDir: string,
  depGraph: Map<string, Set<string>>,
  memberHashes: Map<string, string>,
): string {
  const visited = new Set<string>();
  const queue = Array.from(depGraph.get(memberRelativeDir) ?? []);

  while (queue.length > 0) {
    const dep = queue.shift();
    if (!dep || dep === memberRelativeDir || visited.has(dep)) continue;
    visited.add(dep);
    for (const transitive of depGraph.get(dep) ?? []) {
      if (!visited.has(transitive) && transitive !== memberRelativeDir) {
        queue.push(transitive);
      }
    }
  }

  const sortedDeps = Array.from(visited).sort((a, b) => a.localeCompare(b));
  if (sortedDeps.length === 0) return "no-upstream";

  const hash = crypto.createHash("sha256");
  for (const dep of sortedDeps) {
    hash.update(`${dep}=${memberHashes.get(dep) ?? "unknown"}\0`);
  }
  return hash.digest("hex").substring(0, 16);
}

export interface TaskCacheKeyInput {
  workspaceDir: string;
  memberRelativeDir: string;
  memberAbsoluteDir: string;
  ecosystem: string;
  taskName: string;
  command: string;
  depGraph?: Map<string, Set<string>>;
  memberHashes?: Map<string, string>;
  excludeSubdirs?: Set<string>;
}

function sanitizeKeySegment(raw: string): string {
  const replaced = raw.replace(/[^a-zA-Z0-9._-]+/g, "_");
  let start = 0;
  let end = replaced.length;
  while (start < end && replaced[start] === "_") start++;
  while (end > start && replaced[end - 1] === "_") end--;
  return replaced.slice(start, end) || "root";
}

/**
 * Computes a deterministic task cache key incorporating member source hashes,
 * `poly.lock`, upstream workspace dependency graph hashes, task command, and OS/arch.
 */
export function computeTaskCacheKey(input: TaskCacheKeyInput): string {
  const os = process.platform;
  const arch = process.arch;
  const lockHash = computeLockfileHash(input.workspaceDir);
  const selfHash =
    input.memberHashes?.get(input.memberRelativeDir) ??
    computeMemberSourceHash(input.memberAbsoluteDir, { excludeSubdirs: input.excludeSubdirs });
  const upstreamHash = input.depGraph
    ? computeUpstreamGraphHash(
        input.memberRelativeDir,
        input.depGraph,
        input.memberHashes ?? new Map(),
      )
    : "no-upstream";

  const digest = crypto
    .createHash("sha256")
    .update(
      JSON.stringify({
        os,
        arch,
        ecosystem: input.ecosystem,
        member: input.memberRelativeDir,
        task: input.taskName,
        command: input.command,
        lockHash,
        selfHash,
        upstreamHash,
      }),
    )
    .digest("hex")
    .substring(0, 16);

  const memberSlug = sanitizeKeySegment(input.memberRelativeDir);
  const taskSlug = sanitizeKeySegment(input.taskName);
  return `poly-task-v1-${memberSlug}-${taskSlug}-${os}-${arch}-${digest}`;
}
