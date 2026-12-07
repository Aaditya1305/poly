import fs from "node:fs";
import path from "node:path";
import type { Ecosystem } from "../types.js";
import { resolveWorkspaceMembers } from "../workspace/config.js";
import {
  extractBackendMobileDependencies,
  extractLongTailDependencies,
  extractPhase6Dependencies,
  extractPhase7Dependencies,
  extractPhase8Dependencies,
  extractPhase9Dependencies,
  extractPhase10Dependencies,
  extractTier2ManifestDependencies,
} from "../workspace/crypto.js";
import { compareSemver } from "./semver.js";
import type { OutdatedDependency, OutdatedScanReport } from "./types.js";

const REGISTRY_CACHE = new Map<string, string | null>();
const FETCH_TIMEOUT_MS = 2500;

export function clearOutdatedRegistryCache(): void {
  REGISTRY_CACHE.clear();
}

interface RawDependencyRef {
  name: string;
  version: string;
  ecosystem: Ecosystem;
  memberPath: string;
}

/**
 * Queries npm registry for latest published version of a package.
 */
async function fetchNpmLatest(name: string): Promise<string | null> {
  const cacheKey = `npm:${name}`;
  if (REGISTRY_CACHE.has(cacheKey)) return REGISTRY_CACHE.get(cacheKey) || null;

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
    const url = `https://registry.npmjs.org/${name.startsWith("@") ? name.replace("/", "%2F") : name}/latest`;
    const res = await fetch(url, {
      signal: controller.signal,
      headers: { Accept: "application/json" },
    });
    clearTimeout(timer);

    if (!res.ok) {
      REGISTRY_CACHE.set(cacheKey, null);
      return null;
    }

    const data = (await res.json()) as { version?: string };
    const latest = data.version || null;
    REGISTRY_CACHE.set(cacheKey, latest);
    return latest;
  } catch {
    REGISTRY_CACHE.set(cacheKey, null);
    return null;
  }
}

/**
 * Queries PyPI for latest published version of a package.
 */
async function fetchPypiLatest(name: string): Promise<string | null> {
  const cacheKey = `pypi:${name}`;
  if (REGISTRY_CACHE.has(cacheKey)) return REGISTRY_CACHE.get(cacheKey) || null;

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
    const url = `https://pypi.org/pypi/${encodeURIComponent(name)}/json`;
    const res = await fetch(url, { signal: controller.signal });
    clearTimeout(timer);

    if (!res.ok) {
      REGISTRY_CACHE.set(cacheKey, null);
      return null;
    }

    const data = (await res.json()) as { info?: { version?: string } };
    const latest = data.info?.version || null;
    REGISTRY_CACHE.set(cacheKey, latest);
    return latest;
  } catch {
    REGISTRY_CACHE.set(cacheKey, null);
    return null;
  }
}

/**
 * Queries crates.io for latest published version of a crate.
 */
async function fetchCratesLatest(name: string): Promise<string | null> {
  const cacheKey = `cargo:${name}`;
  if (REGISTRY_CACHE.has(cacheKey)) return REGISTRY_CACHE.get(cacheKey) || null;

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
    const url = `https://crates.io/api/v1/crates/${encodeURIComponent(name)}`;
    const res = await fetch(url, {
      signal: controller.signal,
      headers: { "User-Agent": "poly-cli/0.5.1 (developer@ritualdev.in)" },
    });
    clearTimeout(timer);

    if (!res.ok) {
      REGISTRY_CACHE.set(cacheKey, null);
      return null;
    }

    const data = (await res.json()) as { crate?: { max_version?: string } };
    const latest = data.crate?.max_version || null;
    REGISTRY_CACHE.set(cacheKey, latest);
    return latest;
  } catch {
    REGISTRY_CACHE.set(cacheKey, null);
    return null;
  }
}

/**
 * Queries Go proxy (proxy.golang.org) for latest published version of a module.
 */
async function fetchGoLatest(name: string): Promise<string | null> {
  const cacheKey = `go:${name}`;
  if (REGISTRY_CACHE.has(cacheKey)) return REGISTRY_CACHE.get(cacheKey) || null;

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
    const url = `https://proxy.golang.org/${name}/@latest`;
    const res = await fetch(url, { signal: controller.signal });
    clearTimeout(timer);

    if (!res.ok) {
      REGISTRY_CACHE.set(cacheKey, null);
      return null;
    }

    const data = (await res.json()) as { Version?: string };
    const latest = data.Version?.replace(/^v/, "") || null;
    REGISTRY_CACHE.set(cacheKey, latest);
    return latest;
  } catch {
    REGISTRY_CACHE.set(cacheKey, null);
    return null;
  }
}

async function fetchNugetLatest(name: string): Promise<string | null> {
  const cacheKey = `nuget:${name.toLowerCase()}`;
  if (REGISTRY_CACHE.has(cacheKey)) return REGISTRY_CACHE.get(cacheKey) || null;

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
    const res = await fetch(
      `https://api.nuget.org/v3-flatcontainer/${encodeURIComponent(name.toLowerCase())}/index.json`,
      { signal: controller.signal },
    );
    clearTimeout(timer);
    if (!res.ok) {
      REGISTRY_CACHE.set(cacheKey, null);
      return null;
    }
    const data = (await res.json()) as { versions?: string[] };
    const stable = (data.versions ?? []).filter((v) => !v.includes("-"));
    const latest = stable[stable.length - 1] ?? data.versions?.[data.versions.length - 1] ?? null;
    REGISTRY_CACHE.set(cacheKey, latest);
    return latest;
  } catch {
    REGISTRY_CACHE.set(cacheKey, null);
    return null;
  }
}

async function fetchComposerLatest(name: string): Promise<string | null> {
  const pkgKey = name.toLowerCase();
  const cacheKey = `composer:${pkgKey}`;
  if (REGISTRY_CACHE.has(cacheKey)) return REGISTRY_CACHE.get(cacheKey) || null;

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
    const res = await fetch(`https://repo.packagist.org/p2/${pkgKey}.json`, {
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (!res.ok) {
      REGISTRY_CACHE.set(cacheKey, null);
      return null;
    }
    const data = (await res.json()) as {
      packages?: Record<string, Array<{ version?: string }>>;
    };
    const list = data.packages?.[pkgKey] ?? Object.values(data.packages ?? {})[0] ?? [];
    const stable = list.find(
      (v) => v.version && !v.version.includes("dev") && !v.version.includes("-"),
    );
    const latest = (stable?.version ?? list[0]?.version)?.replace(/^v/, "") || null;
    REGISTRY_CACHE.set(cacheKey, latest);
    return latest;
  } catch {
    REGISTRY_CACHE.set(cacheKey, null);
    return null;
  }
}

async function fetchGemLatest(name: string): Promise<string | null> {
  const cacheKey = `gem:${name}`;
  if (REGISTRY_CACHE.has(cacheKey)) return REGISTRY_CACHE.get(cacheKey) || null;

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
    const res = await fetch(
      `https://rubygems.org/api/v1/versions/${encodeURIComponent(name)}.json`,
      {
        signal: controller.signal,
      },
    );
    clearTimeout(timer);
    if (!res.ok) {
      REGISTRY_CACHE.set(cacheKey, null);
      return null;
    }
    const items = (await res.json()) as Array<{ number?: string; prerelease?: boolean }>;
    const latest = items.find((i) => i.number && !i.prerelease)?.number ?? items[0]?.number ?? null;
    REGISTRY_CACHE.set(cacheKey, latest);
    return latest;
  } catch {
    REGISTRY_CACHE.set(cacheKey, null);
    return null;
  }
}

async function fetchPubLatest(name: string): Promise<string | null> {
  const cacheKey = `pub:${name}`;
  if (REGISTRY_CACHE.has(cacheKey)) return REGISTRY_CACHE.get(cacheKey) || null;

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
    const res = await fetch(`https://pub.dev/api/packages/${encodeURIComponent(name)}`, {
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (!res.ok) {
      REGISTRY_CACHE.set(cacheKey, null);
      return null;
    }
    const data = (await res.json()) as { latest?: { version?: string } };
    const latest = data.latest?.version || null;
    REGISTRY_CACHE.set(cacheKey, latest);
    return latest;
  } catch {
    REGISTRY_CACHE.set(cacheKey, null);
    return null;
  }
}

async function fetchGoogleMavenLatest(groupId: string, artifactId: string): Promise<string | null> {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
    const groupPath = groupId.replace(/\./g, "/");
    const url = `https://dl.google.com/dl/android/maven2/${groupPath}/${encodeURIComponent(artifactId)}/maven-metadata.xml`;
    const res = await fetch(url, { signal: controller.signal });
    clearTimeout(timer);
    if (!res.ok) return null;
    const xml = await res.text();
    const release = xml.match(/<release>([^<]+)<\/release>/)?.[1]?.trim();
    const latest = xml.match(/<latest>([^<]+)<\/latest>/)?.[1]?.trim();
    if (release) return release;
    if (latest) return latest;
    const versions = Array.from(xml.matchAll(/<version>([^<]+)<\/version>/g))
      .map((m) => m[1]?.trim())
      .filter((v): v is string => Boolean(v));
    return versions[versions.length - 1] ?? null;
  } catch {
    return null;
  }
}

async function fetchJitPackLatest(groupId: string, artifactId: string): Promise<string | null> {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
    const res = await fetch(
      `https://jitpack.io/api/builds/${encodeURIComponent(groupId)}/${encodeURIComponent(artifactId)}/latestOk`,
      { signal: controller.signal },
    );
    clearTimeout(timer);
    if (res.ok) {
      const data = (await res.json()) as { version?: string };
      if (data.version) return data.version;
    }
    const xmlController = new AbortController();
    const xmlTimer = setTimeout(() => xmlController.abort(), FETCH_TIMEOUT_MS);
    const groupPath = groupId.replace(/\./g, "/");
    const xmlRes = await fetch(
      `https://jitpack.io/${groupPath}/${encodeURIComponent(artifactId)}/maven-metadata.xml`,
      { signal: xmlController.signal },
    );
    clearTimeout(xmlTimer);
    if (!xmlRes.ok) return null;
    const xml = await xmlRes.text();
    return (
      xml.match(/<release>([^<]+)<\/release>/)?.[1]?.trim() ??
      xml.match(/<latest>([^<]+)<\/latest>/)?.[1]?.trim() ??
      null
    );
  } catch {
    return null;
  }
}

async function fetchMavenLatest(name: string): Promise<string | null> {
  const normalized = name.includes("/") ? name.replace("/", ":") : name;
  const cacheKey = `maven:${normalized}`;
  if (REGISTRY_CACHE.has(cacheKey)) return REGISTRY_CACHE.get(cacheKey) || null;

  const [groupId, artifactId] = normalized.split(":", 2);
  if (!groupId || !artifactId) return null;

  const lowerGroup = groupId.toLowerCase();
  if (
    lowerGroup.startsWith("androidx.") ||
    lowerGroup.startsWith("com.android.") ||
    lowerGroup.startsWith("com.google.android.") ||
    lowerGroup === "com.google.firebase"
  ) {
    const googleVer = await fetchGoogleMavenLatest(groupId, artifactId);
    if (googleVer) {
      REGISTRY_CACHE.set(cacheKey, googleVer);
      return googleVer;
    }
  } else if (lowerGroup.startsWith("com.github.")) {
    const jitpackVer = await fetchJitPackLatest(groupId, artifactId);
    if (jitpackVer) {
      REGISTRY_CACHE.set(cacheKey, jitpackVer);
      return jitpackVer;
    }
  }

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
    const url = `https://search.maven.org/solrsearch/select?q=g:${encodeURIComponent(groupId)}+AND+a:${encodeURIComponent(artifactId)}&core=gav&rows=20&wt=json`;
    const res = await fetch(url, { signal: controller.signal });
    clearTimeout(timer);
    if (!res.ok) {
      REGISTRY_CACHE.set(cacheKey, null);
      return null;
    }
    const data = (await res.json()) as { response?: { docs?: Array<{ v?: string }> } };
    const versions = (data.response?.docs ?? [])
      .map((d) => d.v)
      .filter((v): v is string => Boolean(v));
    const latest =
      versions.find((v) => !/-(?:alpha|beta|rc|m\d+|snapshot)/i.test(v)) ?? versions[0] ?? null;
    REGISTRY_CACHE.set(cacheKey, latest);
    return latest;
  } catch {
    REGISTRY_CACHE.set(cacheKey, null);
    return null;
  }
}

async function fetchHexLatest(name: string): Promise<string | null> {
  const cacheKey = `hex:${name}`;
  if (REGISTRY_CACHE.has(cacheKey)) return REGISTRY_CACHE.get(cacheKey) || null;

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
    const res = await fetch(`https://hex.pm/api/packages/${encodeURIComponent(name)}`, {
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (!res.ok) {
      REGISTRY_CACHE.set(cacheKey, null);
      return null;
    }
    const data = (await res.json()) as {
      releases?: Array<{ version?: string }>;
      latest_stable_version?: string;
    };
    const latest =
      data.latest_stable_version ??
      data.releases?.find((r) => r.version && !r.version.includes("-"))?.version ??
      data.releases?.[0]?.version ??
      null;
    REGISTRY_CACHE.set(cacheKey, latest);
    return latest;
  } catch {
    REGISTRY_CACHE.set(cacheKey, null);
    return null;
  }
}

async function fetchCocoaPodsLatest(name: string): Promise<string | null> {
  const cacheKey = `cocoapods:${name}`;
  if (REGISTRY_CACHE.has(cacheKey)) return REGISTRY_CACHE.get(cacheKey) || null;

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
    const res = await fetch(`https://trunk.cocoapods.org/api/v1/pods/${encodeURIComponent(name)}`, {
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (!res.ok) {
      REGISTRY_CACHE.set(cacheKey, null);
      return null;
    }
    const data = (await res.json()) as { versions?: Array<{ name?: string }> };
    const versions = (data.versions ?? [])
      .map((v) => v.name)
      .filter((v): v is string => Boolean(v));
    const latest = versions[versions.length - 1] ?? null;
    REGISTRY_CACHE.set(cacheKey, latest);
    return latest;
  } catch {
    REGISTRY_CACHE.set(cacheKey, null);
    return null;
  }
}

async function fetchSwiftLatest(name: string): Promise<string | null> {
  const stripped = name
    .replace(/^https?:\/\//i, "")
    .replace(/^github\.com\//i, "")
    .replace(/\.git$/i, "");
  const [owner, repo] = stripped.split("/", 2);
  if (!owner || !repo) return null;

  const cacheKey = `swift:${owner}/${repo}`;
  if (REGISTRY_CACHE.has(cacheKey)) return REGISTRY_CACHE.get(cacheKey) || null;

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
    const res = await fetch(`https://api.github.com/repos/${owner}/${repo}/tags`, {
      signal: controller.signal,
      headers: {
        Accept: "application/vnd.github+json",
        "User-Agent": "poly-cli/0.6.2 (developer@ritualdev.in)",
      },
    });
    clearTimeout(timer);
    if (!res.ok) {
      REGISTRY_CACHE.set(cacheKey, null);
      return null;
    }
    const tags = (await res.json()) as Array<{ name?: string }>;
    const tag = tags.find((t) => t.name && /^v?\d+\.\d+/.test(t.name))?.name ?? tags[0]?.name;
    const latest = tag ? tag.replace(/^v/, "") : null;
    REGISTRY_CACHE.set(cacheKey, latest);
    return latest;
  } catch {
    REGISTRY_CACHE.set(cacheKey, null);
    return null;
  }
}

async function fetchHackageLatest(name: string): Promise<string | null> {
  const cacheKey = `hackage:${name}`;
  if (REGISTRY_CACHE.has(cacheKey)) return REGISTRY_CACHE.get(cacheKey) || null;

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
    const res = await fetch(
      `https://hackage.haskell.org/package/${encodeURIComponent(name)}/preferred.json`,
      {
        signal: controller.signal,
        headers: { Accept: "application/json" },
      },
    );
    clearTimeout(timer);
    if (!res.ok) {
      REGISTRY_CACHE.set(cacheKey, null);
      return null;
    }
    const data = (await res.json()) as { "normal-version"?: string[] };
    const versions = data["normal-version"] ?? [];
    const latest = versions[0] ?? null;
    REGISTRY_CACHE.set(cacheKey, latest);
    return latest;
  } catch {
    REGISTRY_CACHE.set(cacheKey, null);
    return null;
  }
}

async function fetchCranLatest(name: string): Promise<string | null> {
  const cacheKey = `cran:${name}`;
  if (REGISTRY_CACHE.has(cacheKey)) return REGISTRY_CACHE.get(cacheKey) || null;

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
    const res = await fetch(`https://crandb.r-pkg.org/${encodeURIComponent(name)}`, {
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (!res.ok) {
      REGISTRY_CACHE.set(cacheKey, null);
      return null;
    }
    const data = (await res.json()) as { Version?: string };
    const latest = data.Version || null;
    REGISTRY_CACHE.set(cacheKey, latest);
    return latest;
  } catch {
    REGISTRY_CACHE.set(cacheKey, null);
    return null;
  }
}

async function fetchCpanLatest(name: string): Promise<string | null> {
  const dist = name.replace(/::/g, "-");
  const cacheKey = `cpan:${dist}`;
  if (REGISTRY_CACHE.has(cacheKey)) return REGISTRY_CACHE.get(cacheKey) || null;

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
    const res = await fetch(`https://fastapi.metacpan.org/v1/release/${encodeURIComponent(dist)}`, {
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (!res.ok) {
      REGISTRY_CACHE.set(cacheKey, null);
      return null;
    }
    const data = (await res.json()) as { version?: string };
    const latest = data.version ? String(data.version).replace(/^v/, "") : null;
    REGISTRY_CACHE.set(cacheKey, latest);
    return latest;
  } catch {
    REGISTRY_CACHE.set(cacheKey, null);
    return null;
  }
}

async function fetchLuaRocksLatest(name: string): Promise<string | null> {
  const cacheKey = `luarocks:${name}`;
  if (REGISTRY_CACHE.has(cacheKey)) return REGISTRY_CACHE.get(cacheKey) || null;

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
    const res = await fetch(
      `https://luarocks.org/modules/luarocks/${encodeURIComponent(name)}.json`,
      { signal: controller.signal },
    );
    clearTimeout(timer);
    if (!res.ok) {
      REGISTRY_CACHE.set(cacheKey, null);
      return null;
    }
    const data = (await res.json()) as { version?: string; versions?: Array<{ version?: string }> };
    const latest = data.version ?? data.versions?.[0]?.version ?? null;
    REGISTRY_CACHE.set(cacheKey, latest);
    return latest;
  } catch {
    REGISTRY_CACHE.set(cacheKey, null);
    return null;
  }
}

async function fetchVsCodeLatest(name: string): Promise<string | null> {
  const normalized = name.replace(/^@/, "").replace("/", ".");
  const cacheKey = `vscode:${normalized}`;
  if (REGISTRY_CACHE.has(cacheKey)) return REGISTRY_CACHE.get(cacheKey) || null;

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
    const res = await fetch(
      "https://marketplace.visualstudio.com/_apis/public/gallery/extensionquery",
      {
        method: "POST",
        signal: controller.signal,
        headers: {
          Accept: "application/json;api-version=7.1-preview.1",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          filters: [{ criteria: [{ filterType: 7, value: normalized }] }],
          flags: 0x200,
        }),
      },
    );
    clearTimeout(timer);
    if (!res.ok) {
      REGISTRY_CACHE.set(cacheKey, null);
      return null;
    }
    const data = (await res.json()) as {
      results?: Array<{ extensions?: Array<{ versions?: Array<{ version?: string }> }> }>;
    };
    const latest = data.results?.[0]?.extensions?.[0]?.versions?.[0]?.version ?? null;
    REGISTRY_CACHE.set(cacheKey, latest);
    return latest;
  } catch {
    REGISTRY_CACHE.set(cacheKey, null);
    return null;
  }
}

async function fetchOpenVsxLatest(name: string): Promise<string | null> {
  const normalized = name.replace(/^@/, "").replace("/", ".");
  const cacheKey = `openvsx:${normalized}`;
  if (REGISTRY_CACHE.has(cacheKey)) return REGISTRY_CACHE.get(cacheKey) || null;

  const [publisher, ext] = normalized.split(".", 2);
  if (!publisher || !ext) return null;

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
    const res = await fetch(
      `https://open-vsx.org/api/${encodeURIComponent(publisher)}/${encodeURIComponent(ext)}`,
      { signal: controller.signal, headers: { Accept: "application/json" } },
    );
    clearTimeout(timer);
    if (!res.ok) {
      REGISTRY_CACHE.set(cacheKey, null);
      return null;
    }
    const data = (await res.json()) as { version?: string };
    const latest = data.version || null;
    REGISTRY_CACHE.set(cacheKey, latest);
    return latest;
  } catch {
    REGISTRY_CACHE.set(cacheKey, null);
    return null;
  }
}

async function fetchMcpLatest(name: string): Promise<string | null> {
  const cacheKey = `mcp:${name}`;
  if (REGISTRY_CACHE.has(cacheKey)) return REGISTRY_CACHE.get(cacheKey) || null;

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
    const res = await fetch(
      `https://registry.modelcontextprotocol.io/v0.1/servers?search=${encodeURIComponent(name)}&limit=10`,
      { signal: controller.signal, headers: { Accept: "application/json" } },
    );
    clearTimeout(timer);
    if (res.ok) {
      const data = (await res.json()) as {
        servers?: Array<{
          name?: string;
          version?: string;
          server?: { name?: string; version?: string };
        }>;
      };
      const entries = data.servers ?? [];
      const exact = entries.find((e) => (e.server?.name ?? e.name) === name) ?? entries[0];
      const latest = exact?.server?.version ?? exact?.version ?? null;
      if (latest) {
        REGISTRY_CACHE.set(cacheKey, latest);
        return latest;
      }
    }
    const npmFallback = await fetchNpmLatest(name);
    REGISTRY_CACHE.set(cacheKey, npmFallback);
    return npmFallback;
  } catch {
    REGISTRY_CACHE.set(cacheKey, null);
    return null;
  }
}

async function fetchBioconductorLatest(name: string): Promise<string | null> {
  const cacheKey = `bioconductor:${name}`;
  if (REGISTRY_CACHE.has(cacheKey)) return REGISTRY_CACHE.get(cacheKey) || null;

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
    const res = await fetch(
      `https://bioconductor.org/packages/json/release/bioc/${encodeURIComponent(name)}.json`,
      { signal: controller.signal, headers: { Accept: "application/json" } },
    );
    clearTimeout(timer);
    if (res.ok) {
      const data = (await res.json()) as { Version?: string };
      if (data.Version) {
        REGISTRY_CACHE.set(cacheKey, data.Version);
        return data.Version;
      }
    }
    const cranFallback = await fetchCranLatest(name);
    REGISTRY_CACHE.set(cacheKey, cranFallback);
    return cranFallback;
  } catch {
    REGISTRY_CACHE.set(cacheKey, null);
    return null;
  }
}

async function fetchStackageLatest(name: string): Promise<string | null> {
  const cacheKey = `stackage:${name}`;
  if (REGISTRY_CACHE.has(cacheKey)) return REGISTRY_CACHE.get(cacheKey) || null;

  if (/^(?:lts-|nightly-)/i.test(name)) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
      const res = await fetch("https://www.stackage.org/download/snapshots.json", {
        signal: controller.signal,
        headers: { Accept: "application/json" },
      });
      clearTimeout(timer);
      if (!res.ok) {
        REGISTRY_CACHE.set(cacheKey, null);
        return null;
      }
      const data = (await res.json()) as { lts?: string; nightly?: string };
      const latest = name.toLowerCase().startsWith("nightly-") ? data.nightly : data.lts;
      REGISTRY_CACHE.set(cacheKey, latest || null);
      return latest || null;
    } catch {
      REGISTRY_CACHE.set(cacheKey, null);
      return null;
    }
  }

  return fetchHackageLatest(name);
}

async function fetchExpoLatest(name: string): Promise<string | null> {
  return fetchNpmLatest(name === "expo-sdk" ? "expo" : name);
}

async function fetchNimbleLatest(name: string): Promise<string | null> {
  const cacheKey = `nimble:${name}`;
  if (REGISTRY_CACHE.has(cacheKey)) return REGISTRY_CACHE.get(cacheKey) || null;

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
    const res = await fetch(
      `https://nimble.directory/api/v1/packages/${encodeURIComponent(name)}.json`,
      {
        signal: controller.signal,
        headers: { Accept: "application/json" },
      },
    );
    clearTimeout(timer);
    if (!res.ok) {
      REGISTRY_CACHE.set(cacheKey, null);
      return null;
    }
    const data = (await res.json()) as { version?: string; versions?: string[] };
    const latest = data.version ?? data.versions?.[0] ?? null;
    REGISTRY_CACHE.set(cacheKey, latest);
    return latest;
  } catch {
    REGISTRY_CACHE.set(cacheKey, null);
    return null;
  }
}

async function fetchOpamLatest(name: string): Promise<string | null> {
  const cacheKey = `opam:${name}`;
  if (REGISTRY_CACHE.has(cacheKey)) return REGISTRY_CACHE.get(cacheKey) || null;

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
    const res = await fetch(`https://opam.ocaml.org/packages/${encodeURIComponent(name)}/`, {
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (!res.ok) {
      REGISTRY_CACHE.set(cacheKey, null);
      return null;
    }
    const html = await res.text();
    const prefix = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const versions = Array.from(
      html.matchAll(new RegExp(`${prefix}\\.([0-9][A-Za-z0-9._-]*)`, "g")),
    )
      .map((m) => m[1])
      .filter((v): v is string => Boolean(v));
    const latest = versions[versions.length - 1] ?? null;
    REGISTRY_CACHE.set(cacheKey, latest);
    return latest;
  } catch {
    REGISTRY_CACHE.set(cacheKey, null);
    return null;
  }
}

async function fetchDubLatest(name: string): Promise<string | null> {
  const cacheKey = `dub:${name}`;
  if (REGISTRY_CACHE.has(cacheKey)) return REGISTRY_CACHE.get(cacheKey) || null;

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
    const res = await fetch(
      `https://code.dlang.org/api/packages/${encodeURIComponent(name)}/latest`,
      {
        signal: controller.signal,
        headers: { Accept: "application/json" },
      },
    );
    clearTimeout(timer);
    if (!res.ok) {
      REGISTRY_CACHE.set(cacheKey, null);
      return null;
    }
    const text = (await res.text()).replace(/^"+|"+$/g, "").trim();
    const latest = text || null;
    REGISTRY_CACHE.set(cacheKey, latest);
    return latest;
  } catch {
    REGISTRY_CACHE.set(cacheKey, null);
    return null;
  }
}

async function fetchShardsLatest(name: string): Promise<string | null> {
  const cacheKey = `shards:${name}`;
  if (REGISTRY_CACHE.has(cacheKey)) return REGISTRY_CACHE.get(cacheKey) || null;

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
    const res = await fetch(`https://shardbox.org/api/shards/${encodeURIComponent(name)}`, {
      signal: controller.signal,
      headers: { Accept: "application/json" },
    });
    clearTimeout(timer);
    if (!res.ok) {
      REGISTRY_CACHE.set(cacheKey, null);
      return null;
    }
    const data = (await res.json()) as { latest_release?: { version?: string }; version?: string };
    const latest = data.latest_release?.version ?? data.version ?? null;
    REGISTRY_CACHE.set(cacheKey, latest);
    return latest;
  } catch {
    REGISTRY_CACHE.set(cacheKey, null);
    return null;
  }
}

async function fetchHaxelibLatest(name: string): Promise<string | null> {
  const cacheKey = `haxelib:${name}`;
  if (REGISTRY_CACHE.has(cacheKey)) return REGISTRY_CACHE.get(cacheKey) || null;

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
    const res = await fetch(`https://lib.haxe.org/p/${encodeURIComponent(name)}/`, {
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (!res.ok) {
      REGISTRY_CACHE.set(cacheKey, null);
      return null;
    }
    const html = await res.text();
    const match =
      html.match(/class="version"[^>]*>([0-9]+\.[0-9]+(?:\.[0-9]+)?)</i) ??
      html.match(new RegExp(`/p/${name}/([0-9]+\\.[0-9]+(?:\\.[0-9]+)?)`, "i"));
    const latest = match?.[1] ?? null;
    REGISTRY_CACHE.set(cacheKey, latest);
    return latest;
  } catch {
    REGISTRY_CACHE.set(cacheKey, null);
    return null;
  }
}

async function fetchFpmLatest(name: string): Promise<string | null> {
  const cacheKey = `fpm:${name}`;
  if (REGISTRY_CACHE.has(cacheKey)) return REGISTRY_CACHE.get(cacheKey) || null;

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
    const res = await fetch(
      `https://fpm.fortran-lang.org/packages/${encodeURIComponent(name)}.json`,
      {
        signal: controller.signal,
        headers: { Accept: "application/json" },
      },
    );
    clearTimeout(timer);
    if (!res.ok) {
      REGISTRY_CACHE.set(cacheKey, null);
      return null;
    }
    const data = (await res.json()) as { version?: string; latest?: string };
    const latest = data.version ?? data.latest ?? null;
    REGISTRY_CACHE.set(cacheKey, latest);
    return latest;
  } catch {
    REGISTRY_CACHE.set(cacheKey, null);
    return null;
  }
}

async function fetchZigLatest(name: string): Promise<string | null> {
  const cacheKey = `zig:${name}`;
  if (REGISTRY_CACHE.has(cacheKey)) return REGISTRY_CACHE.get(cacheKey) || null;

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
    const res = await fetch(`https://zigistry.dev/api/packages/${encodeURIComponent(name)}`, {
      signal: controller.signal,
      headers: { Accept: "application/json" },
    });
    clearTimeout(timer);
    if (!res.ok) {
      REGISTRY_CACHE.set(cacheKey, null);
      return null;
    }
    const data = (await res.json()) as { version?: string; latest_version?: string };
    const latest = data.latest_version ?? data.version ?? null;
    REGISTRY_CACHE.set(cacheKey, latest);
    return latest;
  } catch {
    REGISTRY_CACHE.set(cacheKey, null);
    return null;
  }
}

async function fetchClojarsLatest(name: string): Promise<string | null> {
  const coord = name.includes("/") ? name : `${name}/${name}`;
  const cacheKey = `clojars:${coord}`;
  if (REGISTRY_CACHE.has(cacheKey)) return REGISTRY_CACHE.get(cacheKey) || null;

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
    const [groupId, artifactId] = coord.split("/", 2);
    const res = await fetch(
      `https://clojars.org/api/artifacts/${encodeURIComponent(groupId)}/${encodeURIComponent(artifactId)}`,
      { signal: controller.signal, headers: { Accept: "application/json" } },
    );
    clearTimeout(timer);
    if (res.ok) {
      const data = (await res.json()) as { latest_release?: string; latest_version?: string };
      const latest = data.latest_release ?? data.latest_version ?? null;
      if (latest) {
        REGISTRY_CACHE.set(cacheKey, latest);
        return latest;
      }
    }
    const mavenFallback = await fetchMavenLatest(`${groupId}:${artifactId}`);
    REGISTRY_CACHE.set(cacheKey, mavenFallback);
    return mavenFallback;
  } catch {
    REGISTRY_CACHE.set(cacheKey, null);
    return null;
  }
}

async function fetchElmLatest(name: string): Promise<string | null> {
  const cacheKey = `elm:${name}`;
  if (REGISTRY_CACHE.has(cacheKey)) return REGISTRY_CACHE.get(cacheKey) || null;

  const [owner, pkg] = name.split("/", 2);
  if (!owner || !pkg) return null;

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
    const res = await fetch(
      `https://package.elm-lang.org/packages/${encodeURIComponent(owner)}/${encodeURIComponent(pkg)}/releases.json`,
      { signal: controller.signal, headers: { Accept: "application/json" } },
    );
    clearTimeout(timer);
    if (!res.ok) {
      REGISTRY_CACHE.set(cacheKey, null);
      return null;
    }
    const data = (await res.json()) as Record<string, unknown>;
    const versions = Object.keys(data);
    const latest =
      versions.sort((a, b) => a.localeCompare(b, undefined, { numeric: true })).pop() ?? null;
    REGISTRY_CACHE.set(cacheKey, latest);
    return latest;
  } catch {
    REGISTRY_CACHE.set(cacheKey, null);
    return null;
  }
}

async function fetchPursuitLatest(name: string): Promise<string | null> {
  const pkgName = name.startsWith("purescript-") ? name : `purescript-${name}`;
  const cacheKey = `pursuit:${pkgName}`;
  if (REGISTRY_CACHE.has(cacheKey)) return REGISTRY_CACHE.get(cacheKey) || null;

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
    const res = await fetch(
      `https://pursuit.purescript.org/packages/${encodeURIComponent(pkgName)}/available-versions`,
      { signal: controller.signal, headers: { Accept: "application/json" } },
    );
    clearTimeout(timer);
    if (!res.ok) {
      REGISTRY_CACHE.set(cacheKey, null);
      return null;
    }
    const data = (await res.json()) as unknown;
    let versions: string[] = [];
    if (Array.isArray(data)) {
      versions = data.map((item) =>
        Array.isArray(item) ? String(item[0] ?? "") : String(item ?? ""),
      );
    }
    const clean = versions.filter(Boolean).map((v) => v.replace(/^v/, ""));
    const latest =
      clean.sort((a, b) => a.localeCompare(b, undefined, { numeric: true })).pop() ?? null;
    REGISTRY_CACHE.set(cacheKey, latest);
    return latest;
  } catch {
    REGISTRY_CACHE.set(cacheKey, null);
    return null;
  }
}

async function fetchDockerLatest(name: string): Promise<string | null> {
  const cacheKey = `docker:${name}`;
  if (REGISTRY_CACHE.has(cacheKey)) return REGISTRY_CACHE.get(cacheKey) || null;

  const isCustomReg = name.includes(".") && name.includes("/");
  const cleanRepo = isCustomReg
    ? name.slice(name.indexOf("/") + 1)
    : name.includes("/")
      ? name
      : `library/${name}`;
  const registry = isCustomReg ? name.slice(0, name.indexOf("/")) : "registry-1.docker.io";

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
    const url =
      registry === "registry-1.docker.io"
        ? `https://hub.docker.com/v2/repositories/${cleanRepo}/tags?page_size=25`
        : `https://${registry}/v2/${cleanRepo}/tags/list`;
    const res = await fetch(url, {
      signal: controller.signal,
      headers: { Accept: "application/json" },
    });
    clearTimeout(timer);
    if (!res.ok) {
      REGISTRY_CACHE.set(cacheKey, null);
      return null;
    }
    const data = (await res.json()) as {
      results?: Array<{ name?: string }>;
      tags?: string[];
    };
    const rawTags = data.results ? data.results.map((r) => r.name ?? "") : (data.tags ?? []);
    const semverTags = rawTags
      .filter((t) => /^v?\d+\.\d+(?:\.\d+)?$/.test(t))
      .map((t) => t.replace(/^v/, ""));
    const latest =
      semverTags.sort((a, b) => a.localeCompare(b, undefined, { numeric: true })).pop() ?? null;
    REGISTRY_CACHE.set(cacheKey, latest);
    return latest;
  } catch {
    REGISTRY_CACHE.set(cacheKey, null);
    return null;
  }
}

async function fetchTerraformLatest(name: string): Promise<string | null> {
  const cleanSource = name.replace(/^(?:registry\.terraform\.io|registry\.opentofu\.org)\//, "");
  const cacheKey = `terraform:${cleanSource}`;
  if (REGISTRY_CACHE.has(cacheKey)) return REGISTRY_CACHE.get(cacheKey) || null;

  const parts = cleanSource.split("/").filter(Boolean);
  const pathUrl =
    parts.length >= 3
      ? `https://registry.opentofu.org/v1/modules/${parts[0]}/${parts[1]}/${parts[2]}/versions`
      : `https://registry.opentofu.org/v1/providers/${parts.length === 2 ? cleanSource : `hashicorp/${cleanSource}`}/versions`;

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
    const res = await fetch(pathUrl, {
      signal: controller.signal,
      headers: { Accept: "application/json" },
    });
    clearTimeout(timer);
    if (!res.ok) {
      REGISTRY_CACHE.set(cacheKey, null);
      return null;
    }
    const data = (await res.json()) as {
      versions?: Array<{ version?: string }>;
      modules?: Array<{ versions?: Array<{ version?: string }> }>;
    };
    const list = (data.versions ?? data.modules?.[0]?.versions ?? [])
      .map((v) => v.version)
      .filter((v): v is string => Boolean(v) && !String(v).includes("-"));
    const latest =
      list.sort((a, b) => a.localeCompare(b, undefined, { numeric: true })).pop() ?? null;
    REGISTRY_CACHE.set(cacheKey, latest);
    return latest;
  } catch {
    REGISTRY_CACHE.set(cacheKey, null);
    return null;
  }
}

async function fetchHelmLatest(name: string): Promise<string | null> {
  const cacheKey = `helm:${name}`;
  if (REGISTRY_CACHE.has(cacheKey)) return REGISTRY_CACHE.get(cacheKey) || null;

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
    const url = name.includes("/")
      ? `https://artifacthub.io/api/v1/packages/helm/${name}`
      : `https://artifacthub.io/api/v1/packages/search?kind=0&ts_query_web=${encodeURIComponent(name)}&limit=5`;
    const res = await fetch(url, {
      signal: controller.signal,
      headers: { Accept: "application/json" },
    });
    clearTimeout(timer);
    if (!res.ok) {
      REGISTRY_CACHE.set(cacheKey, null);
      return null;
    }
    const data = (await res.json()) as {
      version?: string;
      packages?: Array<{ name?: string; version?: string }>;
    };
    const exact = data.packages?.find((p) => p.name === name) ?? data.packages?.[0];
    const latest = data.version ?? exact?.version ?? null;
    REGISTRY_CACHE.set(cacheKey, latest);
    return latest;
  } catch {
    REGISTRY_CACHE.set(cacheKey, null);
    return null;
  }
}

async function fetchAnsibleLatest(name: string): Promise<string | null> {
  const cacheKey = `ansible:${name}`;
  if (REGISTRY_CACHE.has(cacheKey)) return REGISTRY_CACHE.get(cacheKey) || null;

  const [ns, col] = name.split(".", 2);
  if (!ns || !col) return null;

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
    const res = await fetch(
      `https://galaxy.ansible.com/api/v3/plugin/ansible/content/published/collections/index/${encodeURIComponent(ns)}/${encodeURIComponent(col)}/`,
      { signal: controller.signal, headers: { Accept: "application/json" } },
    );
    clearTimeout(timer);
    if (!res.ok) {
      REGISTRY_CACHE.set(cacheKey, null);
      return null;
    }
    const data = (await res.json()) as { highest_version?: { version?: string } };
    const latest = data.highest_version?.version ?? null;
    REGISTRY_CACHE.set(cacheKey, latest);
    return latest;
  } catch {
    REGISTRY_CACHE.set(cacheKey, null);
    return null;
  }
}

async function fetchOpenUpmLatest(name: string): Promise<string | null> {
  const cacheKey = `openupm:${name}`;
  if (REGISTRY_CACHE.has(cacheKey)) return REGISTRY_CACHE.get(cacheKey) || null;

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
    const res = await fetch(`https://package.openupm.com/${encodeURIComponent(name)}`, {
      signal: controller.signal,
      headers: { Accept: "application/json" },
    });
    clearTimeout(timer);
    if (!res.ok) {
      REGISTRY_CACHE.set(cacheKey, null);
      return null;
    }
    const data = (await res.json()) as { "dist-tags"?: { latest?: string } };
    const latest = data["dist-tags"]?.latest ?? null;
    REGISTRY_CACHE.set(cacheKey, latest);
    return latest;
  } catch {
    REGISTRY_CACHE.set(cacheKey, null);
    return null;
  }
}

async function fetchGodotLatest(name: string): Promise<string | null> {
  const cacheKey = `godot:${name}`;
  if (REGISTRY_CACHE.has(cacheKey)) return REGISTRY_CACHE.get(cacheKey) || null;

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
    const res = await fetch(
      `https://godotengine.org/asset-library/api/asset?filter=${encodeURIComponent(name)}`,
      { signal: controller.signal, headers: { Accept: "application/json" } },
    );
    clearTimeout(timer);
    if (!res.ok) {
      REGISTRY_CACHE.set(cacheKey, null);
      return null;
    }
    const data = (await res.json()) as {
      result?: Array<{ title?: string; version_string?: string }>;
    };
    const match =
      data.result?.find((r) => r.title?.toLowerCase().includes(name.toLowerCase())) ??
      data.result?.[0];
    const latest = match?.version_string ?? null;
    REGISTRY_CACHE.set(cacheKey, latest);
    return latest;
  } catch {
    REGISTRY_CACHE.set(cacheKey, null);
    return null;
  }
}

async function fetchBcrLatest(name: string): Promise<string | null> {
  const cacheKey = `bcr:${name}`;
  if (REGISTRY_CACHE.has(cacheKey)) return REGISTRY_CACHE.get(cacheKey) || null;

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
    const res = await fetch(
      `https://bcr.bazel.build/modules/${encodeURIComponent(name)}/metadata.json`,
      { signal: controller.signal, headers: { Accept: "application/json" } },
    );
    clearTimeout(timer);
    if (!res.ok) {
      REGISTRY_CACHE.set(cacheKey, null);
      return null;
    }
    const data = (await res.json()) as {
      versions?: string[];
      yanked_versions?: Record<string, string>;
    };
    const yanked = data.yanked_versions ?? {};
    const valid = (data.versions ?? []).filter((v) => !yanked[v]);
    const latest = valid[valid.length - 1] ?? null;
    REGISTRY_CACHE.set(cacheKey, latest);
    return latest;
  } catch {
    REGISTRY_CACHE.set(cacheKey, null);
    return null;
  }
}

async function fetchNixLatest(name: string): Promise<string | null> {
  const cacheKey = `nix:${name}`;
  if (REGISTRY_CACHE.has(cacheKey)) return REGISTRY_CACHE.get(cacheKey) || null;

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
    const repo = name === "nixpkgs" ? "NixOS/nixpkgs" : name;
    if (repo.includes("/")) {
      const res = await fetch(`https://api.github.com/repos/${repo}/commits/HEAD`, {
        signal: controller.signal,
        headers: { Accept: "application/vnd.github+json", "User-Agent": "poly-cli" },
      });
      clearTimeout(timer);
      if (res.ok) {
        const data = (await res.json()) as { sha?: string };
        const latest = data.sha ? data.sha.slice(0, 12) : null;
        REGISTRY_CACHE.set(cacheKey, latest);
        return latest;
      }
      REGISTRY_CACHE.set(cacheKey, null);
      return null;
    }
    clearTimeout(timer);
    return null;
  } catch {
    REGISTRY_CACHE.set(cacheKey, null);
    return null;
  }
}

async function fetchGuixLatest(name: string): Promise<string | null> {
  const cacheKey = `guix:${name}`;
  if (REGISTRY_CACHE.has(cacheKey)) return REGISTRY_CACHE.get(cacheKey) || null;

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
    const res = await fetch(
      `https://packages.guix.gnu.org/packages/${encodeURIComponent(name)}.json`,
      { signal: controller.signal, headers: { Accept: "application/json" } },
    );
    clearTimeout(timer);
    if (!res.ok) {
      REGISTRY_CACHE.set(cacheKey, null);
      return null;
    }
    const data = (await res.json()) as { version?: string };
    const latest = data.version ?? null;
    REGISTRY_CACHE.set(cacheKey, latest);
    return latest;
  } catch {
    REGISTRY_CACHE.set(cacheKey, null);
    return null;
  }
}

async function fetchHomebrewLatest(name: string): Promise<string | null> {
  const cleanName = name.includes("/") ? (name.split("/").pop() ?? name) : name;
  const cacheKey = `homebrew:${cleanName}`;
  if (REGISTRY_CACHE.has(cacheKey)) return REGISTRY_CACHE.get(cacheKey) || null;

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
    const res = await fetch(
      `https://formulae.brew.sh/api/formula/${encodeURIComponent(cleanName)}.json`,
      { signal: controller.signal, headers: { Accept: "application/json" } },
    );
    if (res.ok) {
      clearTimeout(timer);
      const data = (await res.json()) as { versions?: { stable?: string } };
      const latest = data.versions?.stable ?? null;
      REGISTRY_CACHE.set(cacheKey, latest);
      return latest;
    }
    const caskRes = await fetch(
      `https://formulae.brew.sh/api/cask/${encodeURIComponent(cleanName)}.json`,
      { signal: controller.signal, headers: { Accept: "application/json" } },
    );
    clearTimeout(timer);
    if (!caskRes.ok) {
      REGISTRY_CACHE.set(cacheKey, null);
      return null;
    }
    const caskData = (await caskRes.json()) as { version?: string };
    const latest = caskData.version ?? null;
    REGISTRY_CACHE.set(cacheKey, latest);
    return latest;
  } catch {
    REGISTRY_CACHE.set(cacheKey, null);
    return null;
  }
}

async function fetchMacPortsLatest(name: string): Promise<string | null> {
  const cacheKey = `macports:${name}`;
  if (REGISTRY_CACHE.has(cacheKey)) return REGISTRY_CACHE.get(cacheKey) || null;

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
    const res = await fetch(
      `https://ports.macports.org/api/v1/ports/${encodeURIComponent(name)}/`,
      {
        signal: controller.signal,
        headers: { Accept: "application/json" },
      },
    );
    clearTimeout(timer);
    if (!res.ok) {
      REGISTRY_CACHE.set(cacheKey, null);
      return null;
    }
    const data = (await res.json()) as { version?: string };
    const latest = data.version ?? null;
    REGISTRY_CACHE.set(cacheKey, latest);
    return latest;
  } catch {
    REGISTRY_CACHE.set(cacheKey, null);
    return null;
  }
}

async function fetchScoopLatest(name: string): Promise<string | null> {
  const cacheKey = `scoop:${name}`;
  if (REGISTRY_CACHE.has(cacheKey)) return REGISTRY_CACHE.get(cacheKey) || null;

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
    const res = await fetch(
      `https://raw.githubusercontent.com/ScoopInstaller/Main/master/bucket/${encodeURIComponent(name)}.json`,
      { signal: controller.signal, headers: { Accept: "application/json" } },
    );
    clearTimeout(timer);
    if (!res.ok) {
      REGISTRY_CACHE.set(cacheKey, null);
      return null;
    }
    const data = (await res.json()) as { version?: string };
    const latest = data.version ?? null;
    REGISTRY_CACHE.set(cacheKey, latest);
    return latest;
  } catch {
    REGISTRY_CACHE.set(cacheKey, null);
    return null;
  }
}

async function fetchWingetLatest(id: string): Promise<string | null> {
  const cacheKey = `winget:${id}`;
  if (REGISTRY_CACHE.has(cacheKey)) return REGISTRY_CACHE.get(cacheKey) || null;

  const firstDot = id.indexOf(".");
  if (firstDot === -1) return null;
  const letter = id[0].toLowerCase();
  const publisher = id.slice(0, firstDot);
  const pkgPath = id.slice(firstDot + 1).replace(/\./g, "/");

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
    const res = await fetch(
      `https://api.github.com/repos/microsoft/winget-pkgs/contents/manifests/${letter}/${publisher}/${pkgPath}`,
      {
        signal: controller.signal,
        headers: { Accept: "application/vnd.github+json", "User-Agent": "poly-cli" },
      },
    );
    clearTimeout(timer);
    if (!res.ok) {
      REGISTRY_CACHE.set(cacheKey, null);
      return null;
    }
    const entries = (await res.json()) as Array<{ name?: string; type?: string }>;
    const dirs = entries.filter((e) => e.type === "dir" && e.name).map((e) => e.name as string);
    const latest =
      dirs.sort((a, b) => a.localeCompare(b, undefined, { numeric: true })).pop() ?? null;
    REGISTRY_CACHE.set(cacheKey, latest);
    return latest;
  } catch {
    REGISTRY_CACHE.set(cacheKey, null);
    return null;
  }
}

async function fetchChocolateyLatest(name: string): Promise<string | null> {
  const cacheKey = `chocolatey:${name}`;
  if (REGISTRY_CACHE.has(cacheKey)) return REGISTRY_CACHE.get(cacheKey) || null;

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
    const res = await fetch(
      `https://community.chocolatey.org/api/v2/FindPackagesById()?id='${encodeURIComponent(name)}'`,
      { signal: controller.signal },
    );
    clearTimeout(timer);
    if (!res.ok) {
      REGISTRY_CACHE.set(cacheKey, null);
      return null;
    }
    const text = await res.text();
    const versions = Array.from(text.matchAll(/<d:Version>([^<]+)<\/d:Version>/g))
      .map((m) => m[1]?.trim())
      .filter((v): v is string => Boolean(v));
    const latest =
      versions.sort((a, b) => a.localeCompare(b, undefined, { numeric: true })).pop() ?? null;
    REGISTRY_CACHE.set(cacheKey, latest);
    return latest;
  } catch {
    REGISTRY_CACHE.set(cacheKey, null);
    return null;
  }
}

async function fetchAptLatest(name: string): Promise<string | null> {
  const cacheKey = `apt:${name}`;
  if (REGISTRY_CACHE.has(cacheKey)) return REGISTRY_CACHE.get(cacheKey) || null;

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
    const res = await fetch(`https://sources.debian.org/api/src/${encodeURIComponent(name)}/`, {
      signal: controller.signal,
      headers: { Accept: "application/json" },
    });
    clearTimeout(timer);
    if (!res.ok) {
      REGISTRY_CACHE.set(cacheKey, null);
      return null;
    }
    const data = (await res.json()) as { versions?: Array<{ version?: string }> };
    const latest = data.versions?.[0]?.version ?? null;
    REGISTRY_CACHE.set(cacheKey, latest);
    return latest;
  } catch {
    REGISTRY_CACHE.set(cacheKey, null);
    return null;
  }
}

async function fetchDnfLatest(name: string): Promise<string | null> {
  const cacheKey = `dnf:${name}`;
  if (REGISTRY_CACHE.has(cacheKey)) return REGISTRY_CACHE.get(cacheKey) || null;

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
    const res = await fetch(
      `https://mdapi.fedoraproject.org/rawhide/pkg/${encodeURIComponent(name)}`,
      { signal: controller.signal, headers: { Accept: "application/json" } },
    );
    clearTimeout(timer);
    if (!res.ok) {
      REGISTRY_CACHE.set(cacheKey, null);
      return null;
    }
    const data = (await res.json()) as { version?: string };
    const latest = data.version ?? null;
    REGISTRY_CACHE.set(cacheKey, latest);
    return latest;
  } catch {
    REGISTRY_CACHE.set(cacheKey, null);
    return null;
  }
}

async function fetchPacmanLatest(name: string): Promise<string | null> {
  const cacheKey = `pacman:${name}`;
  if (REGISTRY_CACHE.has(cacheKey)) return REGISTRY_CACHE.get(cacheKey) || null;

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
    const res = await fetch(
      `https://aur.archlinux.org/rpc/v5/info?arg[]=${encodeURIComponent(name)}`,
      { signal: controller.signal, headers: { Accept: "application/json" } },
    );
    if (res.ok) {
      const data = (await res.json()) as { results?: Array<{ Version?: string }> };
      const ver = data.results?.[0]?.Version;
      if (ver) {
        clearTimeout(timer);
        REGISTRY_CACHE.set(cacheKey, ver);
        return ver;
      }
    }
    const archRes = await fetch(
      `https://archlinux.org/packages/search/json/?name=${encodeURIComponent(name)}`,
      { signal: controller.signal, headers: { Accept: "application/json" } },
    );
    clearTimeout(timer);
    if (!archRes.ok) {
      REGISTRY_CACHE.set(cacheKey, null);
      return null;
    }
    const archData = (await archRes.json()) as { results?: Array<{ pkgver?: string }> };
    const latest = archData.results?.[0]?.pkgver ?? null;
    REGISTRY_CACHE.set(cacheKey, latest);
    return latest;
  } catch {
    REGISTRY_CACHE.set(cacheKey, null);
    return null;
  }
}

async function fetchApkLatest(name: string): Promise<string | null> {
  const cacheKey = `apk:${name}`;
  if (REGISTRY_CACHE.has(cacheKey)) return REGISTRY_CACHE.get(cacheKey) || null;

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
    const res = await fetch(`https://repology.org/api/v1/project/${encodeURIComponent(name)}`, {
      signal: controller.signal,
      headers: { Accept: "application/json", "User-Agent": "poly-cli" },
    });
    clearTimeout(timer);
    if (!res.ok) {
      REGISTRY_CACHE.set(cacheKey, null);
      return null;
    }
    const data = (await res.json()) as Array<{ repo?: string; version?: string }>;
    const alpine = data.find((item) => item.repo?.startsWith("alpine_"));
    const latest = alpine?.version ?? null;
    REGISTRY_CACHE.set(cacheKey, latest);
    return latest;
  } catch {
    REGISTRY_CACHE.set(cacheKey, null);
    return null;
  }
}

/**
 * Dispatches to registry fetcher based on ecosystem.
 */
export async function fetchLatestVersion(
  name: string,
  ecosystem: Ecosystem,
): Promise<string | null> {
  switch (ecosystem) {
    case "npm":
      return fetchNpmLatest(name);
    case "pypi":
      return fetchPypiLatest(name);
    case "cargo":
      return fetchCratesLatest(name);
    case "go":
      return fetchGoLatest(name);
    case "nuget":
      return fetchNugetLatest(name);
    case "composer":
      return fetchComposerLatest(name);
    case "gem":
      return fetchGemLatest(name);
    case "pub":
      return fetchPubLatest(name);
    case "maven":
    case "gradle":
    case "sbt":
      return fetchMavenLatest(name);
    case "hex":
    case "rebar3":
      return fetchHexLatest(name);
    case "cocoapods":
      return fetchCocoaPodsLatest(name);
    case "swift":
    case "carthage":
      return fetchSwiftLatest(name);
    case "hackage":
      return fetchHackageLatest(name);
    case "cran":
      return fetchCranLatest(name);
    case "cpan":
      return fetchCpanLatest(name);
    case "luarocks":
      return fetchLuaRocksLatest(name);
    case "vscode":
      return fetchVsCodeLatest(name);
    case "openvsx":
      return fetchOpenVsxLatest(name);
    case "mcp":
      return fetchMcpLatest(name);
    case "bioconductor":
      return fetchBioconductorLatest(name);
    case "stackage":
      return fetchStackageLatest(name);
    case "expo":
      return fetchExpoLatest(name);
    case "nimble":
      return fetchNimbleLatest(name);
    case "opam":
      return fetchOpamLatest(name);
    case "dub":
      return fetchDubLatest(name);
    case "shards":
      return fetchShardsLatest(name);
    case "haxelib":
      return fetchHaxelibLatest(name);
    case "fpm":
      return fetchFpmLatest(name);
    case "zig":
      return fetchZigLatest(name);
    case "clojars":
      return fetchClojarsLatest(name);
    case "elm":
      return fetchElmLatest(name);
    case "pursuit":
      return fetchPursuitLatest(name);
    case "docker":
      return fetchDockerLatest(name);
    case "terraform":
      return fetchTerraformLatest(name);
    case "helm":
      return fetchHelmLatest(name);
    case "ansible":
      return fetchAnsibleLatest(name);
    case "openupm":
      return fetchOpenUpmLatest(name);
    case "godot":
      return fetchGodotLatest(name);
    case "bcr":
      return fetchBcrLatest(name);
    case "nix":
      return fetchNixLatest(name);
    case "guix":
      return fetchGuixLatest(name);
    case "homebrew":
      return fetchHomebrewLatest(name);
    case "macports":
      return fetchMacPortsLatest(name);
    case "scoop":
      return fetchScoopLatest(name);
    case "winget":
      return fetchWingetLatest(name);
    case "chocolatey":
      return fetchChocolateyLatest(name);
    case "apt":
      return fetchAptLatest(name);
    case "dnf":
      return fetchDnfLatest(name);
    case "pacman":
      return fetchPacmanLatest(name);
    case "apk":
      return fetchApkLatest(name);
    default:
      return null;
  }
}

/**
 * Extracts raw dependency declarations from a manifest file.
 */
function extractDeclaredDependencies(
  manifestPath: string,
  ecosystem: Ecosystem,
  memberPath: string,
): RawDependencyRef[] {
  if (!fs.existsSync(manifestPath)) return [];
  const content = fs.readFileSync(manifestPath, "utf-8");
  const deps: RawDependencyRef[] = [];

  switch (ecosystem) {
    case "npm": {
      try {
        const json = JSON.parse(content);
        const allDeps = { ...json.dependencies, ...json.devDependencies };
        for (const [name, ver] of Object.entries(allDeps)) {
          if (
            typeof ver === "string" &&
            !ver.startsWith("link:") &&
            !ver.startsWith("file:") &&
            !ver.startsWith("workspace:")
          ) {
            deps.push({ name, version: ver, ecosystem: "npm", memberPath });
          }
        }
      } catch {
        // Ignore parse error
      }
      break;
    }

    case "pypi": {
      const lines = content.split("\n");
      let inDeps = false;
      for (const line of lines) {
        const trimmed = line.trim();
        if (trimmed.startsWith("dependencies = [") || trimmed.startsWith("dev-dependencies = [")) {
          inDeps = true;
          continue;
        }
        if (inDeps && trimmed.startsWith("]")) {
          inDeps = false;
          continue;
        }
        if (inDeps) {
          const match = trimmed.match(/"([a-zA-Z0-9_\-\.]+)(?:[><=~^!]+([^",]+))?"/);
          if (match) {
            deps.push({
              name: match[1],
              version: match[2] || "0.0.0",
              ecosystem: "pypi",
              memberPath,
            });
          }
        } else if (!trimmed.startsWith("#") && trimmed.includes("==")) {
          // requirements.txt format: pkg==1.2.3
          const parts = trimmed.split("==");
          if (parts[0] && parts[1]) {
            deps.push({
              name: parts[0].trim(),
              version: parts[1].trim(),
              ecosystem: "pypi",
              memberPath,
            });
          }
        }
      }
      break;
    }

    case "cargo": {
      const lines = content.split("\n");
      let inDeps = false;
      for (const line of lines) {
        const trimmed = line.trim();
        if (trimmed.startsWith("[dependencies]") || trimmed.startsWith("[dev-dependencies]")) {
          inDeps = true;
          continue;
        }
        if (trimmed.startsWith("[") && inDeps) {
          inDeps = false;
          continue;
        }
        if (inDeps && trimmed.includes("=")) {
          const [key, val] = trimmed.split("=").map((s) => s.trim());
          if (key && val) {
            const verMatch = val.match(/"([^"]+)"/);
            if (verMatch) {
              deps.push({
                name: key,
                version: verMatch[1],
                ecosystem: "cargo",
                memberPath,
              });
            }
          }
        }
      }
      break;
    }

    case "go": {
      const lines = content.split("\n");
      let inRequire = false;
      for (const line of lines) {
        const trimmed = line.trim();
        if (trimmed.startsWith("require (")) {
          inRequire = true;
          continue;
        }
        if (inRequire && trimmed.startsWith(")")) {
          inRequire = false;
          continue;
        }
        if (inRequire || trimmed.startsWith("require ")) {
          const parts = (
            trimmed.startsWith("require ") ? trimmed.replace("require ", "") : trimmed
          ).split(/\s+/);
          if (parts.length >= 2) {
            deps.push({
              name: parts[0],
              version: parts[1].replace(/^v/, ""),
              ecosystem: "go",
              memberPath,
            });
          }
        }
      }
      break;
    }

    case "nuget":
    case "composer":
    case "gem":
    case "pub": {
      for (const item of extractBackendMobileDependencies(manifestPath, content, ecosystem)) {
        if (item.version === "any" || item.version === "latest") continue;
        deps.push({
          name: item.name,
          version: item.version,
          ecosystem: item.ecosystem,
          memberPath,
        });
      }
      break;
    }
    case "maven":
    case "gradle":
    case "sbt":
    case "hex":
    case "rebar3":
    case "swift":
    case "cocoapods":
    case "carthage": {
      for (const item of extractTier2ManifestDependencies(manifestPath, content, ecosystem)) {
        if (item.version === "any" || item.version === "latest") continue;
        deps.push({
          name: item.name,
          version: item.version,
          ecosystem: item.ecosystem,
          memberPath,
        });
      }
      break;
    }
    case "hackage":
    case "cran":
    case "cpan":
    case "luarocks": {
      for (const item of extractLongTailDependencies(manifestPath, content, ecosystem)) {
        if (item.version === "any" || item.version === "latest") continue;
        deps.push({
          name: item.name,
          version: item.version,
          ecosystem: item.ecosystem,
          memberPath,
        });
      }
      break;
    }
    case "vscode":
    case "openvsx":
    case "mcp":
    case "bioconductor":
    case "stackage":
    case "expo": {
      for (const item of extractPhase6Dependencies(manifestPath, content, ecosystem)) {
        if (item.version === "any" || item.version === "latest") continue;
        deps.push({
          name: item.name,
          version: item.version,
          ecosystem: item.ecosystem,
          memberPath,
        });
      }
      break;
    }
    case "nimble":
    case "opam":
    case "dub":
    case "shards":
    case "haxelib":
    case "fpm":
    case "zig":
    case "clojars":
    case "elm":
    case "pursuit": {
      for (const item of extractPhase7Dependencies(manifestPath, content, ecosystem)) {
        if (item.version === "any" || item.version === "latest") continue;
        deps.push({
          name: item.name,
          version: item.version,
          ecosystem: item.ecosystem,
          memberPath,
        });
      }
      break;
    }
    case "docker":
    case "terraform":
    case "helm":
    case "ansible":
    case "openupm":
    case "godot": {
      for (const item of extractPhase8Dependencies(manifestPath, content, ecosystem)) {
        if (item.version === "any" || item.version === "latest") continue;
        deps.push({
          name: item.name,
          version: item.version,
          ecosystem: item.ecosystem,
          memberPath,
        });
      }
      break;
    }
    case "bcr":
    case "nix":
    case "guix": {
      for (const item of extractPhase9Dependencies(manifestPath, content, ecosystem)) {
        if (item.version === "any" || item.version === "latest") continue;
        deps.push({
          name: item.name,
          version: item.version,
          ecosystem: item.ecosystem,
          memberPath,
        });
      }
      break;
    }
    case "homebrew":
    case "macports":
    case "scoop":
    case "winget":
    case "chocolatey":
    case "apt":
    case "dnf":
    case "pacman":
    case "apk": {
      for (const item of extractPhase10Dependencies(manifestPath, content, ecosystem)) {
        if (item.version === "any" || item.version === "latest") continue;
        deps.push({
          name: item.name,
          version: item.version,
          ecosystem: item.ecosystem,
          memberPath,
        });
      }
      break;
    }
  }

  return deps;
}

/**
 * Scans all workspace members concurrently and identifies outdated dependencies across all 4 ecosystems.
 */
export async function scanOutdatedDependencies(
  workspaceDir: string,
  options?: { filter?: string },
): Promise<OutdatedScanReport> {
  const startTime = Date.now();
  const members = resolveWorkspaceMembers(workspaceDir);
  const filter = options?.filter;
  const filtered = filter ? members.filter((m) => m.relativeDir.includes(filter)) : members;

  const rawDeps: RawDependencyRef[] = [];
  for (const member of filtered) {
    const manifestPath = path.join(member.absoluteDir, member.context.manifestFile);
    const memberDeps = extractDeclaredDependencies(
      manifestPath,
      member.context.ecosystem,
      member.relativeDir,
    );
    rawDeps.push(...memberDeps);
  }

  // Deduplicate registry lookups across members
  const uniqueKeys = new Map<string, { name: string; ecosystem: Ecosystem }>();
  for (const dep of rawDeps) {
    const key = `${dep.ecosystem}:${dep.name}`;
    if (!uniqueKeys.has(key)) {
      uniqueKeys.set(key, { name: dep.name, ecosystem: dep.ecosystem });
    }
  }

  // Concurrently fetch latest versions for all unique dependencies
  const lookupPromises = Array.from(uniqueKeys.entries()).map(async ([key, item]) => {
    const latest = await fetchLatestVersion(item.name, item.ecosystem);
    return { key, latest };
  });

  const lookupResults = await Promise.all(lookupPromises);
  const latestMap = new Map<string, string>();
  for (const res of lookupResults) {
    if (res.latest) {
      latestMap.set(res.key, res.latest);
    }
  }

  // Compare versions and build report
  const outdatedList: OutdatedDependency[] = [];
  let majorCount = 0;
  let minorCount = 0;
  let patchCount = 0;

  for (const dep of rawDeps) {
    const key = `${dep.ecosystem}:${dep.name}`;
    const latest = latestMap.get(key);
    if (!latest) continue;

    const { isOutdated, diff } = compareSemver(dep.version, latest);
    if (isOutdated) {
      if (diff === "major") majorCount++;
      else if (diff === "minor") minorCount++;
      else if (diff === "patch") patchCount++;

      outdatedList.push({
        name: dep.name,
        ecosystem: dep.ecosystem,
        current: dep.version,
        latest,
        diff,
        memberPath: dep.memberPath,
      });
    }
  }

  // Sort: major first, then minor, then patch, then name
  const diffOrder: Record<string, number> = { major: 0, minor: 1, patch: 2, unknown: 3 };
  outdatedList.sort((a, b) => {
    const ordA = diffOrder[a.diff] ?? 4;
    const ordB = diffOrder[b.diff] ?? 4;
    if (ordA !== ordB) return ordA - ordB;
    return a.name.localeCompare(b.name);
  });

  return {
    totalScanned: rawDeps.length,
    outdatedCount: outdatedList.length,
    majorCount,
    minorCount,
    patchCount,
    durationMs: Date.now() - startTime,
    packages: outdatedList,
  };
}
