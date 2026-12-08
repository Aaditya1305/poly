import {
  cachedJsonLookup,
  cachedLatestLookup,
  cachedTextLookup,
  type OutdatedFetchOptions,
  queryRegistry,
} from "./shared.js";

export async function fetchNpmLatest(
  name: string,
  options?: OutdatedFetchOptions,
): Promise<string | null> {
  const encoded = name.startsWith("@")
    ? `@${encodeURIComponent(name.slice(1))}`
    : encodeURIComponent(name);
  return cachedJsonLookup<{ version?: string }>(
    "npm",
    name,
    "https://registry.npmjs.org",
    `/${encoded}/latest`,
    (data) => data.version,
    options,
  );
}

export async function fetchPypiLatest(
  name: string,
  options?: OutdatedFetchOptions,
): Promise<string | null> {
  return cachedJsonLookup<{ info?: { version?: string } }>(
    "pypi",
    name,
    "https://pypi.org",
    `/pypi/${encodeURIComponent(name)}/json`,
    (data) => data.info?.version,
    options,
  );
}

export async function fetchCratesLatest(
  name: string,
  options?: OutdatedFetchOptions,
): Promise<string | null> {
  return cachedJsonLookup<{ crate?: { max_version?: string } }>(
    "cargo",
    name,
    "https://crates.io",
    `/api/v1/crates/${encodeURIComponent(name)}`,
    (data) => data.crate?.max_version,
    options,
    { headers: { "User-Agent": "poly-cli/0.5.1 (developer@ritualdev.in)" } },
  );
}

export async function fetchGoLatest(
  name: string,
  options?: OutdatedFetchOptions,
): Promise<string | null> {
  return cachedJsonLookup<{ Version?: string }>(
    "go",
    name,
    "https://proxy.golang.org",
    `/${name}/@latest`,
    (data) => data.Version?.replace(/^v/, ""),
    options,
  );
}

export async function fetchNugetLatest(
  name: string,
  options?: OutdatedFetchOptions,
): Promise<string | null> {
  const pkgKey = name.toLowerCase();
  return cachedJsonLookup<{ versions?: string[] }>(
    "nuget",
    pkgKey,
    "https://api.nuget.org",
    `/v3-flatcontainer/${encodeURIComponent(pkgKey)}/index.json`,
    (data) => {
      const stable = (data.versions ?? []).filter((v) => !v.includes("-"));
      return stable[stable.length - 1] ?? data.versions?.[data.versions.length - 1];
    },
    options,
  );
}

export async function fetchComposerLatest(
  name: string,
  options?: OutdatedFetchOptions,
): Promise<string | null> {
  const pkgKey = name.toLowerCase();
  return cachedJsonLookup<{ packages?: Record<string, Array<{ version?: string }>> }>(
    "composer",
    pkgKey,
    "https://repo.packagist.org",
    `/p2/${pkgKey}.json`,
    (data) => {
      const list = data.packages?.[pkgKey] ?? Object.values(data.packages ?? {})[0] ?? [];
      const stable = list.find(
        (v) => v.version && !v.version.includes("dev") && !v.version.includes("-"),
      );
      return (stable?.version ?? list[0]?.version)?.replace(/^v/, "");
    },
    options,
  );
}

export async function fetchGemLatest(
  name: string,
  options?: OutdatedFetchOptions,
): Promise<string | null> {
  return cachedJsonLookup<Array<{ number?: string; prerelease?: boolean }>>(
    "gem",
    name,
    "https://rubygems.org",
    `/api/v1/versions/${encodeURIComponent(name)}.json`,
    (items) => items.find((i) => i.number && !i.prerelease)?.number ?? items[0]?.number,
    options,
  );
}

export async function fetchPubLatest(
  name: string,
  options?: OutdatedFetchOptions,
): Promise<string | null> {
  return cachedJsonLookup<{ latest?: { version?: string } }>(
    "pub",
    name,
    "https://pub.dev",
    `/api/packages/${encodeURIComponent(name)}`,
    (data) => data.latest?.version,
    options,
  );
}

async function fetchGoogleMavenLatest(
  groupId: string,
  artifactId: string,
  options?: OutdatedFetchOptions,
): Promise<string | null> {
  try {
    const groupPath = groupId.replace(/\./g, "/");
    const res = await queryRegistry(
      "maven",
      "https://dl.google.com",
      `/dl/android/maven2/${groupPath}/${encodeURIComponent(artifactId)}/maven-metadata.xml`,
      options,
    );
    if (!res?.ok) return null;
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

async function fetchJitPackLatest(
  groupId: string,
  artifactId: string,
  options?: OutdatedFetchOptions,
): Promise<string | null> {
  try {
    const res = await queryRegistry(
      "maven",
      "https://jitpack.io",
      `/api/builds/${encodeURIComponent(groupId)}/${encodeURIComponent(artifactId)}/latestOk`,
      options,
    );
    if (res?.ok) {
      const data = (await res.json()) as { version?: string };
      if (data.version) return data.version;
    }
    const groupPath = groupId.replace(/\./g, "/");
    const xmlRes = await queryRegistry(
      "maven",
      "https://jitpack.io",
      `/${groupPath}/${encodeURIComponent(artifactId)}/maven-metadata.xml`,
      options,
    );
    if (!xmlRes?.ok) return null;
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

export async function fetchMavenLatest(
  name: string,
  options?: OutdatedFetchOptions,
): Promise<string | null> {
  const normalized = name.includes("/") ? name.replace("/", ":") : name;
  const [groupId, artifactId] = normalized.split(":", 2);
  if (!groupId || !artifactId) return null;

  return cachedLatestLookup("maven", normalized, options, async () => {
    const lowerGroup = groupId.toLowerCase();
    if (
      lowerGroup.startsWith("androidx.") ||
      lowerGroup.startsWith("com.android.") ||
      lowerGroup.startsWith("com.google.android.") ||
      lowerGroup === "com.google.firebase"
    ) {
      const googleVer = await fetchGoogleMavenLatest(groupId, artifactId, options);
      if (googleVer) return googleVer;
    } else if (lowerGroup.startsWith("com.github.")) {
      const jitpackVer = await fetchJitPackLatest(groupId, artifactId, options);
      if (jitpackVer) return jitpackVer;
    }

    const res = await queryRegistry(
      "maven",
      "https://search.maven.org",
      `/solrsearch/select?q=g:${encodeURIComponent(groupId)}+AND+a:${encodeURIComponent(artifactId)}&core=gav&rows=20&wt=json`,
      options,
    );
    if (!res?.ok) return null;
    const data = (await res.json()) as { response?: { docs?: Array<{ v?: string }> } };
    const versions = (data.response?.docs ?? [])
      .map((d) => d.v)
      .filter((v): v is string => Boolean(v));
    return (
      versions.find((v) => !/-(?:alpha|beta|rc|m\d+|snapshot)/i.test(v)) ?? versions[0] ?? null
    );
  });
}

export async function fetchHexLatest(
  name: string,
  options?: OutdatedFetchOptions,
): Promise<string | null> {
  return cachedJsonLookup<{
    releases?: Array<{ version?: string }>;
    latest_stable_version?: string;
  }>(
    "hex",
    name,
    "https://hex.pm",
    `/api/packages/${encodeURIComponent(name)}`,
    (data) =>
      data.latest_stable_version ??
      data.releases?.find((r) => r.version && !r.version.includes("-"))?.version ??
      data.releases?.[0]?.version,
    options,
  );
}

export async function fetchCocoaPodsLatest(
  name: string,
  options?: OutdatedFetchOptions,
): Promise<string | null> {
  return cachedJsonLookup<{ versions?: Array<{ name?: string }> }>(
    "cocoapods",
    name,
    "https://trunk.cocoapods.org",
    `/api/v1/pods/${encodeURIComponent(name)}`,
    (data) => {
      const versions = (data.versions ?? [])
        .map((v) => v.name)
        .filter((v): v is string => Boolean(v));
      return versions[versions.length - 1];
    },
    options,
  );
}

export async function fetchSwiftLatest(
  name: string,
  options?: OutdatedFetchOptions,
): Promise<string | null> {
  const stripped = name
    .replace(/^https?:\/\//i, "")
    .replace(/^github\.com\//i, "")
    .replace(/\.git$/i, "");
  const [owner, repo] = stripped.split("/", 2);
  if (!owner || !repo) return null;

  return cachedJsonLookup<Array<{ name?: string }>>(
    "swift",
    `${owner}/${repo}`,
    "https://api.github.com",
    `/repos/${owner}/${repo}/tags`,
    (tags) => {
      const tag = tags.find((t) => t.name && /^v?\d+\.\d+/.test(t.name))?.name ?? tags[0]?.name;
      return tag ? tag.replace(/^v/, "") : null;
    },
    options,
    {
      headers: {
        Accept: "application/vnd.github+json",
        "User-Agent": "poly-cli/0.6.2 (developer@ritualdev.in)",
      },
    },
  );
}

export async function fetchHackageLatest(
  name: string,
  options?: OutdatedFetchOptions,
): Promise<string | null> {
  return cachedJsonLookup<{ "normal-version"?: string[] }>(
    "hackage",
    name,
    "https://hackage.haskell.org",
    `/package/${encodeURIComponent(name)}/preferred.json`,
    (data) => (data["normal-version"] ?? [])[0],
    options,
  );
}

export async function fetchCranLatest(
  name: string,
  options?: OutdatedFetchOptions,
): Promise<string | null> {
  return cachedJsonLookup<{ Version?: string }>(
    "cran",
    name,
    "https://crandb.r-pkg.org",
    `/${encodeURIComponent(name)}`,
    (data) => data.Version,
    options,
  );
}

export async function fetchCpanLatest(
  name: string,
  options?: OutdatedFetchOptions,
): Promise<string | null> {
  const dist = name.replace(/::/g, "-");
  return cachedJsonLookup<{ version?: string }>(
    "cpan",
    dist,
    "https://fastapi.metacpan.org",
    `/v1/release/${encodeURIComponent(dist)}`,
    (data) => (data.version ? String(data.version).replace(/^v/, "") : null),
    options,
  );
}

export async function fetchLuaRocksLatest(
  name: string,
  options?: OutdatedFetchOptions,
): Promise<string | null> {
  return cachedJsonLookup<{ version?: string; versions?: Array<{ version?: string }> }>(
    "luarocks",
    name,
    "https://luarocks.org",
    `/modules/luarocks/${encodeURIComponent(name)}.json`,
    (data) => data.version ?? data.versions?.[0]?.version,
    options,
  );
}

export async function fetchNimbleLatest(
  name: string,
  options?: OutdatedFetchOptions,
): Promise<string | null> {
  return cachedJsonLookup<{ version?: string; versions?: string[] }>(
    "nimble",
    name,
    "https://nimble.directory",
    `/api/v1/packages/${encodeURIComponent(name)}.json`,
    (data) => data.version ?? data.versions?.[0],
    options,
  );
}

export async function fetchOpamLatest(
  name: string,
  options?: OutdatedFetchOptions,
): Promise<string | null> {
  return cachedTextLookup(
    "opam",
    name,
    "https://opam.ocaml.org",
    `/packages/${encodeURIComponent(name)}/`,
    (html) => {
      const prefix = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const versions = Array.from(
        html.matchAll(new RegExp(`${prefix}\\.([0-9][A-Za-z0-9._-]*)`, "g")),
      )
        .map((m) => m[1])
        .filter((v): v is string => Boolean(v));
      return versions[versions.length - 1];
    },
    options,
  );
}

export async function fetchDubLatest(
  name: string,
  options?: OutdatedFetchOptions,
): Promise<string | null> {
  return cachedTextLookup(
    "dub",
    name,
    "https://code.dlang.org",
    `/api/packages/${encodeURIComponent(name)}/latest`,
    (text) => text.replace(/^"+|"+$/g, "").trim(),
    options,
  );
}

export async function fetchShardsLatest(
  name: string,
  options?: OutdatedFetchOptions,
): Promise<string | null> {
  return cachedJsonLookup<{ latest_release?: { version?: string }; version?: string }>(
    "shards",
    name,
    "https://shardbox.org",
    `/api/shards/${encodeURIComponent(name)}`,
    (data) => data.latest_release?.version ?? data.version,
    options,
  );
}

export async function fetchHaxelibLatest(
  name: string,
  options?: OutdatedFetchOptions,
): Promise<string | null> {
  return cachedTextLookup(
    "haxelib",
    name,
    "https://lib.haxe.org",
    `/p/${encodeURIComponent(name)}/`,
    (html) => {
      const match =
        html.match(/class="version"[^>]*>([0-9]+\.[0-9]+(?:\.[0-9]+)?)</i) ??
        html.match(new RegExp(`/p/${name}/([0-9]+\\.[0-9]+(?:\\.[0-9]+)?)`, "i"));
      return match?.[1];
    },
    options,
  );
}

export async function fetchFpmLatest(
  name: string,
  options?: OutdatedFetchOptions,
): Promise<string | null> {
  return cachedJsonLookup<{ version?: string; latest?: string }>(
    "fpm",
    name,
    "https://fpm.fortran-lang.org",
    `/packages/${encodeURIComponent(name)}.json`,
    (data) => data.version ?? data.latest,
    options,
  );
}

export async function fetchZigLatest(
  name: string,
  options?: OutdatedFetchOptions,
): Promise<string | null> {
  return cachedJsonLookup<{ version?: string; latest_version?: string }>(
    "zig",
    name,
    "https://zigistry.dev",
    `/api/packages/${encodeURIComponent(name)}`,
    (data) => data.latest_version ?? data.version,
    options,
  );
}

export async function fetchClojarsLatest(
  name: string,
  options?: OutdatedFetchOptions,
): Promise<string | null> {
  const coord = name.includes("/") ? name : `${name}/${name}`;
  return cachedLatestLookup("clojars", coord, options, async () => {
    const [groupId, artifactId] = coord.split("/", 2);
    const res = await queryRegistry(
      "clojars",
      "https://clojars.org",
      `/api/artifacts/${encodeURIComponent(groupId)}/${encodeURIComponent(artifactId)}`,
      options,
    );
    if (res?.ok) {
      const data = (await res.json()) as { latest_release?: string; latest_version?: string };
      const latest = data.latest_release ?? data.latest_version ?? null;
      if (latest) return latest;
    }
    return fetchMavenLatest(`${groupId}:${artifactId}`, options);
  });
}

export async function fetchElmLatest(
  name: string,
  options?: OutdatedFetchOptions,
): Promise<string | null> {
  const [owner, pkg] = name.split("/", 2);
  if (!owner || !pkg) return null;

  return cachedJsonLookup<Record<string, unknown>>(
    "elm",
    name,
    "https://package.elm-lang.org",
    `/packages/${encodeURIComponent(owner)}/${encodeURIComponent(pkg)}/releases.json`,
    (data) =>
      Object.keys(data)
        .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
        .pop(),
    options,
  );
}

export async function fetchPursuitLatest(
  name: string,
  options?: OutdatedFetchOptions,
): Promise<string | null> {
  const pkgName = name.startsWith("purescript-") ? name : `purescript-${name}`;
  return cachedJsonLookup<unknown>(
    "pursuit",
    pkgName,
    "https://pursuit.purescript.org",
    `/packages/${encodeURIComponent(pkgName)}/available-versions`,
    (data) => {
      const versions = Array.isArray(data)
        ? data.map((item) => (Array.isArray(item) ? String(item[0] ?? "") : String(item ?? "")))
        : [];
      const clean = versions.filter(Boolean).map((v) => v.replace(/^v/, ""));
      return clean.sort((a, b) => a.localeCompare(b, undefined, { numeric: true })).pop();
    },
    options,
  );
}
