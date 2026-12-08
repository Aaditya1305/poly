import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import type { ExecutionResult, PackageSpec } from "../types.js";

function validateCommandName(command: string): void {
  if (!command || /[\0\r\n]/.test(command)) {
    throw new Error(`Invalid executable command: '${String(command)}'`);
  }
}

function resolveWindowsExecutable(command: string): string | null {
  validateCommandName(command);
  if (fs.existsSync(command)) return command;
  try {
    const out = execFileSync("where.exe", [command], {
      encoding: "utf-8",
      stdio: ["ignore", "pipe", "ignore"],
      windowsHide: true,
    });
    const candidates = out
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);
    const preferred =
      candidates.find((c) => /\.(exe|com)$/i.test(c)) ??
      candidates.find((c) => /\.(cmd|bat)$/i.test(c)) ??
      candidates[0];
    return preferred ?? null;
  } catch {
    return null;
  }
}

function resolveNodeCmdShim(cmdPath: string): { nodeExe: string; scriptPath: string } | null {
  try {
    const content = fs.readFileSync(cmdPath, "utf-8");
    const dir = path.dirname(cmdPath);
    const matches = Array.from(content.matchAll(/%[~]?dp0%\\([^"'\r\n]+?\.(?:mjs|cjs|js))/gi)).map(
      (m) => path.resolve(dir, m[1]),
    );

    // Prefer primary CLI entrypoints over auxiliary helper scripts such as npm-prefix.js.
    const preferred =
      matches.find(
        (candidate) => !candidate.endsWith("npm-prefix.js") && fs.existsSync(candidate),
      ) ?? matches.find((candidate) => fs.existsSync(candidate));
    if (!preferred) return null;

    const localNode = path.join(dir, "node.exe");
    const nodeExe = fs.existsSync(localNode) ? localNode : process.execPath;
    return { nodeExe, scriptPath: preferred };
  } catch {
    return null;
  }
}

export abstract class BaseEngine {
  abstract readonly name: string;
  abstract readonly ecosystem: string;

  /**
   * Returns the effective CLI executable resolved for this engine instance.
   */
  getEffectiveCli(): string {
    return this.name;
  }

  /**
   * Checks if an executable command is available in the current PATH.
   */
  protected isCommandAvailable(command: string): boolean {
    try {
      validateCommandName(command);
      const isWindows = process.platform === "win32";
      execFileSync(isWindows ? "where.exe" : "which", [command], {
        stdio: "ignore",
        windowsHide: true,
      });
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Resolves the CLI command and arguments to add a dependency.
   */
  abstract resolveAddArgs(pkg: PackageSpec): { command: string; args: string[] };

  /**
   * Resolves the CLI command and arguments to remove a dependency.
   */
  abstract resolveRemoveArgs(pkg: PackageSpec): { command: string; args: string[] };

  /**
   * Resolves the CLI command and arguments to install/sync all dependencies.
   */
  abstract resolveInstallArgs(): { command: string; args: string[] };

  /**
   * Resolves the CLI command and arguments to update dependencies.
   */
  abstract resolveUpdateArgs(pkg?: PackageSpec): { command: string; args: string[] };

  /**
   * Optional manifest mutation hook executed before running add CLI commands (for Tier 2 ecosystems).
   */
  applyManifestAdd?(
    pkg: PackageSpec,
    cwd: string,
  ): { manifestFile: string; changed: boolean } | null;

  /**
   * Optional manifest mutation hook executed before running remove CLI commands (for Tier 2 ecosystems).
   */
  applyManifestRemove?(
    pkg: PackageSpec,
    cwd: string,
  ): { manifestFile: string; changed: boolean } | null;

  /**
   * Executes a native command asynchronously with performance timing and shell-free process invocation.
   */
  async execute(
    command: string,
    args: string[],
    cwd: string,
    options?: { silent?: boolean; env?: NodeJS.ProcessEnv },
  ): Promise<ExecutionResult> {
    const start = performance.now();
    validateCommandName(command);

    return new Promise((resolve, reject) => {
      for (const arg of args) {
        if (/[\0\r\n]/.test(arg)) {
          throw new Error("Control characters are not permitted in command arguments");
        }
      }

      let spawnCmd = command;
      let spawnArgs = args;

      if (process.platform === "win32") {
        const resolved = resolveWindowsExecutable(command) ?? command;
        const ext = path.extname(resolved).toLowerCase();
        if (ext === ".cmd" || ext === ".bat") {
          const shim = resolveNodeCmdShim(resolved);
          if (!shim) {
            throw new Error(
              `Cannot safely execute batch wrapper '${resolved}' without a resolved binary entrypoint`,
            );
          }
          spawnCmd = shim.nodeExe;
          spawnArgs = [shim.scriptPath, ...args];
        } else {
          spawnCmd = resolved;
        }
      }

      const child = spawn(spawnCmd, spawnArgs, {
        cwd,
        shell: false,
        windowsHide: true,
        stdio: options?.silent ? "pipe" : "inherit",
        env: options?.env ? { ...process.env, ...options.env } : process.env,
      });

      let stdout = "";
      let stderr = "";

      if (options?.silent && child.stdout && child.stderr) {
        child.stdout.on("data", (chunk) => {
          stdout += chunk.toString();
        });
        child.stderr.on("data", (chunk) => {
          stderr += chunk.toString();
        });
      }

      child.on("error", (err) => {
        reject(err);
      });

      child.on("close", (code, signal) => {
        const durationMs = Math.round(performance.now() - start);
        resolve({
          engine: this.name,
          command,
          args,
          exitCode: code ?? 1,
          ...(signal ? { signal } : {}),
          stdout,
          stderr,
          durationMs,
        });
      });
    });
  }
}
