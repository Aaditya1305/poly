import path from "node:path";
import type { Ecosystem } from "../types.js";
import { resolveWorkspaceMembers } from "../workspace/config.js";
import {
  fetchClojarsLatest,
  fetchCocoaPodsLatest,
  fetchComposerLatest,
  fetchCpanLatest,
  fetchCranLatest,
  fetchCratesLatest,
  fetchDubLatest,
  fetchElmLatest,
  fetchFpmLatest,
  fetchGemLatest,
  fetchGoLatest,
  fetchHackageLatest,
  fetchHaxelibLatest,
  fetchHexLatest,
  fetchLuaRocksLatest,
  fetchMavenLatest,
  fetchNimbleLatest,
  fetchNpmLatest,
  fetchNugetLatest,
  fetchOpamLatest,
  fetchPubLatest,
  fetchPursuitLatest,
  fetchPypiLatest,
  fetchShardsLatest,
  fetchSwiftLatest,
  fetchZigLatest,
} from "./fetchers/languages.js";
import {
  fetchAnsibleLatest,
  fetchApkLatest,
  fetchAptLatest,
  fetchBcrLatest,
  fetchBioconductorLatest,
  fetchChocolateyLatest,
  fetchDnfLatest,
  fetchDockerLatest,
  fetchExpoLatest,
  fetchGodotLatest,
  fetchGuixLatest,
  fetchHelmLatest,
  fetchHomebrewLatest,
  fetchMacPortsLatest,
  fetchMcpLatest,
  fetchNixLatest,
  fetchOpenUpmLatest,
  fetchOpenVsxLatest,
  fetchPacmanLatest,
  fetchScoopLatest,
  fetchStackageLatest,
  fetchTerraformLatest,
  fetchVsCodeLatest,
  fetchWingetLatest,
} from "./fetchers/platforms.js";
import { clearOutdatedRegistryCache, type OutdatedFetchOptions } from "./fetchers/shared.js";
import { extractDeclaredDependencies, type RawDependencyRef } from "./manifest-deps.js";
import { compareSemver } from "./semver.js";
import type { OutdatedDependency, OutdatedScanReport } from "./types.js";

export { clearOutdatedRegistryCache };

type LatestFetcher = (name: string, options?: OutdatedFetchOptions) => Promise<string | null>;

const FETCHER_TABLE: Partial<Record<Ecosystem, LatestFetcher>> = {
  npm: fetchNpmLatest,
  pypi: fetchPypiLatest,
  cargo: fetchCratesLatest,
  go: fetchGoLatest,
  nuget: fetchNugetLatest,
  composer: fetchComposerLatest,
  gem: fetchGemLatest,
  pub: fetchPubLatest,
  maven: fetchMavenLatest,
  gradle: fetchMavenLatest,
  sbt: fetchMavenLatest,
  hex: fetchHexLatest,
  rebar3: fetchHexLatest,
  gleam: fetchHexLatest,
  cocoapods: fetchCocoaPodsLatest,
  swift: fetchSwiftLatest,
  carthage: fetchSwiftLatest,
  hackage: fetchHackageLatest,
  cran: fetchCranLatest,
  cpan: fetchCpanLatest,
  luarocks: fetchLuaRocksLatest,
  vscode: fetchVsCodeLatest,
  openvsx: fetchOpenVsxLatest,
  mcp: fetchMcpLatest,
  bioconductor: fetchBioconductorLatest,
  stackage: fetchStackageLatest,
  expo: fetchExpoLatest,
  nimble: fetchNimbleLatest,
  opam: fetchOpamLatest,
  dub: fetchDubLatest,
  shards: fetchShardsLatest,
  haxelib: fetchHaxelibLatest,
  fpm: fetchFpmLatest,
  zig: fetchZigLatest,
  clojars: fetchClojarsLatest,
  elm: fetchElmLatest,
  pursuit: fetchPursuitLatest,
  docker: fetchDockerLatest,
  terraform: fetchTerraformLatest,
  helm: fetchHelmLatest,
  ansible: fetchAnsibleLatest,
  openupm: fetchOpenUpmLatest,
  godot: fetchGodotLatest,
  bcr: fetchBcrLatest,
  nix: fetchNixLatest,
  guix: fetchGuixLatest,
  homebrew: fetchHomebrewLatest,
  macports: fetchMacPortsLatest,
  scoop: fetchScoopLatest,
  winget: fetchWingetLatest,
  chocolatey: fetchChocolateyLatest,
  apt: fetchAptLatest,
  dnf: fetchDnfLatest,
  pacman: fetchPacmanLatest,
  apk: fetchApkLatest,
};

/**
 * Dispatches to unified registry fetcher based on ecosystem, honoring private mirrors and air-gap policy.
 */
export async function fetchLatestVersion(
  name: string,
  ecosystem: Ecosystem,
  options?: OutdatedFetchOptions,
): Promise<string | null> {
  const fetcher = FETCHER_TABLE[ecosystem];
  return fetcher ? fetcher(name, options) : null;
}

/**
 * Scans all workspace members concurrently and identifies outdated dependencies across ecosystems.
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
    const latest = await fetchLatestVersion(item.name, item.ecosystem, { workspaceDir });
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
