import fs from "node:fs";
import path from "node:path";
import { resolveCloudConfig } from "../cloud/config.js";
import { resolveContainedPath } from "../path-safety.js";
import { resolveWorkspaceMembers } from "../workspace/config.js";
import { LocalDiskAdapter } from "./adapter.js";
import { computeCacheKey } from "./key.js";
import { RemoteCloudAdapter } from "./remote.js";
import type { CacheResult, CacheSaveOptions, CacheStorageAdapter } from "./types.js";

export const TASK_META_FILENAME = ".poly-task-meta.json";
export const DEFAULT_TASK_OUTPUT_DIRS = ["dist", "build", "out", ".next", "bin", "pkg"];

export interface TaskExecutionCacheMeta {
  key: string;
  member: string;
  task: string;
  command: string;
  exitCode: number;
  stdout: string;
  stderr: string;
  durationMs: number;
  outputs: string[];
  cachedAt: string;
}

export interface TaskCacheRestoreResult {
  hit: boolean;
  result: CacheResult;
  meta?: TaskExecutionCacheMeta;
}

export class PolyCacheManager {
  private defaultAdapter: CacheStorageAdapter;

  constructor(
    adapter?: CacheStorageAdapter,
    options?: { autoRemote?: boolean; customConfigPath?: string },
  ) {
    if (adapter) {
      this.defaultAdapter = adapter;
    } else if (options?.autoRemote !== false) {
      const cloudConfig = resolveCloudConfig(undefined, options?.customConfigPath);
      if (cloudConfig) {
        this.defaultAdapter = new RemoteCloudAdapter(cloudConfig);
      } else {
        this.defaultAdapter = new LocalDiskAdapter();
      }
    } else {
      this.defaultAdapter = new LocalDiskAdapter();
    }
  }

  getAdapter(): CacheStorageAdapter {
    return this.defaultAdapter;
  }

  /**
   * Caches all active dependency artifacts across workspace members.
   */
  async save(
    workspaceDir: string,
    options?: {
      key?: string;
      adapter?: CacheStorageAdapter;
      tag?: string;
      format?: CacheSaveOptions["format"];
    },
  ): Promise<CacheResult> {
    const adapter = options?.adapter ?? this.defaultAdapter;
    const key = options?.key ?? computeCacheKey(workspaceDir);
    const targetDirs = this.discoverCacheableDirectories(workspaceDir);

    return adapter.save(key, targetDirs, {
      tag: options?.tag,
      baseDir: workspaceDir,
      format: options?.format,
    });
  }

  /**
   * Restores cached dependency artifacts into the workspace.
   */
  async restore(
    workspaceDir: string,
    options?: { key?: string; adapter?: CacheStorageAdapter },
  ): Promise<CacheResult> {
    const adapter = options?.adapter ?? this.defaultAdapter;
    const key = options?.key ?? computeCacheKey(workspaceDir);

    return adapter.restore(key, workspaceDir);
  }

  /**
   * Discovers existing task build output folders inside a workspace member directory.
   */
  discoverTaskOutputPaths(memberDir: string, customOutputs?: string[]): string[] {
    const candidates = Array.from(new Set([...DEFAULT_TASK_OUTPUT_DIRS, ...(customOutputs ?? [])]));
    const resolved: string[] = [];

    for (const rel of candidates) {
      try {
        const candidate = resolveContainedPath(memberDir, rel);
        if (fs.existsSync(candidate) && !resolved.includes(candidate)) {
          resolved.push(candidate);
        }
      } catch {
        // Ignore paths attempting to escape memberDir
      }
    }

    return resolved;
  }

  /**
   * Saves task build outputs and captured stdout/stderr metadata under the task cache key.
   */
  async saveTaskOutputs(options: {
    key: string;
    memberDir: string;
    memberLabel: string;
    taskName: string;
    command: string;
    exitCode: number;
    stdout: string;
    stderr: string;
    durationMs: number;
    customOutputs?: string[];
    adapter?: CacheStorageAdapter;
    tag?: string;
  }): Promise<CacheResult> {
    const adapter = options.adapter ?? this.defaultAdapter;
    const outputPaths = this.discoverTaskOutputPaths(options.memberDir, options.customOutputs);
    const metaPath = path.join(options.memberDir, TASK_META_FILENAME);

    const meta: TaskExecutionCacheMeta = {
      key: options.key,
      member: options.memberLabel,
      task: options.taskName,
      command: options.command,
      exitCode: options.exitCode,
      stdout: options.stdout,
      stderr: options.stderr,
      durationMs: options.durationMs,
      outputs: outputPaths.map((p) => path.relative(options.memberDir, p).replace(/\\/g, "/")),
      cachedAt: new Date().toISOString(),
    };

    fs.writeFileSync(metaPath, JSON.stringify(meta, null, 2), "utf-8");
    try {
      return await adapter.save(options.key, [...outputPaths, metaPath], {
        tag: options.tag,
        baseDir: options.memberDir,
      });
    } finally {
      if (fs.existsSync(metaPath)) {
        fs.rmSync(metaPath, { force: true });
      }
    }
  }

  /**
   * Restores cached task build outputs and execution metadata into the member directory.
   */
  async restoreTaskOutputs(options: {
    key: string;
    memberDir: string;
    adapter?: CacheStorageAdapter;
  }): Promise<TaskCacheRestoreResult> {
    const adapter = options.adapter ?? this.defaultAdapter;
    const metaPath = path.join(options.memberDir, TASK_META_FILENAME);
    const result = await adapter.restore(options.key, options.memberDir);

    if (!result.hit) {
      return { hit: false, result };
    }

    let meta: TaskExecutionCacheMeta | undefined;
    if (fs.existsSync(metaPath)) {
      try {
        meta = JSON.parse(fs.readFileSync(metaPath, "utf-8")) as TaskExecutionCacheMeta;
      } catch {
        meta = undefined;
      } finally {
        fs.rmSync(metaPath, { force: true });
      }
    }

    return {
      hit: Boolean(meta),
      result: { ...result, hit: Boolean(meta) },
      meta,
    };
  }

  /**
   * Purges cached entries (local or remote branch).
   */
  async clean(options?: { adapter?: CacheStorageAdapter; branch?: string }): Promise<{
    removedKeys: number;
    freedBytes: number;
  }> {
    const adapter = options?.adapter ?? this.defaultAdapter;
    return adapter.clean({ branch: options?.branch });
  }

  /**
   * Discovers node_modules, .venv, and target folders across all members.
   */
  discoverCacheableDirectories(workspaceDir: string): string[] {
    const members = resolveWorkspaceMembers(workspaceDir);
    const dirs: string[] = [];

    // Check root node_modules or .venv
    for (const name of ["node_modules", ".venv", "target"]) {
      const p = path.join(workspaceDir, name);
      if (fs.existsSync(p)) dirs.push(p);
    }

    for (const m of members) {
      for (const name of ["node_modules", ".venv", "target"]) {
        const p = path.join(m.absoluteDir, name);
        if (fs.existsSync(p) && !dirs.includes(p)) {
          dirs.push(p);
        }
      }
    }

    return dirs;
  }
}
