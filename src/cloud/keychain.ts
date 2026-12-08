import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export type KeychainBackendName =
  | "dpapi"
  | "macos-keychain"
  | "linux-secret-tool"
  | "encrypted-file";

export type KeychainErrorCode =
  | "KEYCHAIN_UNAVAILABLE"
  | "VAULT_KEY_REQUIRED"
  | "VAULT_CORRUPTED"
  | "KEYCHAIN_IO_ERROR"
  | "INVALID_SECRET";

export class KeychainError extends Error {
  public readonly code: KeychainErrorCode;

  constructor(code: KeychainErrorCode, message: string, cause?: unknown) {
    super(message, cause !== undefined ? { cause } : undefined);
    this.name = "KeychainError";
    this.code = code;
  }
}

export interface KeychainCommandRunner {
  execFileSync: (
    file: string,
    args: string[],
    options?: { input?: string; encoding?: BufferEncoding; stdio?: ["pipe", "pipe", "pipe"] },
  ) => string;
}

export interface OsKeychainOptions {
  serviceName?: string;
  baseDir?: string;
  backend?: KeychainBackendName;
  platform?: NodeJS.Platform;
  runner?: KeychainCommandRunner;
  /** Explicit user passphrase/secret for fallback encrypted-file KDF (or POLY_VAULT_SECRET). */
  vaultSecret?: string;
  /** Path to keyfile supplying fallback KDF key material (or POLY_VAULT_KEYFILE). */
  vaultKeyFile?: string;
  /** Require explicit user secret/keyfile or OS-protected key; reject auto-generated keyfile. */
  requireExplicitKey?: boolean;
}

const DEFAULT_SERVICE = "poly-cloud";
const KEYCHAIN_REF_PREFIX = "keychain://";

function sanitizeAccountId(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9._:@/-]/g, "_");
}

function accountFilenameHash(service: string, account: string): string {
  return crypto.createHash("sha256").update(`${service}:${account}`, "utf8").digest("hex");
}

function ensureSalt(baseDir: string): Buffer {
  const saltPath = path.join(baseDir, ".vault-salt");
  fs.mkdirSync(baseDir, { recursive: true, mode: 0o700 });
  if (fs.existsSync(saltPath)) {
    const raw = fs.readFileSync(saltPath, "utf8").trim();
    const parsed = Buffer.from(raw, "hex");
    if (parsed.length >= 16) return parsed;
  }
  const salt = crypto.randomBytes(32);
  fs.writeFileSync(saltPath, salt.toString("hex"), { mode: 0o600 });
  return salt;
}

function tryReadDpapiProtectedKey(
  baseDir: string,
  platform: NodeJS.Platform,
  runner: KeychainCommandRunner,
): Buffer | null {
  if (platform !== "win32") return null;
  const dpapiKeyPath = path.join(baseDir, ".vault-key.dpapi");
  if (!fs.existsSync(dpapiKeyPath)) return null;
  const b64 = fs.readFileSync(dpapiKeyPath, "utf8").trim();
  if (!b64) return null;
  const psScript = [
    "Add-Type -AssemblyName System.Security;",
    "$b64 = [Console]::In.ReadToEnd().Trim();",
    "$enc = [Convert]::FromBase64String($b64);",
    "$plain = [System.Security.Cryptography.ProtectedData]::Unprotect($enc, $null, [System.Security.Cryptography.DataProtectionScope]::CurrentUser);",
    "[Convert]::ToBase64String($plain)",
  ].join(" ");
  const outB64 = runner
    .execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", psScript], {
      input: b64,
      encoding: "utf8",
    })
    .trim();
  const decoded = Buffer.from(outB64, "base64");
  return decoded.length >= 32 ? decoded : null;
}

function tryCreateDpapiProtectedKey(
  baseDir: string,
  platform: NodeJS.Platform,
  runner: KeychainCommandRunner,
): Buffer | null {
  if (platform !== "win32") return null;
  const rawKey = crypto.randomBytes(32);
  const psScript = [
    "Add-Type -AssemblyName System.Security;",
    "$raw = [Convert]::FromBase64String([Console]::In.ReadToEnd().Trim());",
    "$prot = [System.Security.Cryptography.ProtectedData]::Protect($raw, $null, [System.Security.Cryptography.DataProtectionScope]::CurrentUser);",
    "[Convert]::ToBase64String($prot)",
  ].join(" ");
  const protectedB64 = runner
    .execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", psScript], {
      input: rawKey.toString("base64"),
      encoding: "utf8",
    })
    .trim();
  if (!protectedB64) return null;
  fs.mkdirSync(baseDir, { recursive: true, mode: 0o700 });
  fs.writeFileSync(path.join(baseDir, ".vault-key.dpapi"), protectedB64, { mode: 0o600 });
  return rawKey;
}

export class OsKeychainStore {
  private readonly serviceName: string;
  private readonly baseDir: string;
  private readonly platform: NodeJS.Platform;
  private readonly forcedBackend?: KeychainBackendName;
  private readonly runner: KeychainCommandRunner;
  private readonly vaultSecret?: string;
  private readonly vaultKeyFile?: string;
  private readonly requireExplicitKey: boolean;
  public lastError?: KeychainError;

  constructor(options: OsKeychainOptions = {}) {
    this.serviceName = options.serviceName || DEFAULT_SERVICE;
    this.baseDir = options.baseDir || path.join(os.homedir(), ".poly", "credentials");
    this.platform = options.platform || process.platform;
    this.forcedBackend =
      options.backend || (process.env.POLY_KEYCHAIN_BACKEND as KeychainBackendName | undefined);
    this.vaultSecret = options.vaultSecret || process.env.POLY_VAULT_SECRET;
    this.vaultKeyFile = options.vaultKeyFile || process.env.POLY_VAULT_KEYFILE;
    this.requireExplicitKey =
      options.requireExplicitKey ?? process.env.POLY_REQUIRE_VAULT_KEY === "1";
    this.runner = options.runner || {
      execFileSync: (file, args, opts) =>
        execFileSync(file, args, {
          input: opts?.input,
          encoding: opts?.encoding ?? "utf8",
          stdio: opts?.stdio ?? ["pipe", "pipe", "pipe"],
          windowsHide: true,
        }),
    };
  }

  public detectBackend(): KeychainBackendName {
    if (this.forcedBackend) return this.forcedBackend;
    if (this.platform === "win32") return "dpapi";
    if (this.platform === "darwin") return "macos-keychain";
    if (this.platform === "linux") return "linux-secret-tool";
    return "encrypted-file";
  }

  public makeRef(account: string): string {
    return `${KEYCHAIN_REF_PREFIX}${this.serviceName}/${sanitizeAccountId(account)}`;
  }

  public static parseRef(ref: string): { service: string; account: string } | null {
    if (!ref.startsWith(KEYCHAIN_REF_PREFIX)) return null;
    const rest = ref.slice(KEYCHAIN_REF_PREFIX.length);
    const slashIdx = rest.indexOf("/");
    if (slashIdx <= 0 || slashIdx >= rest.length - 1) return null;
    return {
      service: rest.slice(0, slashIdx),
      account: rest.slice(slashIdx + 1),
    };
  }

  private getBlobPath(account: string, ext: string): string {
    fs.mkdirSync(this.baseDir, { recursive: true, mode: 0o700 });
    return path.join(this.baseDir, `${accountFilenameHash(this.serviceName, account)}.${ext}`);
  }

  /**
   * Resolves AES-256-GCM key via scrypt using:
   * 1) Explicit user secret (`vaultSecret` / `POLY_VAULT_SECRET`),
   * 2) User keyfile (`vaultKeyFile` / `POLY_VAULT_KEYFILE`),
   * 3) OS-protected `.vault-key.dpapi` on Windows, or
   * 4) High-entropy `0o600` CSPRNG keyfile (unless `requireExplicitKey` is enabled).
   */
  private deriveLocalVaultKey(createIfMissing: boolean): Buffer {
    const salt = ensureSalt(this.baseDir);

    if (this.vaultSecret && this.vaultSecret.trim().length > 0) {
      return crypto.scryptSync(this.vaultSecret, salt, 32, { N: 16384, r: 8, p: 1 });
    }

    if (this.vaultKeyFile) {
      if (!fs.existsSync(this.vaultKeyFile)) {
        throw new KeychainError(
          "VAULT_KEY_REQUIRED",
          `Configured vault keyfile does not exist: ${this.vaultKeyFile}`,
        );
      }
      const keyMaterial = fs.readFileSync(this.vaultKeyFile);
      if (keyMaterial.length < 16) {
        throw new KeychainError(
          "VAULT_KEY_REQUIRED",
          `Vault keyfile '${this.vaultKeyFile}' must contain at least 16 bytes of entropy`,
        );
      }
      return crypto.scryptSync(keyMaterial, salt, 32, { N: 16384, r: 8, p: 1 });
    }

    try {
      const dpapiKey = tryReadDpapiProtectedKey(this.baseDir, this.platform, this.runner);
      if (dpapiKey) {
        return crypto.scryptSync(dpapiKey, salt, 32, { N: 16384, r: 8, p: 1 });
      }
      if (createIfMissing) {
        const createdDpapi = tryCreateDpapiProtectedKey(this.baseDir, this.platform, this.runner);
        if (createdDpapi) {
          return crypto.scryptSync(createdDpapi, salt, 32, { N: 16384, r: 8, p: 1 });
        }
      }
    } catch (err: unknown) {
      this.lastError = new KeychainError(
        "KEYCHAIN_UNAVAILABLE",
        "DPAPI key protection unavailable; checking CSPRNG keyfile fallback",
        err,
      );
    }

    if (this.requireExplicitKey) {
      throw new KeychainError(
        "VAULT_KEY_REQUIRED",
        "Fallback encrypted-file vault requires POLY_VAULT_SECRET, POLY_VAULT_KEYFILE, or an OS-protected key.",
      );
    }

    const csprngKeyPath = path.join(this.baseDir, ".vault-key");
    if (fs.existsSync(csprngKeyPath)) {
      const rawKey = Buffer.from(fs.readFileSync(csprngKeyPath, "utf8").trim(), "hex");
      if (rawKey.length < 32) {
        throw new KeychainError(
          "VAULT_CORRUPTED",
          `Corrupted fallback vault keyfile at ${csprngKeyPath}`,
        );
      }
      return crypto.scryptSync(rawKey, salt, 32, { N: 16384, r: 8, p: 1 });
    }

    if (!createIfMissing) {
      throw new KeychainError(
        "VAULT_KEY_REQUIRED",
        `Fallback vault key missing under ${this.baseDir}; set POLY_VAULT_SECRET or re-authenticate.`,
      );
    }

    fs.mkdirSync(this.baseDir, { recursive: true, mode: 0o700 });
    const rawKey = crypto.randomBytes(32);
    fs.writeFileSync(csprngKeyPath, rawKey.toString("hex"), { mode: 0o600 });
    return crypto.scryptSync(rawKey, salt, 32, { N: 16384, r: 8, p: 1 });
  }

  private setEncryptedFileSecret(account: string, secret: string): KeychainBackendName {
    const key = this.deriveLocalVaultKey(true);
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
    const enc = Buffer.concat([cipher.update(secret, "utf8"), cipher.final()]);
    const tag = cipher.getAuthTag();
    const record = {
      v: 2,
      alg: "aes-256-gcm",
      kdf: "scrypt",
      iv: iv.toString("base64"),
      tag: tag.toString("base64"),
      ciphertext: enc.toString("base64"),
    };
    fs.writeFileSync(this.getBlobPath(account, "enc.json"), JSON.stringify(record), {
      mode: 0o600,
    });
    return "encrypted-file";
  }

  private getEncryptedFileSecret(account: string): string | null {
    const filePath = this.getBlobPath(account, "enc.json");
    if (!fs.existsSync(filePath)) return null;
    try {
      const parsed = JSON.parse(fs.readFileSync(filePath, "utf8")) as {
        iv: string;
        tag: string;
        ciphertext: string;
      };
      const key = this.deriveLocalVaultKey(false);
      const decipher = crypto.createDecipheriv(
        "aes-256-gcm",
        key,
        Buffer.from(parsed.iv, "base64"),
      );
      decipher.setAuthTag(Buffer.from(parsed.tag, "base64"));
      const dec = Buffer.concat([
        decipher.update(Buffer.from(parsed.ciphertext, "base64")),
        decipher.final(),
      ]);
      return dec.toString("utf8");
    } catch (err: unknown) {
      const typed =
        err instanceof KeychainError
          ? err
          : new KeychainError(
              "VAULT_CORRUPTED",
              `Failed to decrypt vault secret for '${account}': ${err instanceof Error ? err.message : String(err)}`,
              err,
            );
      this.lastError = typed;
      throw typed;
    }
  }

  public setSecret(account: string, secret: string): { ref: string; backend: KeychainBackendName } {
    this.lastError = undefined;
    const cleanAccount = sanitizeAccountId(account);
    const backend = this.detectBackend();
    const ref = this.makeRef(cleanAccount);

    if (backend === "dpapi") {
      try {
        // Stdin keeps the secret off process argv
        const psScript = [
          "Add-Type -AssemblyName System.Security;",
          "$secret = [Console]::In.ReadToEnd();",
          "$bytes = [System.Text.Encoding]::UTF8.GetBytes($secret);",
          "$protected = [System.Security.Cryptography.ProtectedData]::Protect($bytes, $null, [System.Security.Cryptography.DataProtectionScope]::CurrentUser);",
          "[Convert]::ToBase64String($protected)",
        ].join(" ");
        const encoded = this.runner
          .execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", psScript], {
            input: secret,
            encoding: "utf8",
          })
          .trim();
        if (encoded) {
          fs.writeFileSync(this.getBlobPath(cleanAccount, "dpapi"), encoded, { mode: 0o600 });
          return { ref, backend: "dpapi" };
        }
      } catch (err: unknown) {
        this.lastError = new KeychainError(
          "KEYCHAIN_UNAVAILABLE",
          "Windows DPAPI store failed; falling back to scrypt encrypted vault",
          err,
        );
      }
    } else if (backend === "macos-keychain") {
      try {
        if (/[\r\n\0]/.test(secret)) {
          throw new KeychainError(
            "INVALID_SECRET",
            "Multiline secrets cannot be passed to security -i stdin parser",
          );
        }
        const quoteSecurityArg = (value: string) =>
          `"${value.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
        // Pass interactive command via stdin so plaintext secrets never appear in process argv.
        const stdinScript = `add-generic-password -U -s ${quoteSecurityArg(this.serviceName)} -a ${quoteSecurityArg(cleanAccount)} -w ${quoteSecurityArg(secret)}\n`;
        this.runner.execFileSync("security", ["-i"], {
          input: stdinScript,
          encoding: "utf8",
        });
        return { ref, backend: "macos-keychain" };
      } catch (err: unknown) {
        this.lastError =
          err instanceof KeychainError
            ? err
            : new KeychainError(
                "KEYCHAIN_UNAVAILABLE",
                "macOS Keychain store failed; falling back to scrypt encrypted vault",
                err,
              );
      }
    } else if (backend === "linux-secret-tool") {
      try {
        this.runner.execFileSync(
          "secret-tool",
          [
            "store",
            `--label=Poly Cloud (${cleanAccount})`,
            "service",
            this.serviceName,
            "account",
            cleanAccount,
          ],
          { input: secret, encoding: "utf8" },
        );
        return { ref, backend: "linux-secret-tool" };
      } catch (err: unknown) {
        this.lastError = new KeychainError(
          "KEYCHAIN_UNAVAILABLE",
          "Linux secret-tool store failed; falling back to scrypt encrypted vault",
          err,
        );
      }
    }

    const usedBackend = this.setEncryptedFileSecret(cleanAccount, secret);
    return { ref, backend: usedBackend };
  }

  public getSecret(accountOrRef: string, backendHint?: KeychainBackendName): string | null {
    this.lastError = undefined;
    const parsedRef = OsKeychainStore.parseRef(accountOrRef);
    const cleanAccount = sanitizeAccountId(parsedRef ? parsedRef.account : accountOrRef);
    const backend = backendHint || this.detectBackend();

    if (backend === "dpapi") {
      const dpapiPath = this.getBlobPath(cleanAccount, "dpapi");
      if (fs.existsSync(dpapiPath)) {
        try {
          const protectedB64 = fs.readFileSync(dpapiPath, "utf8").trim();
          const psScript = [
            "Add-Type -AssemblyName System.Security;",
            "$b64 = [Console]::In.ReadToEnd().Trim();",
            "$enc = [Convert]::FromBase64String($b64);",
            "$plain = [System.Security.Cryptography.ProtectedData]::Unprotect($enc, $null, [System.Security.Cryptography.DataProtectionScope]::CurrentUser);",
            "[Console]::Out.Write([System.Text.Encoding]::UTF8.GetString($plain))",
          ].join(" ");
          return this.runner
            .execFileSync(
              "powershell.exe",
              ["-NoProfile", "-NonInteractive", "-Command", psScript],
              { input: protectedB64, encoding: "utf8" },
            )
            .replace(/\r?\n$/, "");
        } catch (err: unknown) {
          this.lastError = new KeychainError(
            "KEYCHAIN_UNAVAILABLE",
            `DPAPI read failed for '${cleanAccount}'`,
            err,
          );
          return null;
        }
      }
    } else if (backend === "macos-keychain") {
      try {
        return this.runner
          .execFileSync(
            "security",
            ["find-generic-password", "-s", this.serviceName, "-a", cleanAccount, "-w"],
            { encoding: "utf8" },
          )
          .replace(/\r?\n$/, "");
      } catch (err: unknown) {
        this.lastError = new KeychainError(
          "KEYCHAIN_UNAVAILABLE",
          `macOS Keychain lookup failed for '${cleanAccount}'; checking encrypted vault`,
          err,
        );
      }
    } else if (backend === "linux-secret-tool") {
      try {
        return this.runner
          .execFileSync(
            "secret-tool",
            ["lookup", "service", this.serviceName, "account", cleanAccount],
            { encoding: "utf8" },
          )
          .replace(/\r?\n$/, "");
      } catch (err: unknown) {
        this.lastError = new KeychainError(
          "KEYCHAIN_UNAVAILABLE",
          `Linux secret-tool lookup failed for '${cleanAccount}'; checking encrypted vault`,
          err,
        );
      }
    }

    return this.getEncryptedFileSecret(cleanAccount);
  }

  public deleteSecret(accountOrRef: string): boolean {
    const parsedRef = OsKeychainStore.parseRef(accountOrRef);
    const cleanAccount = sanitizeAccountId(parsedRef ? parsedRef.account : accountOrRef);
    let deleted = false;

    for (const ext of ["dpapi", "enc.json"]) {
      const p = this.getBlobPath(cleanAccount, ext);
      if (fs.existsSync(p)) {
        try {
          fs.unlinkSync(p);
          deleted = true;
        } catch (err: unknown) {
          this.lastError = new KeychainError(
            "KEYCHAIN_IO_ERROR",
            `Failed removing credential file '${p}'`,
            err,
          );
        }
      }
    }

    const backend = this.detectBackend();
    if (backend === "macos-keychain") {
      try {
        this.runner.execFileSync(
          "security",
          ["delete-generic-password", "-s", this.serviceName, "-a", cleanAccount],
          { encoding: "utf8" },
        );
        deleted = true;
      } catch (err: unknown) {
        this.lastError = new KeychainError(
          "KEYCHAIN_UNAVAILABLE",
          `macOS Keychain delete returned non-zero for '${cleanAccount}'`,
          err,
        );
      }
    } else if (backend === "linux-secret-tool") {
      try {
        this.runner.execFileSync(
          "secret-tool",
          ["clear", "service", this.serviceName, "account", cleanAccount],
          { encoding: "utf8" },
        );
        deleted = true;
      } catch (err: unknown) {
        this.lastError = new KeychainError(
          "KEYCHAIN_UNAVAILABLE",
          `Linux secret-tool clear returned non-zero for '${cleanAccount}'`,
          err,
        );
      }
    }

    return deleted;
  }
}
