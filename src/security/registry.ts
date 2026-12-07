import { RegistryRouter } from "../registry/router.js";
import type { Ecosystem } from "../types.js";
import type { PackageVersionMetadata, RegistryMetadata } from "./types.js";

export interface RegistryFetchOptions {
  workspaceDir?: string;
  registryUrl?: string;
  authToken?: string;
  airGapped?: boolean;
}

const REGISTRY_CACHE = new Map<string, RegistryMetadata>();

/**
 * Encodes an npm package name for registry URLs without percent-encoding the leading '@'.
 */
export function encodeNpmPackageName(packageName: string): string {
  if (!packageName.startsWith("@")) {
    return encodeURIComponent(packageName);
  }
  const slashIdx = packageName.indexOf("/");
  if (slashIdx === -1) {
    return `@${encodeURIComponent(packageName.slice(1))}`;
  }
  const scope = packageName.slice(1, slashIdx);
  const name = packageName.slice(slashIdx + 1);
  return `@${encodeURIComponent(scope)}%2F${encodeURIComponent(name)}`;
}

/**
 * Normalizes license fields that may be string or object into a standard string
 */
export function normalizeLicenseString(rawLicense: unknown): string {
  if (!rawLicense) return "UNKNOWN";
  if (typeof rawLicense === "string") return rawLicense.trim() || "UNKNOWN";
  if (typeof rawLicense === "object" && rawLicense !== null) {
    const obj = rawLicense as Record<string, unknown>;
    if (typeof obj.type === "string") return obj.type.trim();
    if (typeof obj.name === "string") return obj.name.trim();
  }
  return "UNKNOWN";
}

/**
 * Extracts license from PyPI classifiers if top-level license string is generic
 */
export function extractPyPiLicense(info: { license?: string; classifiers?: string[] }): string {
  const top = normalizeLicenseString(info.license);
  if (top !== "UNKNOWN" && !top.toLowerCase().includes("osi approved")) {
    return top;
  }
  if (Array.isArray(info.classifiers)) {
    for (const c of info.classifiers) {
      if (c.startsWith("License :: OSI Approved :: ")) {
        return c.replace("License :: OSI Approved :: ", "").replace(" License", "").trim();
      }
      if (c.startsWith("License :: ")) {
        return c.replace("License :: ", "").replace(" License", "").trim();
      }
    }
  }
  return top;
}

/**
 * Pre-flight query to official package registries for publish timestamps and licenses.
 */
export async function fetchRegistryMetadata(
  ecosystem: Ecosystem,
  packageName: string,
  timeoutMs = 2500,
  options: RegistryFetchOptions = {},
): Promise<RegistryMetadata | null> {
  const router = new RegistryRouter();
  const configured = router.loadRegistryConfig(options.workspaceDir || process.cwd())[ecosystem];
  const mirrorBase = (options.registryUrl || configured?.url || "").replace(/\/+$/, "");
  const authToken =
    options.authToken ||
    (configured?.authTokenEnv ? process.env[configured.authTokenEnv] : undefined);
  const airGapped = options.airGapped ?? process.env.POLY_AIR_GAPPED === "1";

  if (airGapped && !mirrorBase) {
    return null;
  }

  const cacheKey = `${ecosystem}:${mirrorBase || "public"}:${packageName.toLowerCase()}`;
  const cached = REGISTRY_CACHE.get(cacheKey);
  if (cached) {
    return cached;
  }

  const headers: Record<string, string> = { Accept: "application/json" };
  if (authToken) {
    headers.Authorization = `Bearer ${authToken}`;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    if (ecosystem === "npm" || ecosystem === "expo" || ecosystem === "openupm") {
      const encoded = encodeNpmPackageName(packageName);
      const defaultBase =
        ecosystem === "openupm" ? "https://package.openupm.com" : "https://registry.npmjs.org";
      const base = mirrorBase || defaultBase;

      const res = await fetch(`${base}/${encoded}`, {
        signal: controller.signal,
        headers,
      });
      clearTimeout(timer);
      if (!res.ok) return null;

      const data = (await res.json()) as {
        "dist-tags"?: Record<string, string>;
        time?: Record<string, string>;
        versions?: Record<string, { license?: unknown; version?: string }>;
      };

      const versions: Record<string, PackageVersionMetadata> = {};
      const timeMap = data.time || {};
      const versionsMap = data.versions || {};

      for (const [ver, verData] of Object.entries(versionsMap)) {
        versions[ver] = {
          version: ver,
          publishedAt: timeMap[ver],
          license: normalizeLicenseString(verData.license),
        };
      }

      const meta: RegistryMetadata = {
        name: packageName,
        ecosystem: "npm",
        latestVersion: data["dist-tags"]?.latest,
        versions,
      };
      REGISTRY_CACHE.set(cacheKey, meta);
      return meta;
    }

    if (ecosystem === "pypi") {
      const base = mirrorBase || "https://pypi.org";
      const pypiUrl = base.includes("/simple")
        ? `${base}/${encodeURIComponent(packageName)}/json`
        : `${base}/pypi/${encodeURIComponent(packageName)}/json`;
      const res = await fetch(pypiUrl, {
        signal: controller.signal,
        headers,
      });
      clearTimeout(timer);
      if (!res.ok) return null;

      const data = (await res.json()) as {
        info?: { version?: string; license?: string; classifiers?: string[] };
        releases?: Record<string, Array<{ upload_time_iso_8601?: string }>>;
      };

      const latestLicense = extractPyPiLicense(data.info || {});
      const versions: Record<string, PackageVersionMetadata> = {};
      const releases = data.releases || {};

      for (const [ver, files] of Object.entries(releases)) {
        const publishedAt = files?.[0]?.upload_time_iso_8601;
        versions[ver] = {
          version: ver,
          publishedAt,
          license: latestLicense,
        };
      }

      const meta: RegistryMetadata = {
        name: packageName,
        ecosystem: "pypi",
        latestVersion: data.info?.version,
        versions,
      };
      REGISTRY_CACHE.set(cacheKey, meta);
      return meta;
    }

    if (ecosystem === "cargo") {
      const base = mirrorBase || "https://crates.io";
      const res = await fetch(`${base}/api/v1/crates/${encodeURIComponent(packageName)}`, {
        signal: controller.signal,
        headers: {
          ...headers,
          "User-Agent": "poly-firewall/0.6.2 (developer@ritualdev.in)",
        },
      });
      clearTimeout(timer);
      if (!res.ok) return null;

      const data = (await res.json()) as {
        crate?: { max_version?: string };
        versions?: Array<{ num: string; license?: string; created_at?: string }>;
      };

      const versions: Record<string, PackageVersionMetadata> = {};
      for (const v of data.versions || []) {
        versions[v.num] = {
          version: v.num,
          publishedAt: v.created_at,
          license: normalizeLicenseString(v.license),
        };
      }

      const meta: RegistryMetadata = {
        name: packageName,
        ecosystem: "cargo",
        latestVersion: data.crate?.max_version,
        versions,
      };
      REGISTRY_CACHE.set(cacheKey, meta);
      return meta;
    }

    if (ecosystem === "nuget") {
      const res = await fetch(
        `https://api.nuget.org/v3/registration5-semver1/${encodeURIComponent(packageName.toLowerCase())}/index.json`,
        { signal: controller.signal, headers: { Accept: "application/json" } },
      );
      clearTimeout(timer);
      if (!res.ok) return null;

      const data = (await res.json()) as {
        items?: Array<{
          items?: Array<{
            catalogEntry?: {
              version?: string;
              published?: string;
              licenseExpression?: string;
            };
          }>;
        }>;
      };
      const versions: Record<string, PackageVersionMetadata> = {};
      let latestVersion: string | undefined;
      for (const page of data.items ?? []) {
        for (const entry of page.items ?? []) {
          const cat = entry.catalogEntry;
          if (!cat?.version) continue;
          latestVersion = cat.version;
          versions[cat.version] = {
            version: cat.version,
            publishedAt: cat.published,
            license: normalizeLicenseString(cat.licenseExpression),
          };
        }
      }
      const meta: RegistryMetadata = {
        name: packageName,
        ecosystem: "nuget",
        latestVersion,
        versions,
      };
      REGISTRY_CACHE.set(cacheKey, meta);
      return meta;
    }

    if (ecosystem === "composer") {
      const pkgKey = packageName.toLowerCase();
      const res = await fetch(`https://repo.packagist.org/p2/${pkgKey}.json`, {
        signal: controller.signal,
        headers: { Accept: "application/json" },
      });
      clearTimeout(timer);
      if (!res.ok) return null;

      const data = (await res.json()) as {
        packages?: Record<string, Array<{ version?: string; time?: string; license?: string[] }>>;
      };
      const entries = data.packages?.[pkgKey] ?? Object.values(data.packages ?? {})[0] ?? [];
      const versions: Record<string, PackageVersionMetadata> = {};
      let latestVersion: string | undefined;
      for (const item of entries) {
        if (!item.version || item.version.includes("dev")) continue;
        const clean = item.version.replace(/^v/, "");
        if (!latestVersion) latestVersion = clean;
        versions[clean] = {
          version: clean,
          publishedAt: item.time,
          license: normalizeLicenseString(item.license?.[0]),
        };
      }
      const meta: RegistryMetadata = {
        name: packageName,
        ecosystem: "composer",
        latestVersion,
        versions,
      };
      REGISTRY_CACHE.set(cacheKey, meta);
      return meta;
    }

    if (ecosystem === "gem") {
      const res = await fetch(
        `https://rubygems.org/api/v1/versions/${encodeURIComponent(packageName)}.json`,
        { signal: controller.signal, headers: { Accept: "application/json" } },
      );
      clearTimeout(timer);
      if (!res.ok) return null;

      const items = (await res.json()) as Array<{
        number?: string;
        created_at?: string;
        licenses?: string[];
        prerelease?: boolean;
      }>;
      const versions: Record<string, PackageVersionMetadata> = {};
      let latestVersion: string | undefined;
      for (const item of items) {
        if (!item.number) continue;
        if (!latestVersion && !item.prerelease) latestVersion = item.number;
        versions[item.number] = {
          version: item.number,
          publishedAt: item.created_at,
          license: normalizeLicenseString(item.licenses?.[0]),
        };
      }
      const meta: RegistryMetadata = {
        name: packageName,
        ecosystem: "gem",
        latestVersion,
        versions,
      };
      REGISTRY_CACHE.set(cacheKey, meta);
      return meta;
    }

    if (ecosystem === "pub") {
      const res = await fetch(`https://pub.dev/api/packages/${encodeURIComponent(packageName)}`, {
        signal: controller.signal,
        headers: { Accept: "application/json" },
      });
      clearTimeout(timer);
      if (!res.ok) return null;

      const data = (await res.json()) as {
        latest?: { version?: string; published?: string };
        versions?: Array<{ version?: string; published?: string }>;
      };
      const versions: Record<string, PackageVersionMetadata> = {};
      for (const v of data.versions ?? []) {
        if (!v.version) continue;
        versions[v.version] = {
          version: v.version,
          publishedAt: v.published,
          license: "BSD-3-CLAUSE",
        };
      }
      const meta: RegistryMetadata = {
        name: packageName,
        ecosystem: "pub",
        latestVersion: data.latest?.version,
        versions,
      };
      REGISTRY_CACHE.set(cacheKey, meta);
      return meta;
    }

    if (ecosystem === "maven" || ecosystem === "gradle" || ecosystem === "sbt") {
      const normalized = packageName.includes("/") ? packageName.replace("/", ":") : packageName;
      const [groupId, artifactId] = normalized.split(":", 2);
      if (!groupId || !artifactId) {
        clearTimeout(timer);
        return null;
      }
      const url = `https://search.maven.org/solrsearch/select?q=g:${encodeURIComponent(groupId)}+AND+a:${encodeURIComponent(artifactId)}&core=gav&rows=20&wt=json`;
      const res = await fetch(url, {
        signal: controller.signal,
        headers: { Accept: "application/json" },
      });
      clearTimeout(timer);
      if (!res.ok) return null;

      const data = (await res.json()) as {
        response?: { docs?: Array<{ v?: string; timestamp?: number }> };
      };
      const versions: Record<string, PackageVersionMetadata> = {};
      let latestVersion: string | undefined;
      for (const doc of data.response?.docs ?? []) {
        if (!doc.v) continue;
        if (!latestVersion) latestVersion = doc.v;
        versions[doc.v] = {
          version: doc.v,
          publishedAt: doc.timestamp ? new Date(doc.timestamp).toISOString() : undefined,
          license: "APACHE-2.0",
        };
      }
      const meta: RegistryMetadata = {
        name: normalized,
        ecosystem,
        latestVersion,
        versions,
      };
      REGISTRY_CACHE.set(cacheKey, meta);
      return meta;
    }

    if (ecosystem === "hex" || ecosystem === "rebar3") {
      const res = await fetch(`https://hex.pm/api/packages/${encodeURIComponent(packageName)}`, {
        signal: controller.signal,
        headers: { Accept: "application/json" },
      });
      clearTimeout(timer);
      if (!res.ok) return null;

      const data = (await res.json()) as {
        meta?: { licenses?: string[] };
        latest_stable_version?: string;
        releases?: Array<{ version?: string; inserted_at?: string }>;
      };
      const license = normalizeLicenseString(data.meta?.licenses?.[0]);
      const versions: Record<string, PackageVersionMetadata> = {};
      for (const rel of data.releases ?? []) {
        if (!rel.version) continue;
        versions[rel.version] = {
          version: rel.version,
          publishedAt: rel.inserted_at,
          license,
        };
      }
      const meta: RegistryMetadata = {
        name: packageName,
        ecosystem,
        latestVersion: data.latest_stable_version ?? data.releases?.[0]?.version,
        versions,
      };
      REGISTRY_CACHE.set(cacheKey, meta);
      return meta;
    }

    if (ecosystem === "cocoapods") {
      const res = await fetch(
        `https://trunk.cocoapods.org/api/v1/pods/${encodeURIComponent(packageName)}`,
        { signal: controller.signal, headers: { Accept: "application/json" } },
      );
      clearTimeout(timer);
      if (!res.ok) return null;

      const data = (await res.json()) as {
        versions?: Array<{ name?: string; created_at?: string }>;
      };
      const versions: Record<string, PackageVersionMetadata> = {};
      let latestVersion: string | undefined;
      for (const v of data.versions ?? []) {
        if (!v.name) continue;
        latestVersion = v.name;
        versions[v.name] = {
          version: v.name,
          publishedAt: v.created_at,
          license: "UNKNOWN",
        };
      }
      const meta: RegistryMetadata = {
        name: packageName,
        ecosystem: "cocoapods",
        latestVersion,
        versions,
      };
      REGISTRY_CACHE.set(cacheKey, meta);
      return meta;
    }

    if (ecosystem === "swift" || ecosystem === "carthage") {
      const stripped = packageName
        .replace(/^https?:\/\//i, "")
        .replace(/^github\.com\//i, "")
        .replace(/\.git$/i, "");
      const [owner, repo] = stripped.split("/", 2);
      if (!owner || !repo) {
        clearTimeout(timer);
        return null;
      }
      const res = await fetch(`https://api.github.com/repos/${owner}/${repo}/tags`, {
        signal: controller.signal,
        headers: {
          Accept: "application/vnd.github+json",
          "User-Agent": "poly-firewall/0.6.2 (developer@ritualdev.in)",
        },
      });
      clearTimeout(timer);
      if (!res.ok) return null;

      const tags = (await res.json()) as Array<{ name?: string }>;
      const versions: Record<string, PackageVersionMetadata> = {};
      let latestVersion: string | undefined;
      for (const t of tags) {
        if (!t.name) continue;
        const clean = t.name.replace(/^v/, "");
        if (!latestVersion) latestVersion = clean;
        versions[clean] = {
          version: clean,
          license: "UNKNOWN",
        };
      }
      const meta: RegistryMetadata = {
        name: packageName,
        ecosystem,
        latestVersion,
        versions,
      };
      REGISTRY_CACHE.set(cacheKey, meta);
      return meta;
    }

    if (ecosystem === "hackage" || ecosystem === "stackage") {
      const res = await fetch(
        `https://hackage.haskell.org/package/${encodeURIComponent(packageName)}/preferred.json`,
        { signal: controller.signal, headers: { Accept: "application/json" } },
      );
      clearTimeout(timer);
      if (!res.ok) return null;

      const data = (await res.json()) as { "normal-version"?: string[] };
      const versions: Record<string, PackageVersionMetadata> = {};
      const list = data["normal-version"] ?? [];
      for (const v of list) {
        versions[v] = { version: v, license: "BSD-3-CLAUSE" };
      }
      const meta: RegistryMetadata = {
        name: packageName,
        ecosystem: "hackage",
        latestVersion: list[0],
        versions,
      };
      REGISTRY_CACHE.set(cacheKey, meta);
      return meta;
    }

    if (ecosystem === "cran") {
      const res = await fetch(`https://crandb.r-pkg.org/${encodeURIComponent(packageName)}`, {
        signal: controller.signal,
        headers: { Accept: "application/json" },
      });
      clearTimeout(timer);
      if (!res.ok) return null;

      const data = (await res.json()) as {
        Version?: string;
        License?: string;
        "Date/Publication"?: string;
      };
      const versions: Record<string, PackageVersionMetadata> = {};
      if (data.Version) {
        versions[data.Version] = {
          version: data.Version,
          publishedAt: data["Date/Publication"],
          license: normalizeLicenseString(data.License),
        };
      }
      const meta: RegistryMetadata = {
        name: packageName,
        ecosystem: "cran",
        latestVersion: data.Version,
        versions,
      };
      REGISTRY_CACHE.set(cacheKey, meta);
      return meta;
    }

    if (ecosystem === "cpan") {
      const dist = packageName.replace(/::/g, "-");
      const res = await fetch(
        `https://fastapi.metacpan.org/v1/release/${encodeURIComponent(dist)}`,
        {
          signal: controller.signal,
          headers: { Accept: "application/json" },
        },
      );
      clearTimeout(timer);
      if (!res.ok) return null;

      const data = (await res.json()) as {
        version?: string;
        date?: string;
        license?: string[];
      };
      const ver = data.version ? String(data.version).replace(/^v/, "") : undefined;
      const versions: Record<string, PackageVersionMetadata> = {};
      if (ver) {
        versions[ver] = {
          version: ver,
          publishedAt: data.date,
          license: normalizeLicenseString(data.license?.[0] ?? "Artistic-2.0"),
        };
      }
      const meta: RegistryMetadata = {
        name: packageName,
        ecosystem: "cpan",
        latestVersion: ver,
        versions,
      };
      REGISTRY_CACHE.set(cacheKey, meta);
      return meta;
    }

    if (ecosystem === "luarocks") {
      const res = await fetch(
        `https://luarocks.org/modules/luarocks/${encodeURIComponent(packageName)}.json`,
        { signal: controller.signal, headers: { Accept: "application/json" } },
      );
      clearTimeout(timer);
      if (!res.ok) return null;

      const data = (await res.json()) as {
        version?: string;
        license?: string;
        versions?: Array<{ version?: string; license?: string }>;
      };
      const versions: Record<string, PackageVersionMetadata> = {};
      const license = normalizeLicenseString(data.license ?? "UNKNOWN");
      if (data.version) {
        versions[data.version] = { version: data.version, license };
      }
      for (const item of data.versions ?? []) {
        if (item.version) {
          versions[item.version] = {
            version: item.version,
            license: normalizeLicenseString(item.license ?? license),
          };
        }
      }
      const meta: RegistryMetadata = {
        name: packageName,
        ecosystem: "luarocks",
        latestVersion: data.version ?? data.versions?.[0]?.version,
        versions,
      };
      REGISTRY_CACHE.set(cacheKey, meta);
      return meta;
    }

    if (ecosystem === "bioconductor") {
      const res = await fetch(
        `https://bioconductor.org/packages/json/release/bioc/${encodeURIComponent(packageName)}.json`,
        { signal: controller.signal, headers },
      );
      clearTimeout(timer);
      if (!res.ok) return null;

      const data = (await res.json()) as {
        Version?: string;
        License?: string;
        "Date/Publication"?: string;
      };
      const versions: Record<string, PackageVersionMetadata> = {};
      if (data.Version) {
        versions[data.Version] = {
          version: data.Version,
          publishedAt: data["Date/Publication"],
          license: normalizeLicenseString(data.License),
        };
      }
      const meta: RegistryMetadata = {
        name: packageName,
        ecosystem: "bioconductor",
        latestVersion: data.Version,
        versions,
      };
      REGISTRY_CACHE.set(cacheKey, meta);
      return meta;
    }

    if (ecosystem === "openvsx") {
      const normalized = packageName.replace(/^@/, "").replace("/", ".");
      const [publisher, ext] = normalized.split(".", 2);
      if (!publisher || !ext) {
        clearTimeout(timer);
        return null;
      }
      const base = mirrorBase || "https://open-vsx.org/api";
      const res = await fetch(
        `${base}/${encodeURIComponent(publisher)}/${encodeURIComponent(ext)}`,
        {
          signal: controller.signal,
          headers,
        },
      );
      clearTimeout(timer);
      if (!res.ok) return null;

      const data = (await res.json()) as { version?: string; license?: string; timestamp?: string };
      const versions: Record<string, PackageVersionMetadata> = {};
      if (data.version) {
        versions[data.version] = {
          version: data.version,
          publishedAt: data.timestamp,
          license: normalizeLicenseString(data.license),
        };
      }
      const meta: RegistryMetadata = {
        name: normalized,
        ecosystem: "openvsx",
        latestVersion: data.version,
        versions,
      };
      REGISTRY_CACHE.set(cacheKey, meta);
      return meta;
    }

    if (ecosystem === "vscode") {
      const normalized = packageName.replace(/^@/, "").replace("/", ".");
      const res = await fetch(
        mirrorBase || "https://marketplace.visualstudio.com/_apis/public/gallery/extensionquery",
        {
          method: "POST",
          signal: controller.signal,
          headers: {
            ...headers,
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
      if (!res.ok) return null;

      const data = (await res.json()) as {
        results?: Array<{
          extensions?: Array<{ versions?: Array<{ version?: string; lastUpdated?: string }> }>;
        }>;
      };
      const verObj = data.results?.[0]?.extensions?.[0]?.versions?.[0];
      const versions: Record<string, PackageVersionMetadata> = {};
      if (verObj?.version) {
        versions[verObj.version] = {
          version: verObj.version,
          publishedAt: verObj.lastUpdated,
          license: "UNKNOWN",
        };
      }
      const meta: RegistryMetadata = {
        name: normalized,
        ecosystem: "vscode",
        latestVersion: verObj?.version,
        versions,
      };
      REGISTRY_CACHE.set(cacheKey, meta);
      return meta;
    }

    if (ecosystem === "mcp") {
      const base = mirrorBase || "https://registry.modelcontextprotocol.io";
      const res = await fetch(
        `${base}/v0.1/servers?search=${encodeURIComponent(packageName)}&limit=10`,
        { signal: controller.signal, headers },
      );
      clearTimeout(timer);
      if (!res.ok) return null;

      const data = (await res.json()) as {
        servers?: Array<{
          name?: string;
          version?: string;
          server?: { name?: string; version?: string };
        }>;
      };
      const entry =
        (data.servers ?? []).find((s) => (s.server?.name ?? s.name) === packageName) ??
        data.servers?.[0];
      const ver = entry?.server?.version ?? entry?.version;
      const versions: Record<string, PackageVersionMetadata> = {};
      if (ver) {
        versions[ver] = { version: ver, license: "UNKNOWN" };
      }
      const meta: RegistryMetadata = {
        name: packageName,
        ecosystem: "mcp",
        latestVersion: ver,
        versions,
      };
      REGISTRY_CACHE.set(cacheKey, meta);
      return meta;
    }

    if (ecosystem === "clojars") {
      const coord = packageName.includes("/") ? packageName : `${packageName}/${packageName}`;
      const [groupId, artifactId] = coord.split("/", 2);
      const base = mirrorBase || "https://clojars.org/api/artifacts";
      const res = await fetch(
        `${base}/${encodeURIComponent(groupId)}/${encodeURIComponent(artifactId)}`,
        { signal: controller.signal, headers },
      );
      clearTimeout(timer);
      if (!res.ok) return null;

      const data = (await res.json()) as {
        latest_release?: string;
        latest_version?: string;
        recent_versions?: Array<{ version?: string }>;
        licenses?: Array<{ name?: string }>;
      };
      const license = normalizeLicenseString(data.licenses?.[0]?.name ?? "EPL-1.0");
      const versions: Record<string, PackageVersionMetadata> = {};
      for (const rv of data.recent_versions ?? []) {
        if (rv.version) versions[rv.version] = { version: rv.version, license };
      }
      const latestVersion = data.latest_release ?? data.latest_version;
      if (latestVersion && !versions[latestVersion]) {
        versions[latestVersion] = { version: latestVersion, license };
      }
      const meta: RegistryMetadata = {
        name: coord,
        ecosystem: "clojars",
        latestVersion,
        versions,
      };
      REGISTRY_CACHE.set(cacheKey, meta);
      return meta;
    }

    if (ecosystem === "elm") {
      const [owner, pkg] = packageName.split("/", 2);
      if (!owner || !pkg) {
        clearTimeout(timer);
        return null;
      }
      const base = mirrorBase || "https://package.elm-lang.org/packages";
      const res = await fetch(
        `${base}/${encodeURIComponent(owner)}/${encodeURIComponent(pkg)}/releases.json`,
        { signal: controller.signal, headers },
      );
      clearTimeout(timer);
      if (!res.ok) return null;

      const data = (await res.json()) as Record<string, number>;
      const versions: Record<string, PackageVersionMetadata> = {};
      const keys = Object.keys(data).sort((a, b) =>
        a.localeCompare(b, undefined, { numeric: true }),
      );
      for (const ver of keys) {
        const ts =
          typeof data[ver] === "number" ? new Date(data[ver] * 1000).toISOString() : undefined;
        versions[ver] = { version: ver, publishedAt: ts, license: "BSD-3-CLAUSE" };
      }
      const meta: RegistryMetadata = {
        name: packageName,
        ecosystem: "elm",
        latestVersion: keys[keys.length - 1],
        versions,
      };
      REGISTRY_CACHE.set(cacheKey, meta);
      return meta;
    }

    if (ecosystem === "pursuit") {
      const pkgName = packageName.startsWith("purescript-")
        ? packageName
        : `purescript-${packageName}`;
      const res = await fetch(
        `https://pursuit.purescript.org/packages/${encodeURIComponent(pkgName)}/available-versions`,
        { signal: controller.signal, headers },
      );
      clearTimeout(timer);
      if (!res.ok) return null;

      const data = (await res.json()) as unknown[];
      const versions: Record<string, PackageVersionMetadata> = {};
      let latestVersion: string | undefined;
      for (const item of data ?? []) {
        const ver = String(Array.isArray(item) ? item[0] : item).replace(/^v/, "");
        if (!ver) continue;
        latestVersion = ver;
        versions[ver] = { version: ver, license: "BSD-3-CLAUSE" };
      }
      const meta: RegistryMetadata = {
        name: pkgName,
        ecosystem: "pursuit",
        latestVersion,
        versions,
      };
      REGISTRY_CACHE.set(cacheKey, meta);
      return meta;
    }

    if (ecosystem === "dub") {
      const res = await fetch(
        `https://code.dlang.org/api/packages/${encodeURIComponent(packageName)}/info`,
        { signal: controller.signal, headers },
      );
      clearTimeout(timer);
      if (!res.ok) return null;

      const data = (await res.json()) as {
        versions?: Array<{ version?: string; license?: string; date?: string }>;
      };
      const versions: Record<string, PackageVersionMetadata> = {};
      let latestVersion: string | undefined;
      for (const entry of data.versions ?? []) {
        if (!entry.version) continue;
        latestVersion = entry.version;
        versions[entry.version] = {
          version: entry.version,
          publishedAt: entry.date,
          license: normalizeLicenseString(entry.license),
        };
      }
      const meta: RegistryMetadata = {
        name: packageName,
        ecosystem: "dub",
        latestVersion,
        versions,
      };
      REGISTRY_CACHE.set(cacheKey, meta);
      return meta;
    }

    if (ecosystem === "terraform") {
      const cleanSource = packageName.replace(
        /^(?:registry\.terraform\.io|registry\.opentofu\.org)\//,
        "",
      );
      const parts = cleanSource.split("/").filter(Boolean);
      const url =
        parts.length >= 3
          ? `https://registry.opentofu.org/v1/modules/${parts[0]}/${parts[1]}/${parts[2]}/versions`
          : `https://registry.opentofu.org/v1/providers/${parts.length === 2 ? cleanSource : `hashicorp/${cleanSource}`}/versions`;
      const res = await fetch(url, { signal: controller.signal, headers });
      clearTimeout(timer);
      if (!res.ok) return null;

      const data = (await res.json()) as {
        versions?: Array<{ version?: string }>;
        modules?: Array<{ versions?: Array<{ version?: string }> }>;
      };
      const versions: Record<string, PackageVersionMetadata> = {};
      let latestVersion: string | undefined;
      for (const item of data.versions ?? data.modules?.[0]?.versions ?? []) {
        if (!item.version) continue;
        latestVersion = item.version;
        versions[item.version] = { version: item.version, license: "MPL-2.0" };
      }
      const meta: RegistryMetadata = {
        name: cleanSource,
        ecosystem: "terraform",
        latestVersion,
        versions,
      };
      REGISTRY_CACHE.set(cacheKey, meta);
      return meta;
    }

    if (ecosystem === "helm") {
      const url = packageName.includes("/")
        ? `https://artifacthub.io/api/v1/packages/helm/${packageName}`
        : `https://artifacthub.io/api/v1/packages/search?kind=0&ts_query_web=${encodeURIComponent(packageName)}&limit=5`;
      const res = await fetch(url, { signal: controller.signal, headers });
      clearTimeout(timer);
      if (!res.ok) return null;

      const data = (await res.json()) as {
        version?: string;
        license?: string;
        packages?: Array<{ name?: string; version?: string; license?: string }>;
      };
      const hit = data.packages?.find((p) => p.name === packageName) ?? data.packages?.[0];
      const ver = data.version ?? hit?.version;
      const lic = normalizeLicenseString(data.license ?? hit?.license ?? "Apache-2.0");
      const versions: Record<string, PackageVersionMetadata> = {};
      if (ver) versions[ver] = { version: ver, license: lic };
      const meta: RegistryMetadata = {
        name: packageName,
        ecosystem: "helm",
        latestVersion: ver,
        versions,
      };
      REGISTRY_CACHE.set(cacheKey, meta);
      return meta;
    }

    if (ecosystem === "bcr") {
      const base = mirrorBase || "https://bcr.bazel.build/modules";
      const res = await fetch(`${base}/${encodeURIComponent(packageName)}/metadata.json`, {
        signal: controller.signal,
        headers,
      });
      clearTimeout(timer);
      if (!res.ok) return null;

      const data = (await res.json()) as {
        versions?: string[];
        yanked_versions?: Record<string, string>;
      };
      const yanked = data.yanked_versions ?? {};
      const versions: Record<string, PackageVersionMetadata> = {};
      let latestVersion: string | undefined;
      for (const v of data.versions ?? []) {
        if (yanked[v]) continue;
        latestVersion = v;
        versions[v] = { version: v, license: "Apache-2.0" };
      }
      const meta: RegistryMetadata = {
        name: packageName,
        ecosystem: "bcr",
        latestVersion,
        versions,
      };
      REGISTRY_CACHE.set(cacheKey, meta);
      return meta;
    }

    if (ecosystem === "homebrew") {
      const cleanName = packageName.includes("/")
        ? (packageName.split("/").pop() ?? packageName)
        : packageName;
      const res = await fetch(
        `https://formulae.brew.sh/api/formula/${encodeURIComponent(cleanName)}.json`,
        { signal: controller.signal, headers },
      );
      clearTimeout(timer);
      if (!res.ok) return null;

      const data = (await res.json()) as {
        versions?: { stable?: string };
        license?: string;
      };
      const ver = data.versions?.stable;
      const versions: Record<string, PackageVersionMetadata> = {};
      if (ver) {
        versions[ver] = { version: ver, license: normalizeLicenseString(data.license) };
      }
      const meta: RegistryMetadata = {
        name: cleanName,
        ecosystem: "homebrew",
        latestVersion: ver,
        versions,
      };
      REGISTRY_CACHE.set(cacheKey, meta);
      return meta;
    }

    if (ecosystem === "pacman") {
      const res = await fetch(
        `https://aur.archlinux.org/rpc/v5/info?arg[]=${encodeURIComponent(packageName)}`,
        { signal: controller.signal, headers },
      );
      clearTimeout(timer);
      if (!res.ok) return null;

      const data = (await res.json()) as {
        results?: Array<{ Version?: string; License?: string[] }>;
      };
      const item = data.results?.[0];
      const versions: Record<string, PackageVersionMetadata> = {};
      if (item?.Version) {
        versions[item.Version] = {
          version: item.Version,
          license: normalizeLicenseString(item.License?.[0]),
        };
      }
      const meta: RegistryMetadata = {
        name: packageName,
        ecosystem: "pacman",
        latestVersion: item?.Version,
        versions,
      };
      REGISTRY_CACHE.set(cacheKey, meta);
      return meta;
    }

    clearTimeout(timer);
    return null;
  } catch {
    clearTimeout(timer);
    return null;
  }
}
