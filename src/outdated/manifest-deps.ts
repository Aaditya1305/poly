import fs from "node:fs";
import type { Ecosystem } from "../types.js";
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

export interface RawDependencyRef {
  name: string;
  version: string;
  ecosystem: Ecosystem;
  memberPath: string;
}

/**
 * Extracts raw dependency declarations from a manifest file for outdated scanning.
 */
export function extractDeclaredDependencies(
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

    default: {
      const extractors: Record<
        string,
        (
          p: string,
          c: string,
          eco: Ecosystem,
        ) => Array<{ name: string; version: string; ecosystem: Ecosystem }>
      > = {
        nuget: extractBackendMobileDependencies,
        composer: extractBackendMobileDependencies,
        gem: extractBackendMobileDependencies,
        pub: extractBackendMobileDependencies,
        maven: extractTier2ManifestDependencies,
        gradle: extractTier2ManifestDependencies,
        sbt: extractTier2ManifestDependencies,
        hex: extractTier2ManifestDependencies,
        rebar3: extractTier2ManifestDependencies,
        swift: extractTier2ManifestDependencies,
        cocoapods: extractTier2ManifestDependencies,
        carthage: extractTier2ManifestDependencies,
        hackage: extractLongTailDependencies,
        cran: extractLongTailDependencies,
        cpan: extractLongTailDependencies,
        luarocks: extractLongTailDependencies,
        vscode: extractPhase6Dependencies,
        openvsx: extractPhase6Dependencies,
        mcp: extractPhase6Dependencies,
        bioconductor: extractPhase6Dependencies,
        stackage: extractPhase6Dependencies,
        expo: extractPhase6Dependencies,
        nimble: extractPhase7Dependencies,
        opam: extractPhase7Dependencies,
        dub: extractPhase7Dependencies,
        shards: extractPhase7Dependencies,
        haxelib: extractPhase7Dependencies,
        fpm: extractPhase7Dependencies,
        zig: extractPhase7Dependencies,
        clojars: extractPhase7Dependencies,
        elm: extractPhase7Dependencies,
        pursuit: extractPhase7Dependencies,
        docker: extractPhase8Dependencies,
        terraform: extractPhase8Dependencies,
        helm: extractPhase8Dependencies,
        ansible: extractPhase8Dependencies,
        openupm: extractPhase8Dependencies,
        godot: extractPhase8Dependencies,
        bcr: extractPhase9Dependencies,
        nix: extractPhase9Dependencies,
        guix: extractPhase9Dependencies,
        homebrew: extractPhase10Dependencies,
        macports: extractPhase10Dependencies,
        scoop: extractPhase10Dependencies,
        winget: extractPhase10Dependencies,
        chocolatey: extractPhase10Dependencies,
        apt: extractPhase10Dependencies,
        dnf: extractPhase10Dependencies,
        pacman: extractPhase10Dependencies,
        apk: extractPhase10Dependencies,
      };
      const fn = extractors[ecosystem];
      if (fn) {
        for (const item of fn(manifestPath, content, ecosystem)) {
          if (item.version === "any" || item.version === "latest") continue;
          deps.push({
            name: item.name,
            version: item.version,
            ecosystem: item.ecosystem,
            memberPath,
          });
        }
      }
      break;
    }
  }

  return deps;
}
