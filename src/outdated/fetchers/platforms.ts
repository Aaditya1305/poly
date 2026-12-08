import { fetchCranLatest, fetchHackageLatest, fetchNpmLatest } from "./languages.js";
import {
  cachedJsonLookup,
  cachedLatestLookup,
  cachedTextLookup,
  type OutdatedFetchOptions,
  queryRegistry,
} from "./shared.js";

export async function fetchVsCodeLatest(
  name: string,
  options?: OutdatedFetchOptions,
): Promise<string | null> {
  const normalized = name.replace(/^@/, "").replace("/", ".");
  return cachedJsonLookup<{
    results?: Array<{ extensions?: Array<{ versions?: Array<{ version?: string }> }> }>;
  }>(
    "vscode",
    normalized,
    "https://marketplace.visualstudio.com",
    "/_apis/public/gallery/extensionquery",
    (data) => data.results?.[0]?.extensions?.[0]?.versions?.[0]?.version,
    options,
    {
      method: "POST",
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
}

export async function fetchOpenVsxLatest(
  name: string,
  options?: OutdatedFetchOptions,
): Promise<string | null> {
  const normalized = name.replace(/^@/, "").replace("/", ".");
  const [publisher, ext] = normalized.split(".", 2);
  if (!publisher || !ext) return null;

  return cachedJsonLookup<{ version?: string }>(
    "openvsx",
    normalized,
    "https://open-vsx.org",
    `/api/${encodeURIComponent(publisher)}/${encodeURIComponent(ext)}`,
    (data) => data.version,
    options,
  );
}

export async function fetchMcpLatest(
  name: string,
  options?: OutdatedFetchOptions,
): Promise<string | null> {
  return cachedLatestLookup("mcp", name, options, async () => {
    const res = await queryRegistry(
      "mcp",
      "https://registry.modelcontextprotocol.io",
      `/v0.1/servers?search=${encodeURIComponent(name)}&limit=10`,
      options,
    );
    if (res?.ok) {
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
      if (latest) return latest;
    }
    return fetchNpmLatest(name, options);
  });
}

export async function fetchBioconductorLatest(
  name: string,
  options?: OutdatedFetchOptions,
): Promise<string | null> {
  return cachedLatestLookup("bioconductor", name, options, async () => {
    const res = await queryRegistry(
      "bioconductor",
      "https://bioconductor.org",
      `/packages/json/release/bioc/${encodeURIComponent(name)}.json`,
      options,
    );
    if (res?.ok) {
      const data = (await res.json()) as { Version?: string };
      if (data.Version) return data.Version;
    }
    return fetchCranLatest(name, options);
  });
}

export async function fetchStackageLatest(
  name: string,
  options?: OutdatedFetchOptions,
): Promise<string | null> {
  if (/^(?:lts-|nightly-)/i.test(name)) {
    return cachedJsonLookup<{ lts?: string; nightly?: string }>(
      "stackage",
      name,
      "https://www.stackage.org",
      "/download/snapshots.json",
      (data) => (name.toLowerCase().startsWith("nightly-") ? data.nightly : data.lts),
      options,
    );
  }
  return fetchHackageLatest(name, options);
}

export async function fetchExpoLatest(
  name: string,
  options?: OutdatedFetchOptions,
): Promise<string | null> {
  return fetchNpmLatest(name === "expo-sdk" ? "expo" : name, options);
}

export async function fetchDockerLatest(
  name: string,
  options?: OutdatedFetchOptions,
): Promise<string | null> {
  const isCustomReg = name.includes(".") && name.includes("/");
  const cleanRepo = isCustomReg
    ? name.slice(name.indexOf("/") + 1)
    : name.includes("/")
      ? name
      : `library/${name}`;
  const registry = isCustomReg ? name.slice(0, name.indexOf("/")) : "registry-1.docker.io";

  const baseUrl =
    registry === "registry-1.docker.io" ? "https://hub.docker.com" : `https://${registry}`;
  const relPath =
    registry === "registry-1.docker.io"
      ? `/v2/repositories/${cleanRepo}/tags?page_size=25`
      : `/v2/${cleanRepo}/tags/list`;

  return cachedJsonLookup<{ results?: Array<{ name?: string }>; tags?: string[] }>(
    "docker",
    name,
    baseUrl,
    relPath,
    (data) => {
      const rawTags = data.results ? data.results.map((r) => r.name ?? "") : (data.tags ?? []);
      const semverTags = rawTags
        .filter((t) => /^v?\d+\.\d+(?:\.\d+)?$/.test(t))
        .map((t) => t.replace(/^v/, ""));
      return semverTags.sort((a, b) => a.localeCompare(b, undefined, { numeric: true })).pop();
    },
    options,
  );
}

export async function fetchTerraformLatest(
  name: string,
  options?: OutdatedFetchOptions,
): Promise<string | null> {
  const cleanSource = name.replace(/^(?:registry\.terraform\.io|registry\.opentofu\.org)\//, "");
  const parts = cleanSource.split("/").filter(Boolean);
  const relPath =
    parts.length >= 3
      ? `/v1/modules/${parts[0]}/${parts[1]}/${parts[2]}/versions`
      : `/v1/providers/${parts.length === 2 ? cleanSource : `hashicorp/${cleanSource}`}/versions`;

  return cachedJsonLookup<{
    versions?: Array<{ version?: string }>;
    modules?: Array<{ versions?: Array<{ version?: string }> }>;
  }>(
    "terraform",
    cleanSource,
    "https://registry.opentofu.org",
    relPath,
    (data) => {
      const list = (data.versions ?? data.modules?.[0]?.versions ?? [])
        .map((v) => v.version)
        .filter((v): v is string => Boolean(v) && !String(v).includes("-"));
      return list.sort((a, b) => a.localeCompare(b, undefined, { numeric: true })).pop();
    },
    options,
  );
}

export async function fetchHelmLatest(
  name: string,
  options?: OutdatedFetchOptions,
): Promise<string | null> {
  const relPath = name.includes("/")
    ? `/api/v1/packages/helm/${name}`
    : `/api/v1/packages/search?kind=0&ts_query_web=${encodeURIComponent(name)}&limit=5`;

  return cachedJsonLookup<{
    version?: string;
    packages?: Array<{ name?: string; version?: string }>;
  }>(
    "helm",
    name,
    "https://artifacthub.io",
    relPath,
    (data) => {
      const exact = data.packages?.find((p) => p.name === name) ?? data.packages?.[0];
      return data.version ?? exact?.version;
    },
    options,
  );
}

export async function fetchAnsibleLatest(
  name: string,
  options?: OutdatedFetchOptions,
): Promise<string | null> {
  const [ns, col] = name.split(".", 2);
  if (!ns || !col) return null;

  return cachedJsonLookup<{ highest_version?: { version?: string } }>(
    "ansible",
    name,
    "https://galaxy.ansible.com",
    `/api/v3/plugin/ansible/content/published/collections/index/${encodeURIComponent(ns)}/${encodeURIComponent(col)}/`,
    (data) => data.highest_version?.version,
    options,
  );
}

export async function fetchOpenUpmLatest(
  name: string,
  options?: OutdatedFetchOptions,
): Promise<string | null> {
  return cachedJsonLookup<{ "dist-tags"?: { latest?: string } }>(
    "openupm",
    name,
    "https://package.openupm.com",
    `/${encodeURIComponent(name)}`,
    (data) => data["dist-tags"]?.latest,
    options,
  );
}

export async function fetchGodotLatest(
  name: string,
  options?: OutdatedFetchOptions,
): Promise<string | null> {
  return cachedJsonLookup<{ result?: Array<{ title?: string; version_string?: string }> }>(
    "godot",
    name,
    "https://godotengine.org",
    `/asset-library/api/asset?filter=${encodeURIComponent(name)}`,
    (data) => {
      const match =
        data.result?.find((r) => r.title?.toLowerCase().includes(name.toLowerCase())) ??
        data.result?.[0];
      return match?.version_string;
    },
    options,
  );
}

export async function fetchBcrLatest(
  name: string,
  options?: OutdatedFetchOptions,
): Promise<string | null> {
  return cachedJsonLookup<{ versions?: string[]; yanked_versions?: Record<string, string> }>(
    "bcr",
    name,
    "https://bcr.bazel.build",
    `/modules/${encodeURIComponent(name)}/metadata.json`,
    (data) => {
      const yanked = data.yanked_versions ?? {};
      const valid = (data.versions ?? []).filter((v) => !yanked[v]);
      return valid[valid.length - 1];
    },
    options,
  );
}

export async function fetchNixLatest(
  name: string,
  options?: OutdatedFetchOptions,
): Promise<string | null> {
  const repo = name === "nixpkgs" ? "NixOS/nixpkgs" : name;
  if (!repo.includes("/")) return null;

  return cachedJsonLookup<{ sha?: string }>(
    "nix",
    name,
    "https://api.github.com",
    `/repos/${repo}/commits/HEAD`,
    (data) => (data.sha ? data.sha.slice(0, 12) : null),
    options,
    { headers: { Accept: "application/vnd.github+json", "User-Agent": "poly-cli" } },
  );
}

export async function fetchGuixLatest(
  name: string,
  options?: OutdatedFetchOptions,
): Promise<string | null> {
  return cachedJsonLookup<{ version?: string }>(
    "guix",
    name,
    "https://packages.guix.gnu.org",
    `/packages/${encodeURIComponent(name)}.json`,
    (data) => data.version,
    options,
  );
}

export async function fetchHomebrewLatest(
  name: string,
  options?: OutdatedFetchOptions,
): Promise<string | null> {
  const cleanName = name.includes("/") ? (name.split("/").pop() ?? name) : name;
  return cachedLatestLookup("homebrew", cleanName, options, async () => {
    const res = await queryRegistry(
      "homebrew",
      "https://formulae.brew.sh",
      `/api/formula/${encodeURIComponent(cleanName)}.json`,
      options,
    );
    if (res?.ok) {
      const data = (await res.json()) as { versions?: { stable?: string } };
      return data.versions?.stable ?? null;
    }
    const caskRes = await queryRegistry(
      "homebrew",
      "https://formulae.brew.sh",
      `/api/cask/${encodeURIComponent(cleanName)}.json`,
      options,
    );
    if (!caskRes?.ok) return null;
    const caskData = (await caskRes.json()) as { version?: string };
    return caskData.version ?? null;
  });
}

export async function fetchMacPortsLatest(
  name: string,
  options?: OutdatedFetchOptions,
): Promise<string | null> {
  return cachedJsonLookup<{ version?: string }>(
    "macports",
    name,
    "https://ports.macports.org",
    `/api/v1/ports/${encodeURIComponent(name)}/`,
    (data) => data.version,
    options,
  );
}

export async function fetchScoopLatest(
  name: string,
  options?: OutdatedFetchOptions,
): Promise<string | null> {
  return cachedJsonLookup<{ version?: string }>(
    "scoop",
    name,
    "https://raw.githubusercontent.com",
    `/ScoopInstaller/Main/master/bucket/${encodeURIComponent(name)}.json`,
    (data) => data.version,
    options,
  );
}

export async function fetchWingetLatest(
  id: string,
  options?: OutdatedFetchOptions,
): Promise<string | null> {
  const firstDot = id.indexOf(".");
  if (firstDot === -1) return null;
  const letter = id[0].toLowerCase();
  const publisher = id.slice(0, firstDot);
  const pkgPath = id.slice(firstDot + 1).replace(/\./g, "/");

  return cachedJsonLookup<Array<{ name?: string; type?: string }>>(
    "winget",
    id,
    "https://api.github.com",
    `/repos/microsoft/winget-pkgs/contents/manifests/${letter}/${publisher}/${pkgPath}`,
    (entries) => {
      const dirs = entries.filter((e) => e.type === "dir" && e.name).map((e) => e.name as string);
      return dirs.sort((a, b) => a.localeCompare(b, undefined, { numeric: true })).pop();
    },
    options,
    { headers: { Accept: "application/vnd.github+json", "User-Agent": "poly-cli" } },
  );
}

export async function fetchChocolateyLatest(
  name: string,
  options?: OutdatedFetchOptions,
): Promise<string | null> {
  return cachedTextLookup(
    "chocolatey",
    name,
    "https://community.chocolatey.org",
    `/api/v2/FindPackagesById()?id='${encodeURIComponent(name)}'`,
    (text) => {
      const versions = Array.from(text.matchAll(/<d:Version>([^<]+)<\/d:Version>/g))
        .map((m) => m[1]?.trim())
        .filter((v): v is string => Boolean(v));
      return versions.sort((a, b) => a.localeCompare(b, undefined, { numeric: true })).pop();
    },
    options,
  );
}

export async function fetchAptLatest(
  name: string,
  options?: OutdatedFetchOptions,
): Promise<string | null> {
  return cachedJsonLookup<{ versions?: Array<{ version?: string }> }>(
    "apt",
    name,
    "https://sources.debian.org",
    `/api/src/${encodeURIComponent(name)}/`,
    (data) => data.versions?.[0]?.version,
    options,
  );
}

export async function fetchDnfLatest(
  name: string,
  options?: OutdatedFetchOptions,
): Promise<string | null> {
  return cachedJsonLookup<{ version?: string }>(
    "dnf",
    name,
    "https://mdapi.fedoraproject.org",
    `/rawhide/pkg/${encodeURIComponent(name)}`,
    (data) => data.version,
    options,
  );
}

export async function fetchPacmanLatest(
  name: string,
  options?: OutdatedFetchOptions,
): Promise<string | null> {
  return cachedLatestLookup("pacman", name, options, async () => {
    const res = await queryRegistry(
      "pacman",
      "https://aur.archlinux.org",
      `/rpc/v5/info?arg[]=${encodeURIComponent(name)}`,
      options,
    );
    if (res?.ok) {
      const data = (await res.json()) as { results?: Array<{ Version?: string }> };
      const ver = data.results?.[0]?.Version;
      if (ver) return ver;
    }
    const archRes = await queryRegistry(
      "pacman",
      "https://archlinux.org",
      `/packages/search/json/?name=${encodeURIComponent(name)}`,
      options,
    );
    if (!archRes?.ok) return null;
    const archData = (await archRes.json()) as { results?: Array<{ pkgver?: string }> };
    return archData.results?.[0]?.pkgver ?? null;
  });
}

export async function fetchApkLatest(
  name: string,
  options?: OutdatedFetchOptions,
): Promise<string | null> {
  return cachedJsonLookup<Array<{ repo?: string; version?: string }>>(
    "apk",
    name,
    "https://repology.org",
    `/api/v1/project/${encodeURIComponent(name)}`,
    (data) => data.find((item) => item.repo?.startsWith("alpine_"))?.version,
    options,
    { headers: { Accept: "application/json", "User-Agent": "poly-cli" } },
  );
}
