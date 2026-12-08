import { trimTrailingSlashes } from "../strings.js";
import type { Ecosystem } from "../types.js";
import { RegistryRouter } from "./router.js";

export interface RegistryRequestOptions {
  workspaceDir?: string;
  registryUrl?: string;
  authToken?: string;
  airGapped?: boolean;
  timeoutMs?: number;
  method?: string;
  body?: RequestInit["body"];
  headers?: Record<string, string>;
}

export interface ResolvedRegistryTarget {
  mirrorBase: string;
  authToken?: string;
  airGapped: boolean;
  blockedByAirGap: boolean;
  headers: Record<string, string>;
}

/**
 * Resolves private registry mirrors, bearer auth headers, and `POLY_AIR_GAPPED=1` enforcement
 * identically for both security metadata checks and outdated dependency scans.
 */
export function resolveRegistryTarget(
  ecosystem: Ecosystem,
  options: RegistryRequestOptions = {},
): ResolvedRegistryTarget {
  const router = new RegistryRouter();
  const configured = router.loadRegistryConfig(options.workspaceDir || process.cwd())[ecosystem];
  const mirrorBase = trimTrailingSlashes(options.registryUrl || configured?.url || "");
  const authToken =
    options.authToken ||
    (configured?.authTokenEnv ? process.env[configured.authTokenEnv] : undefined);
  const airGapped = options.airGapped ?? process.env.POLY_AIR_GAPPED === "1";

  const headers: Record<string, string> = {
    Accept: "application/json",
    ...options.headers,
  };
  if (authToken) {
    headers.Authorization = `Bearer ${authToken}`;
  }

  return {
    mirrorBase,
    authToken,
    airGapped,
    blockedByAirGap: airGapped && !mirrorBase,
    headers,
  };
}

/**
 * Builds an outbound URL by substituting a configured private mirror base when present.
 */
export function buildRegistryUrl(
  defaultBaseUrl: string,
  relativePath: string,
  mirrorBase?: string,
): string {
  const base = (mirrorBase || defaultBaseUrl).replace(/\/+$/, "");
  const suffix = relativePath.startsWith("/") ? relativePath : `/${relativePath}`;
  return `${base}${suffix}`;
}

/**
 * Executes a registry HTTP request honoring mirror overrides, Bearer auth,
 * air-gapped policy (`POLY_AIR_GAPPED=1`), and guaranteed timeout cleanup.
 */
export async function fetchFromRegistry(
  ecosystem: Ecosystem,
  defaultBaseUrl: string,
  relativePath: string,
  options: RegistryRequestOptions = {},
): Promise<Response | null> {
  const resolved = resolveRegistryTarget(ecosystem, options);
  if (resolved.blockedByAirGap) {
    return null;
  }

  const targetUrl = defaultBaseUrl
    ? buildRegistryUrl(defaultBaseUrl, relativePath, resolved.mirrorBase)
    : relativePath;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? 2500);
  try {
    return await fetch(targetUrl, {
      method: options.method,
      body: options.body,
      headers: resolved.headers,
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timer);
  }
}
