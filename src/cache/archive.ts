import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { resolveContainedPath } from "../path-safety.js";

export type ArchiveCompressionFormat = "tar.zst" | "tar.gz";

const ZSTD_MAGIC = Buffer.from([0x28, 0xb5, 0x2f, 0xfd]);
const GZIP_MAGIC = Buffer.from([0x1f, 0x8b]);

export function supportsZstd(): boolean {
  const z = zlib as unknown as {
    zstdCompressSync?: (buf: Uint8Array) => Buffer;
    zstdDecompressSync?: (buf: Uint8Array) => Buffer;
  };
  return typeof z.zstdCompressSync === "function" && typeof z.zstdDecompressSync === "function";
}

export function compressArchiveBuffer(
  tarBuffer: Buffer,
  preferred: ArchiveCompressionFormat = "tar.zst",
): { format: ArchiveCompressionFormat; buffer: Buffer } {
  const z = zlib as unknown as {
    zstdCompressSync?: (buf: Uint8Array) => Buffer;
  };
  if (preferred === "tar.zst" && typeof z.zstdCompressSync === "function") {
    return { format: "tar.zst", buffer: z.zstdCompressSync(tarBuffer) };
  }
  return { format: "tar.gz", buffer: zlib.gzipSync(tarBuffer) };
}

export function decompressArchiveBuffer(buffer: Buffer): {
  format: ArchiveCompressionFormat | "unknown";
  data: Buffer;
} {
  if (buffer.subarray(0, 4).equals(ZSTD_MAGIC)) {
    const z = zlib as unknown as { zstdDecompressSync?: (buf: Uint8Array) => Buffer };
    if (typeof z.zstdDecompressSync !== "function") {
      throw new Error("Node zstd decompression is unavailable in this runtime");
    }
    return { format: "tar.zst", data: z.zstdDecompressSync(buffer) };
  }
  if (buffer.subarray(0, 2).equals(GZIP_MAGIC)) {
    return { format: "tar.gz", data: zlib.gunzipSync(buffer) };
  }
  return { format: "unknown", data: buffer };
}

function encodeOctal(val: number, width: number): string {
  return `${val
    .toString(8)
    .padStart(width - 1, "0")
    .slice(-(width - 1))}\0`;
}

function writeTarHeader(options: {
  name: string;
  mode: number;
  size: number;
  mtimeSec: number;
  typeflag: "0" | "2" | "5";
  linkname?: string;
}): Buffer {
  const header = Buffer.alloc(512, 0);
  const normName = options.name.replace(/\\/g, "/");
  let prefix = "";
  let fileName = normName;
  if (Buffer.byteLength(normName) > 100) {
    const idx = normName.lastIndexOf("/");
    if (idx > 0 && idx <= 155 && Buffer.byteLength(normName.slice(idx + 1)) <= 100) {
      prefix = normName.slice(0, idx);
      fileName = normName.slice(idx + 1);
    } else {
      fileName = normName.slice(-100);
    }
  }

  header.write(fileName, 0, 100, "utf8");
  header.write(encodeOctal(options.mode & 0o7777, 8), 100, 8, "ascii");
  header.write(encodeOctal(0, 8), 108, 8, "ascii"); // uid
  header.write(encodeOctal(0, 8), 116, 8, "ascii"); // gid
  header.write(encodeOctal(options.size, 12), 124, 12, "ascii");
  header.write(encodeOctal(Math.floor(options.mtimeSec), 12), 136, 12, "ascii");
  header.fill(" ", 148, 156); // checksum placeholder
  header.write(options.typeflag, 156, 1, "ascii");
  if (options.linkname) {
    header.write(options.linkname.replace(/\\/g, "/"), 157, 100, "utf8");
  }
  header.write("ustar\0", 257, 6, "ascii");
  header.write("00", 263, 2, "ascii");
  if (prefix) {
    header.write(prefix, 345, 155, "utf8");
  }

  let chksum = 0;
  for (let i = 0; i < 512; i++) chksum += header[i];
  header.write(`${chksum.toString(8).padStart(6, "0")}\0 `, 148, 8, "ascii");
  return header;
}

export function buildTarBuffer(sourceDirectories: string[], baseDir?: string): Buffer {
  const chunks: Buffer[] = [];
  const resolvedBase = baseDir ? path.resolve(baseDir) : undefined;

  const appendEntry = (absPath: string, relPath: string) => {
    const lstats = fs.lstatSync(absPath);
    const posixRel = relPath.replace(/\\/g, "/");

    if (lstats.isSymbolicLink()) {
      const linkTarget = fs.readlinkSync(absPath);
      chunks.push(
        writeTarHeader({
          name: posixRel,
          mode: 0o777,
          size: 0,
          mtimeSec: lstats.mtimeMs / 1000,
          typeflag: "2",
          linkname: linkTarget,
        }),
      );
      return;
    }

    if (lstats.isDirectory()) {
      const dirName = posixRel.endsWith("/") ? posixRel : `${posixRel}/`;
      chunks.push(
        writeTarHeader({
          name: dirName,
          mode: lstats.mode || 0o755,
          size: 0,
          mtimeSec: lstats.mtimeMs / 1000,
          typeflag: "5",
        }),
      );
      for (const child of fs.readdirSync(absPath)) {
        appendEntry(path.join(absPath, child), `${posixRel}/${child}`);
      }
      return;
    }

    if (lstats.isFile()) {
      const data = fs.readFileSync(absPath);
      chunks.push(
        writeTarHeader({
          name: posixRel,
          mode: lstats.mode || 0o644,
          size: data.length,
          mtimeSec: lstats.mtimeMs / 1000,
          typeflag: "0",
        }),
      );
      chunks.push(data);
      const rem = data.length % 512;
      if (rem !== 0) {
        chunks.push(Buffer.alloc(512 - rem, 0));
      }
    }
  };

  for (const src of sourceDirectories) {
    if (!fs.existsSync(src)) continue;
    const absSrc = path.resolve(src);
    let relRoot = path.basename(absSrc);
    if (resolvedBase) {
      const rel = path.relative(resolvedBase, absSrc);
      if (rel && !rel.startsWith("..") && !path.isAbsolute(rel)) {
        relRoot = rel;
      }
    }
    appendEntry(absSrc, relRoot);
  }

  chunks.push(Buffer.alloc(1024, 0)); // EOF markers
  return Buffer.concat(chunks);
}

export function isTarBuffer(buf: Buffer): boolean {
  return buf.length >= 512 && buf.subarray(257, 262).toString("ascii") === "ustar";
}

export function extractTarBuffer(
  tarBuffer: Buffer,
  targetBaseDir: string,
): { extractedFiles: number; extractedSymlinks: number } {
  let offset = 0;
  let extractedFiles = 0;
  let extractedSymlinks = 0;

  while (offset + 512 <= tarBuffer.length) {
    const header = tarBuffer.subarray(offset, offset + 512);
    offset += 512;
    if (header.every((b) => b === 0)) break;

    const rawName = header.subarray(0, 100).toString("utf8").replace(/\0.*$/, "");
    const rawPrefix = header.subarray(345, 500).toString("utf8").replace(/\0.*$/, "");
    const relPath = (rawPrefix ? `${rawPrefix}/${rawName}` : rawName).replace(/\/+$/, "");
    const typeflag = String.fromCharCode(header[156] || 48);
    const mode = Number.parseInt(
      header.subarray(100, 108).toString("ascii").replace(/\0.*$/, "").trim() || "644",
      8,
    );
    const size = Number.parseInt(
      header.subarray(124, 136).toString("ascii").replace(/\0.*$/, "").trim() || "0",
      8,
    );
    const linkname = header.subarray(157, 257).toString("utf8").replace(/\0.*$/, "");

    const payloadEnd = offset + size;
    const paddedStep = size > 0 ? Math.ceil(size / 512) * 512 : 0;

    if (relPath) {
      const targetPath = resolveContainedPath(targetBaseDir, relPath);
      if (typeflag === "5") {
        fs.mkdirSync(targetPath, { recursive: true });
      } else if (typeflag === "2") {
        // Symlink: validate resolved link target stays within targetBaseDir when relative/explicit
        const linkResolved = path.isAbsolute(linkname)
          ? ""
          : resolveContainedPath(
              targetBaseDir,
              path.posix.normalize(path.posix.join(path.posix.dirname(relPath), linkname)),
            );
        if (!linkResolved) {
          throw new Error(`Unsafe symlink target '${linkname}' in cache archive`);
        }
        fs.mkdirSync(path.dirname(targetPath), { recursive: true });
        if (fs.existsSync(targetPath)) fs.rmSync(targetPath, { recursive: true, force: true });
        fs.symlinkSync(linkname, targetPath);
        extractedSymlinks++;
      } else {
        fs.mkdirSync(path.dirname(targetPath), { recursive: true });
        fs.writeFileSync(targetPath, tarBuffer.subarray(offset, payloadEnd), {
          mode: Number.isFinite(mode) ? mode : 0o644,
        });
        extractedFiles++;
      }
    }

    offset += paddedStep;
  }

  return { extractedFiles, extractedSymlinks };
}

export interface ChunkManifest {
  version: 1;
  key: string;
  format: ArchiveCompressionFormat;
  totalBytes: number;
  chunks: string[];
  createdAt: string;
}

export class ContentAddressedChunkStore {
  private readonly chunksDir: string;
  private readonly manifestsDir: string;
  private readonly chunkSizeBytes: number;

  constructor(rootDir: string, chunkSizeBytes = 64 * 1024) {
    this.chunksDir = path.join(rootDir, "chunks");
    this.manifestsDir = path.join(rootDir, "manifests");
    this.chunkSizeBytes = Math.max(1024, chunkSizeBytes);
    fs.mkdirSync(this.chunksDir, { recursive: true });
    fs.mkdirSync(this.manifestsDir, { recursive: true });
  }

  hasManifest(key: string): boolean {
    return fs.existsSync(this.manifestPath(key));
  }

  private manifestPath(key: string): string {
    const safeKey = key.replace(/[^a-zA-Z0-9._-]/g, "_");
    return path.join(this.manifestsDir, `${safeKey}.json`);
  }

  saveBuffer(key: string, buffer: Buffer, format: ArchiveCompressionFormat): ChunkManifest {
    const chunkHashes: string[] = [];
    for (let pos = 0; pos < buffer.length; pos += this.chunkSizeBytes) {
      const slice = buffer.subarray(pos, Math.min(pos + this.chunkSizeBytes, buffer.length));
      const hash = crypto.createHash("sha256").update(slice).digest("hex");
      const chunkFile = path.join(this.chunksDir, hash);
      if (!fs.existsSync(chunkFile)) {
        fs.writeFileSync(chunkFile, slice);
      }
      chunkHashes.push(hash);
    }

    const manifest: ChunkManifest = {
      version: 1,
      key,
      format,
      totalBytes: buffer.length,
      chunks: chunkHashes,
      createdAt: new Date().toISOString(),
    };
    fs.writeFileSync(this.manifestPath(key), JSON.stringify(manifest, null, 2));
    return manifest;
  }

  loadBuffer(key: string): { manifest: ChunkManifest; buffer: Buffer } | null {
    const mp = this.manifestPath(key);
    if (!fs.existsSync(mp)) return null;
    const manifest = JSON.parse(fs.readFileSync(mp, "utf8")) as ChunkManifest;
    const parts: Buffer[] = [];
    for (const hash of manifest.chunks) {
      const chunkFile = path.join(this.chunksDir, hash);
      if (!fs.existsSync(chunkFile)) {
        throw new Error(`Missing cache chunk ${hash} for key ${key}`);
      }
      const chunk = fs.readFileSync(chunkFile);
      const actual = crypto.createHash("sha256").update(chunk).digest("hex");
      if (actual !== hash) {
        throw new Error(`Corrupted cache chunk ${hash}`);
      }
      parts.push(chunk);
    }
    return { manifest, buffer: Buffer.concat(parts) };
  }

  countChunks(): number {
    return fs.existsSync(this.chunksDir) ? fs.readdirSync(this.chunksDir).length : 0;
  }
}
