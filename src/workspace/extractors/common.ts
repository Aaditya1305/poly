import crypto from "node:crypto";
import fs from "node:fs";
import type { Ecosystem } from "../../types.js";

export interface ParsedManifestDep {
  name: string;
  version: string;
  ecosystem: Ecosystem;
}

/**
 * Computes a standardized SHA-256 digest of a file.
 */
export function computeFileHash(filePath: string): string {
  if (!fs.existsSync(filePath)) {
    return "";
  }
  const content = fs.readFileSync(filePath);
  const hash = crypto.createHash("sha256").update(content).digest("hex");
  return `sha256:${hash}`;
}
