import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  ContentAddressedChunkStore,
  buildTarBuffer,
  compressArchiveBuffer,
  decompressArchiveBuffer,
  extractTarBuffer,
} from "./archive.js";
import type { CacheResult, CacheSaveOptions, CacheStorageAdapter } from "./types.js";

export interface LocalDiskAdapterOptions {
  customRootDir?: string;
  contentAddressed?: boolean;
  chunkSizeBytes?: number;
}

/**
 * High-speed local filesystem storage adapter.
 * Supports both direct directory copies and content-addressed chunked tar+zstd archives.
 */
export class LocalDiskAdapter implements CacheStorageAdapter {
  readonly backend = "local" as const;
  private cacheRootDir: string;
  private readonly contentAddressed: boolean;
  private readonly chunkStore?: ContentAddressedChunkStore;

  constructor(customRootDirOrOpts?: string | LocalDiskAdapterOptions) {
    const opts: LocalDiskAdapterOptions =
      typeof customRootDirOrOpts === "string"
        ? { customRootDir: customRootDirOrOpts }
        : (customRootDirOrOpts ?? {});

    if (opts.customRootDir) {
      this.cacheRootDir = opts.customRootDir;
    } else {
      const home = os.homedir();
      this.cacheRootDir =
        process.platform === "win32"
          ? path.join(process.env.LOCALAPPDATA || home, "poly", "cache")
          : path.join(home, ".cache", "poly");
    }

    if (!fs.existsSync(this.cacheRootDir)) {
      fs.mkdirSync(this.cacheRootDir, { recursive: true });
    }

    this.contentAddressed = Boolean(opts.contentAddressed);
    if (this.contentAddressed) {
      this.chunkStore = new ContentAddressedChunkStore(this.cacheRootDir, opts.chunkSizeBytes);
    }
  }

  getChunkStore(): ContentAddressedChunkStore | undefined {
    return this.chunkStore;
  }

  getRootDir(): string {
    return this.cacheRootDir;
  }

  async hasKey(key: string): Promise<boolean> {
    if (this.chunkStore?.hasManifest(key)) return true;
    const keyDir = path.join(this.cacheRootDir, key);
    return fs.existsSync(keyDir);
  }

  async save(
    key: string,
    sourceDirectories: string[],
    options?: CacheSaveOptions,
  ): Promise<CacheResult> {
    const start = performance.now();

    if (this.contentAddressed && this.chunkStore) {
      const tarBuf = buildTarBuffer(sourceDirectories, options?.baseDir);
      const preferred = options?.format === "tar.gz" ? "tar.gz" : "tar.zst";
      const { format, buffer } = compressArchiveBuffer(tarBuf, preferred);
      this.chunkStore.saveBuffer(key, buffer, format);
      return {
        hit: true,
        key,
        durationMs: Math.round(performance.now() - start),
        sizeBytes: buffer.length,
        storageBackend: "local",
      };
    }

    const targetKeyDir = path.join(this.cacheRootDir, key);

    if (fs.existsSync(targetKeyDir)) {
      fs.rmSync(targetKeyDir, { recursive: true, force: true });
    }
    fs.mkdirSync(targetKeyDir, { recursive: true });

    let totalSizeBytes = 0;

    for (const src of sourceDirectories) {
      if (!fs.existsSync(src)) continue;
      const baseName = path.basename(src);
      const dest = path.join(targetKeyDir, baseName);

      fs.cpSync(src, dest, { recursive: true, verbatimSymlinks: true });
      totalSizeBytes += this.calculateDirSize(dest);
    }

    const durationMs = Math.round(performance.now() - start);
    return {
      hit: true,
      key,
      durationMs,
      sizeBytes: totalSizeBytes,
      storageBackend: "local",
    };
  }

  async restore(key: string, targetBaseDir: string): Promise<CacheResult> {
    const start = performance.now();

    if (this.chunkStore?.hasManifest(key)) {
      const loaded = this.chunkStore.loadBuffer(key);
      if (loaded) {
        const { data } = decompressArchiveBuffer(loaded.buffer);
        extractTarBuffer(data, targetBaseDir);
        return {
          hit: true,
          key,
          durationMs: Math.round(performance.now() - start),
          sizeBytes: loaded.buffer.length,
          storageBackend: "local",
        };
      }
    }

    const sourceKeyDir = path.join(this.cacheRootDir, key);

    if (!fs.existsSync(sourceKeyDir)) {
      return {
        hit: false,
        key,
        durationMs: Math.round(performance.now() - start),
        storageBackend: "local",
      };
    }

    const entries = fs.readdirSync(sourceKeyDir);
    let totalSizeBytes = 0;

    for (const entry of entries) {
      const src = path.join(sourceKeyDir, entry);
      const dest = path.join(targetBaseDir, entry);

      if (fs.existsSync(dest)) {
        fs.rmSync(dest, { recursive: true, force: true });
      }

      fs.cpSync(src, dest, { recursive: true, verbatimSymlinks: true });
      totalSizeBytes += this.calculateDirSize(dest);
    }

    const durationMs = Math.round(performance.now() - start);
    return {
      hit: true,
      key,
      durationMs,
      sizeBytes: totalSizeBytes,
      storageBackend: "local",
    };
  }

  async clean(): Promise<{ removedKeys: number; freedBytes: number }> {
    let removedKeys = 0;
    let freedBytes = 0;

    if (fs.existsSync(this.cacheRootDir)) {
      const keys = fs.readdirSync(this.cacheRootDir);
      for (const k of keys) {
        const full = path.join(this.cacheRootDir, k);
        freedBytes += this.calculateDirSize(full);
        fs.rmSync(full, { recursive: true, force: true });
        removedKeys += 1;
      }
    }

    return { removedKeys, freedBytes };
  }

  private calculateDirSize(dirPath: string): number {
    let total = 0;
    if (!fs.existsSync(dirPath)) return 0;

    try {
      const stats = fs.statSync(dirPath);
      if (!stats.isDirectory()) return stats.size;

      const entries = fs.readdirSync(dirPath);
      for (const e of entries) {
        total += this.calculateDirSize(path.join(dirPath, e));
      }
    } catch {
      // Ignore permission or file lock read issues
    }
    return total;
  }
}
