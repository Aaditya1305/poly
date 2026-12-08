import {
  fetchFromRegistry,
  type RegistryRequestOptions,
  resolveRegistryTarget,
} from "../../registry/http-client.js";
import type { Ecosystem } from "../../types.js";

const REGISTRY_CACHE = new Map<string, string | null>();

export function clearOutdatedRegistryCache(): void {
  REGISTRY_CACHE.clear();
}

export type OutdatedFetchOptions = Pick<
  RegistryRequestOptions,
  "workspaceDir" | "registryUrl" | "authToken" | "airGapped" | "timeoutMs"
>;

function makeCacheKey(
  ecosystem: Ecosystem,
  pkgKey: string,
  options?: OutdatedFetchOptions,
): string {
  const resolved = resolveRegistryTarget(ecosystem, options);
  const scope = resolved.mirrorBase || "public";
  const mode = resolved.airGapped ? "airgap" : "online";
  return `${ecosystem}:${scope}:${mode}:${pkgKey}`;
}

/**
 * Wraps outdated version lookups with mirror/airgap-scoped memoization and error isolation.
 */
export async function cachedLatestLookup(
  ecosystem: Ecosystem,
  pkgKey: string,
  options: OutdatedFetchOptions | undefined,
  loader: () => Promise<string | null>,
): Promise<string | null> {
  const key = makeCacheKey(ecosystem, pkgKey, options);
  if (REGISTRY_CACHE.has(key)) {
    return REGISTRY_CACHE.get(key) || null;
  }

  try {
    const latest = await loader();
    REGISTRY_CACHE.set(key, latest);
    return latest;
  } catch {
    REGISTRY_CACHE.set(key, null);
    return null;
  }
}

export async function queryRegistry(
  ecosystem: Ecosystem,
  defaultBaseUrl: string,
  relativePath: string,
  options?: OutdatedFetchOptions,
  extra?: Pick<RegistryRequestOptions, "method" | "body" | "headers">,
): Promise<Response | null> {
  return fetchFromRegistry(ecosystem, defaultBaseUrl, relativePath, {
    ...options,
    ...extra,
  });
}

/**
 * Shared cached-JSON registry lookup helper eliminating repeated `!res?.ok` + `res.json()` boilerplate.
 */
export async function cachedJsonLookup<TData>(
  ecosystem: Ecosystem,
  pkgKey: string,
  defaultBaseUrl: string,
  relativePath: string,
  extractVersion: (data: TData) => string | null | undefined,
  options?: OutdatedFetchOptions,
  extra?: Pick<RegistryRequestOptions, "method" | "body" | "headers">,
): Promise<string | null> {
  return cachedLatestLookup(ecosystem, pkgKey, options, async () => {
    const res = await queryRegistry(ecosystem, defaultBaseUrl, relativePath, options, extra);
    if (!res?.ok) return null;
    const data = (await res.json()) as TData;
    return extractVersion(data) || null;
  });
}

/**
 * Shared cached-text registry lookup helper for XML/HTML metadata endpoints.
 */
export async function cachedTextLookup(
  ecosystem: Ecosystem,
  pkgKey: string,
  defaultBaseUrl: string,
  relativePath: string,
  extractVersion: (text: string) => string | null | undefined,
  options?: OutdatedFetchOptions,
  extra?: Pick<RegistryRequestOptions, "method" | "body" | "headers">,
): Promise<string | null> {
  return cachedLatestLookup(ecosystem, pkgKey, options, async () => {
    const res = await queryRegistry(ecosystem, defaultBaseUrl, relativePath, options, extra);
    if (!res?.ok) return null;
    const text = await res.text();
    return extractVersion(text) || null;
  });
}
