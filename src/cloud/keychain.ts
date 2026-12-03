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
}

const DEFAULT_SERVICE = "poly-cloud";
const KEYCHAIN_REF_PREFIX = "keychain://";

function sanitizeAccountId(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9._:@/-]/g, "_");
}

function accountFilenameHash(service: string, account: string): string {
  return crypto.createHash("sha256").update(`${service}:${account}`, "utf8").digest("hex");
}

function deriveLocalVaultKey(baseDir: string): Buffer {
  const saltPath = path.join(baseDir, ".vault-salt");
  let salt: Buffer;
  if (fs.existsSync(saltPath)) {
    salt = Buffer.from(fs.readFileSync(saltPath, "utf8").trim(), "hex");
  } else {
    fs.mkdirSync(baseDir, { recursive: true, mode: 0o700 });
    salt = crypto.randomBytes(32);
    fs.writeFileSync(saltPath, salt.toString("hex"), { mode: 0o600 });
  }
  const ikm = `${os.hostname()}:${os.userInfo().username}:${baseDir}`;
  return Buffer.from(crypto.hkdfSync("sha256", ikm, salt, "poly-keychain-aes-256-gcm", 32));
}

export class OsKeychainStore {
  private readonly serviceName: string;
  private readonly baseDir: string;
  private readonly platform: NodeJS.Platform;
  private readonly forcedBackend?: KeychainBackendName;
  private readonly runner: KeychainCommandRunner;

  constructor(options: OsKeychainOptions = {}) {
    this.serviceName = options.serviceName || DEFAULT_SERVICE;
    this.baseDir = options.baseDir || path.join(os.homedir(), ".poly", "credentials");
    this.platform = options.platform || process.platform;
    this.forcedBackend =
      options.backend || (process.env.POLY_KEYCHAIN_BACKEND as KeychainBackendName | undefined);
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

  private setEncryptedFileSecret(account: string, secret: string): KeychainBackendName {
    const key = deriveLocalVaultKey(this.baseDir);
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
    const enc = Buffer.concat([cipher.update(secret, "utf8"), cipher.final()]);
    const tag = cipher.getAuthTag();
    const record = {
      v: 1,
      alg: "aes-256-gcm",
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
      const key = deriveLocalVaultKey(this.baseDir);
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
    } catch {
      return null;
    }
  }

  public setSecret(account: string, secret: string): { ref: string; backend: KeychainBackendName } {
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
      } catch {
        // Fall through to local encrypted keystore if DPAPI host unavailable
      }
    } else if (backend === "macos-keychain") {
      try {
        this.runner.execFileSync(
          "security",
          ["add-generic-password", "-U", "-s", this.serviceName, "-a", cleanAccount, "-w", secret],
          { encoding: "utf8" },
        );
        return { ref, backend: "macos-keychain" };
      } catch {
        // Fall through to encrypted file vault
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
      } catch {
        // Fall through to encrypted file vault
      }
    }

    const usedBackend = this.setEncryptedFileSecret(cleanAccount, secret);
    return { ref, backend: usedBackend };
  }

  public getSecret(accountOrRef: string, backendHint?: KeychainBackendName): string | null {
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
        } catch {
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
      } catch {
        // Check fallback file vault too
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
      } catch {
        // Check fallback file vault too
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
        } catch {
          // ignore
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
      } catch {
        // ignore
      }
    } else if (backend === "linux-secret-tool") {
      try {
        this.runner.execFileSync(
          "secret-tool",
          ["clear", "service", this.serviceName, "account", cleanAccount],
          { encoding: "utf8" },
        );
        deleted = true;
      } catch {
        // ignore
      }
    }

    return deleted;
  }
}
