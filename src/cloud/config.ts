import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { trimTrailingSlashes } from "../strings.js";
import { type KeychainBackendName, OsKeychainStore } from "./keychain.js";
import type { StoredUserCloudConfigFile, UserCloudConfig } from "./types.js";

export function getUserConfigDir(): string {
  return path.join(os.homedir(), ".poly");
}

export function getUserConfigPath(): string {
  return path.join(getUserConfigDir(), "config.json");
}

function getKeychainForConfig(filePath: string, backend?: KeychainBackendName): OsKeychainStore {
  return new OsKeychainStore({
    baseDir: path.join(path.dirname(filePath), "credentials"),
    backend,
  });
}

function makeAccountId(apiUrl: string, workspace: string, tenantId?: string): string {
  const cleanUrl = trimTrailingSlashes(apiUrl);
  const cleanWs = (workspace || "default").trim();
  return tenantId ? `${cleanUrl}:${tenantId}:${cleanWs}` : `${cleanUrl}:${cleanWs}`;
}

/**
 * Loads stored user credentials from ~/.poly/config.json, resolving tokenRef via OS Keychain/DPAPI.
 * Automatically migrates any legacy plaintext `token` field into OS Keychain/DPAPI storage.
 */
export function loadUserConfig(customPath?: string): UserCloudConfig | null {
  const filePath = customPath || getUserConfigPath();
  if (!fs.existsSync(filePath)) {
    return null;
  }

  try {
    const raw = fs.readFileSync(filePath, "utf8");
    const parsed = JSON.parse(raw) as StoredUserCloudConfigFile;
    if (!parsed || typeof parsed !== "object" || !parsed.apiUrl) {
      return null;
    }

    const cleanUrl = String(parsed.apiUrl).replace(/\/+$/, "");
    const workspace = parsed.workspace ? String(parsed.workspace) : "default";
    const keychain = getKeychainForConfig(filePath);

    let token: string | null = null;
    if (parsed.tokenRef) {
      token = keychain.getSecret(
        parsed.tokenRef,
        parsed.tokenBackend as KeychainBackendName | undefined,
      );
    }

    // Legacy migration: migrate plaintext token on disk into OS Keychain/DPAPI and strip from JSON
    if (!token && parsed.token) {
      token = String(parsed.token);
      const account = makeAccountId(cleanUrl, workspace, parsed.tenantId);
      const stored = keychain.setSecret(account, token);
      const migrated: StoredUserCloudConfigFile = {
        apiUrl: cleanUrl,
        tokenRef: stored.ref,
        tokenBackend: stored.backend,
        workspace,
        tenantId: parsed.tenantId,
        authMethod: parsed.authMethod,
        expiresAt: parsed.expiresAt,
        user: parsed.user,
        updatedAt: parsed.updatedAt || new Date().toISOString(),
      };
      fs.writeFileSync(filePath, JSON.stringify(migrated, null, 2), { mode: 0o600 });
    }

    if (!token) {
      return null;
    }

    return {
      apiUrl: cleanUrl,
      token,
      tokenRef: parsed.tokenRef,
      tokenBackend: parsed.tokenBackend,
      workspace,
      tenantId: parsed.tenantId,
      authMethod: parsed.authMethod,
      expiresAt: parsed.expiresAt,
      user: parsed.user,
      updatedAt: parsed.updatedAt,
    };
  } catch {
    return null;
  }
}

/**
 * Stores credentials securely: secret token goes into OS Keychain / Windows DPAPI / encrypted vault;
 * ~/.poly/config.json only stores non-secret metadata + tokenRef pointer (0o600 on POSIX).
 */
export function saveUserConfig(config: UserCloudConfig, customPath?: string): void {
  const filePath = customPath || getUserConfigPath();
  const dir = path.dirname(filePath);

  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  }

  const cleanUrl = trimTrailingSlashes(config.apiUrl);
  const cleanWs = (config.workspace || "default").trim();
  const keychain = getKeychainForConfig(filePath);
  const account = makeAccountId(cleanUrl, cleanWs, config.tenantId);
  const stored = keychain.setSecret(account, config.token.trim());

  const payload: StoredUserCloudConfigFile = {
    apiUrl: cleanUrl,
    tokenRef: stored.ref,
    tokenBackend: stored.backend,
    workspace: cleanWs,
    ...(config.tenantId ? { tenantId: config.tenantId } : {}),
    ...(config.authMethod ? { authMethod: config.authMethod } : {}),
    ...(config.expiresAt ? { expiresAt: config.expiresAt } : {}),
    user: config.user,
    updatedAt: new Date().toISOString(),
  };

  fs.writeFileSync(filePath, JSON.stringify(payload, null, 2), {
    mode: 0o600,
  });
}

/**
 * Deletes ~/.poly/config.json and revokes the associated OS Keychain/DPAPI entry.
 */
export function deleteUserConfig(customPath?: string): boolean {
  const filePath = customPath || getUserConfigPath();
  if (fs.existsSync(filePath)) {
    try {
      const raw = fs.readFileSync(filePath, "utf8");
      const parsed = JSON.parse(raw) as StoredUserCloudConfigFile;
      if (parsed?.tokenRef) {
        getKeychainForConfig(filePath).deleteSecret(parsed.tokenRef);
      } else if (parsed?.apiUrl) {
        getKeychainForConfig(filePath).deleteSecret(
          makeAccountId(parsed.apiUrl, parsed.workspace || "default", parsed.tenantId),
        );
      }
    } catch {
      // Best-effort keychain cleanup
    }
    try {
      fs.unlinkSync(filePath);
      return true;
    } catch {
      return false;
    }
  }
  return false;
}

/**
 * Resolves cloud configuration following precedence:
 * 1. Explicit CLI options (--url, --token, --workspace)
 * 2. Environment variables (POLY_CACHE_URL/POLY_CLOUD_URL, POLY_CACHE_TOKEN/POLY_CLOUD_TOKEN/POLY_TOKEN, POLY_CACHE_WORKSPACE)
 * 3. ~/.poly/config.json + OS Keychain/DPAPI
 */
export function resolveCloudConfig(
  options?: { apiUrl?: string; token?: string; workspace?: string; tenantId?: string },
  customPath?: string,
): UserCloudConfig | null {
  const fileConfig = loadUserConfig(customPath);

  const envUrl = process.env.POLY_CACHE_URL || process.env.POLY_CLOUD_URL;
  const envToken =
    process.env.POLY_CACHE_TOKEN || process.env.POLY_CLOUD_TOKEN || process.env.POLY_TOKEN;
  const envWorkspace =
    process.env.POLY_CACHE_WORKSPACE || process.env.POLY_WORKSPACE || process.env.POLY_TEAM;

  const apiUrl = options?.apiUrl || envUrl || fileConfig?.apiUrl;
  const token = options?.token || envToken || fileConfig?.token;
  const workspace = options?.workspace || envWorkspace || fileConfig?.workspace || "default";
  const tenantId = options?.tenantId || process.env.POLY_TENANT_ID || fileConfig?.tenantId;

  if (!apiUrl || !token) {
    return null;
  }

  return {
    apiUrl: trimTrailingSlashes(apiUrl),
    token: token.trim(),
    tokenRef: fileConfig?.tokenRef,
    tokenBackend: fileConfig?.tokenBackend,
    workspace: workspace.trim(),
    ...(tenantId ? { tenantId } : {}),
    authMethod: fileConfig?.authMethod,
    expiresAt: fileConfig?.expiresAt,
    user: fileConfig?.user,
    updatedAt: fileConfig?.updatedAt,
  };
}
