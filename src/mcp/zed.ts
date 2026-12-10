import { randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { McpTargetInstallResult } from "./config.js";
import { parseJsonc, setJsoncField } from "./jsonc-edit.js";

const SERVER_PATH = ["context_servers", "poly"];
const SERVER = { command: "poly", args: ["mcp"] };

function object(value: unknown): Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("Zed settings or context_servers.poly is not a valid JSONC object.");
  }
  return value as Record<string, unknown>;
}

function replaceSettings(filePath: string, before: string | undefined, after: string): void {
  const target = before === undefined ? filePath : fs.realpathSync(filePath);
  const directory = path.dirname(target);
  fs.mkdirSync(directory, { recursive: true });
  const temporary = path.join(directory, `.settings-${randomUUID()}.tmp`);
  try {
    const mode = before === undefined ? 0o600 : fs.statSync(target).mode & 0o777;
    fs.writeFileSync(temporary, after, { encoding: "utf8", mode, flag: "wx" });
    const current = fs.existsSync(target) ? fs.readFileSync(target, "utf8") : undefined;
    if (current !== before) throw new Error("Zed settings changed while Poly prepared the update.");
    fs.renameSync(temporary, target);
  } finally {
    fs.rmSync(temporary, { force: true });
  }
}

export function getZedConfigPath(): string {
  const home = os.homedir();
  if (process.platform === "win32") {
    return path.join(
      process.env.APPDATA || path.join(home, "AppData", "Roaming"),
      "Zed",
      "settings.json",
    );
  }
  const configDir =
    process.platform === "linux" || process.platform === "freebsd"
      ? process.env.FLATPAK_XDG_CONFIG_HOME || process.env.XDG_CONFIG_HOME
      : undefined;
  return path.join(configDir || path.join(home, ".config"), "zed", "settings.json");
}

export function installZedConfig(filePath: string, dryRun = false): McpTargetInstallResult {
  const result = { client: "zed" as const, displayName: "Zed (settings.json)", path: filePath };
  try {
    const exists = fs.existsSync(filePath);
    const raw = exists ? fs.readFileSync(filePath, "utf8") : "{}\n";
    const bom = raw.startsWith("\uFEFF") ? "\uFEFF" : "";
    const source = raw.slice(bom.length);
    const root = object(parseJsonc(source));
    const servers = object(root.context_servers === undefined ? {} : root.context_servers);
    const entry = object(servers.poly === undefined ? {} : servers.poly);
    if ("url" in entry || "settings" in entry) {
      throw new Error("Zed's existing poly server uses a remote URL or extension settings.");
    }

    let updated = source;
    const changes: string[] = [];
    for (const [key, value] of Object.entries(SERVER)) {
      const previous = JSON.stringify(entry[key]);
      const desired = JSON.stringify(value);
      if (previous !== desired) {
        updated = setJsoncField(updated, [...SERVER_PATH, key], value);
        if (previous !== undefined) changes.push(`- context_servers.poly.${key} = ${previous}`);
        changes.push(`+ context_servers.poly.${key} = ${desired}`);
      }
    }

    if (dryRun) {
      return {
        ...result,
        status: exists ? "updated" : "created",
        preview: changes.join("\n"),
      };
    }
    if (updated !== source) {
      replaceSettings(filePath, exists ? raw : undefined, bom + updated);
    }
    return { ...result, status: exists ? "updated" : "created" };
  } catch (error) {
    return { ...result, status: "skipped", error: (error as Error).message };
  }
}
