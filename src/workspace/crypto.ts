import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { findMatchingBraceEnd, parseZigZonDependencies } from "../engines/mutators/phase7.js";
import { parseOciImageRef, parseTerraformLockHcl } from "../engines/mutators/phase8.js";
import { parseFlakeLock } from "../engines/mutators/phase9.js";
import type { Ecosystem } from "../types.js";

export interface ParsedManifestDep {
  name: string;
  version: string;
  ecosystem: Ecosystem;
}

/**
 * Extracts dependency name/version pairs for Phase 2 backend & mobile ecosystems
 * (NuGet/Paket, Composer, RubyGems/Bundler, Dart/Flutter Pub).
 */
export function extractBackendMobileDependencies(
  manifestPath: string,
  content: string,
  ecosystem: Ecosystem,
): ParsedManifestDep[] {
  const deps: ParsedManifestDep[] = [];
  const fileName = path.basename(manifestPath);

  if (ecosystem === "nuget") {
    if (/\.(cs|fs|vb)proj$/i.test(fileName)) {
      const refTags = content.match(/<PackageReference\b[^>]*>/gi) ?? [];
      for (const tag of refTags) {
        const inc = tag.match(/\bInclude=["']([^"']+)["']/i)?.[1];
        const ver = tag.match(/\bVersion=["']([^"']+)["']/i)?.[1];
        if (inc) {
          deps.push({ name: inc.trim(), version: (ver || "latest").trim(), ecosystem: "nuget" });
        }
      }
    } else if (fileName === "paket.dependencies") {
      for (const line of content.split("\n")) {
        const match = line.trim().match(/^nuget\s+([^\s]+)(?:\s+(.+))?$/i);
        if (match) {
          deps.push({
            name: match[1].trim(),
            version: (match[2] || "latest").trim(),
            ecosystem: "nuget",
          });
        }
      }
    }
  } else if (ecosystem === "composer" && fileName === "composer.json") {
    try {
      const json = JSON.parse(content) as {
        require?: Record<string, string>;
        "require-dev"?: Record<string, string>;
      };
      for (const section of [json.require, json["require-dev"]]) {
        if (!section) continue;
        for (const [name, ver] of Object.entries(section)) {
          if (name === "php" || name === "composer-plugin-api" || /^(ext|lib)-/i.test(name)) {
            continue;
          }
          deps.push({ name, version: String(ver), ecosystem: "composer" });
        }
      }
    } catch {
      // Ignore malformed JSON
    }
  } else if (ecosystem === "gem") {
    for (const line of content.split("\n")) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) continue;
      const gemMatch =
        fileName === "Gemfile"
          ? trimmed.match(/^gem\s+["']([^"']+)["'](?:\s*,\s*["']([^"']+)["'])?/)
          : trimmed.match(
              /\.add_(?:runtime_|development_)?dependency\s*\(?\s*["']([^"']+)["'](?:\s*,\s*["']([^"']+)["'])?/,
            );
      if (gemMatch) {
        deps.push({
          name: gemMatch[1],
          version: (gemMatch[2] || "latest").trim(),
          ecosystem: "gem",
        });
      }
    }
  } else if (ecosystem === "pub" && fileName === "pubspec.yaml") {
    let inDeps = false;
    for (const rawLine of content.split("\n")) {
      const trimmed = rawLine.trim();
      if (!trimmed || trimmed.startsWith("#")) continue;
      const indent = rawLine.search(/\S|$/);
      if (indent === 0) {
        inDeps = trimmed === "dependencies:" || trimmed === "dev_dependencies:";
        continue;
      }
      if (!inDeps || indent !== 2) continue;
      if (trimmed.startsWith("flutter:") || trimmed.startsWith("sdk:")) continue;
      const depMatch = trimmed.match(/^([a-zA-Z0-9_]+)\s*:\s*([^\s#]+)?/);
      if (depMatch && depMatch[1] !== "flutter" && depMatch[1] !== "flutter_test") {
        const ver = depMatch[2]?.replace(/["']/g, "") || "any";
        deps.push({ name: depMatch[1], version: ver, ecosystem: "pub" });
      }
    }
  }

  return deps;
}

/**
 * Computes a standardized SHA-256 digest of a file.
 */
export function computeFileHash(filePath: string): string {
  if (!fs.existsSync(filePath)) {
    return "";
  }
  const content = fs.readFileSync(filePath);
  const hash = crypto.createHash("sha256").update(content).digest("hex");
  return `sha256:${hash}`;
}

/**
 * Extracts top-level direct dependencies from native manifest files.
 */
export function extractDirectDependencies(manifestPath: string, ecosystem: Ecosystem): string[] {
  if (!fs.existsSync(manifestPath)) {
    return [];
  }

  const content = fs.readFileSync(manifestPath, "utf-8");
  const deps: string[] = [];

  switch (ecosystem) {
    case "npm": {
      try {
        const json = JSON.parse(content);
        if (json.dependencies) {
          for (const [name, ver] of Object.entries(json.dependencies)) {
            deps.push(`npm:${name}@${ver}`);
          }
        }
        if (json.devDependencies) {
          for (const [name, ver] of Object.entries(json.devDependencies)) {
            deps.push(`npm:${name}@${ver}`);
          }
        }
      } catch {
        // Ignore JSON parse errors in malformed manifests
      }
      break;
    }

    case "jsr": {
      // Parse deno.json / deno.jsonc imports map (jsr:@std/path@^1.0.0, npm:zod@^3.22.0)
      try {
        const cleanJson = content.replace(/^\s*\/\/.*$/gm, "");
        const parsed = JSON.parse(cleanJson) as { imports?: Record<string, string> };
        for (const target of Object.values(parsed.imports ?? {})) {
          if (
            typeof target === "string" &&
            (target.startsWith("jsr:") || target.startsWith("npm:"))
          ) {
            deps.push(target);
          }
        }
      } catch {
        // Ignore malformed deno.json/jsonc
      }
      break;
    }

    case "pypi": {
      const fileName = path.basename(manifestPath);
      const lines = content.split("\n");

      if (fileName === "Pipfile") {
        let inPackages = false;
        for (const line of lines) {
          const trimmed = line.trim();
          if (trimmed === "[packages]" || trimmed === "[dev-packages]") {
            inPackages = true;
            continue;
          }
          if (trimmed.startsWith("[")) {
            inPackages = false;
            continue;
          }
          if (inPackages && trimmed && !trimmed.startsWith("#")) {
            const eqIdx = trimmed.indexOf("=");
            if (eqIdx !== -1) {
              const name = trimmed.substring(0, eqIdx).trim().replace(/["']/g, "");
              const rawVer = trimmed
                .substring(eqIdx + 1)
                .trim()
                .replace(/["']/g, "");
              if (name) {
                deps.push(rawVer && rawVer !== "*" ? `pypi:${name}${rawVer}` : `pypi:${name}`);
              }
            }
          }
        }
        break;
      }

      // Parse dependencies = [ "fastapi>=0.110.0", ... ] in pyproject.toml or requirements.txt
      let inDepsSection = false;

      for (const line of lines) {
        const trimmed = line.trim();
        if (trimmed.startsWith("dependencies = [")) {
          inDepsSection = true;
          continue;
        }
        if (inDepsSection) {
          if (trimmed.startsWith("]")) {
            inDepsSection = false;
            continue;
          }
          const clean = trimmed.replace(/[",]/g, "").trim();
          if (clean && !clean.startsWith("#")) {
            deps.push(`pypi:${clean}`);
          }
        } else if (fileName === "requirements.txt" && trimmed && !trimmed.startsWith("#")) {
          deps.push(`pypi:${trimmed}`);
        }
      }
      break;
    }

    case "conda": {
      // Parse environment.yml dependencies: (- numpy=1.26.4, nested pip: items)
      const lines = content.split("\n");
      let inDeps = false;
      let inPip = false;

      for (const rawLine of lines) {
        const trimmed = rawLine.trim();
        if (!trimmed || trimmed.startsWith("#")) continue;

        if (trimmed === "dependencies:") {
          inDeps = true;
          inPip = false;
          continue;
        }
        if (
          inDeps &&
          !rawLine.startsWith(" ") &&
          !rawLine.startsWith("-") &&
          trimmed.endsWith(":")
        ) {
          inDeps = false;
          inPip = false;
          continue;
        }
        if (!inDeps) continue;

        if (trimmed === "- pip:" || trimmed === "pip:") {
          inPip = true;
          continue;
        }
        if (trimmed.startsWith("- ")) {
          const item = trimmed.slice(2).trim().replace(/["']/g, "");
          if (!item) continue;
          const indent = rawLine.search(/\S|$/);
          if (inPip && indent >= 4) {
            deps.push(`pypi:${item}`);
          } else {
            inPip = false;
            deps.push(`conda:${item}`);
          }
        }
      }
      break;
    }

    case "cargo": {
      // Parse [dependencies] section in Cargo.toml
      const lines = content.split("\n");
      let inDeps = false;

      for (const line of lines) {
        const trimmed = line.trim();
        if (trimmed === "[dependencies]") {
          inDeps = true;
          continue;
        }
        if (inDeps) {
          if (trimmed.startsWith("[")) {
            inDeps = false;
            continue;
          }
          const eqIdx = trimmed.indexOf("=");
          if (eqIdx !== -1) {
            const name = trimmed.substring(0, eqIdx).trim();
            const val = trimmed
              .substring(eqIdx + 1)
              .trim()
              .replace(/"/g, "");
            deps.push(`cargo:${name}@${val}`);
          }
        }
      }
      break;
    }

    case "go": {
      // Parse require (...) block in go.mod
      const lines = content.split("\n");
      let inRequire = false;

      for (const line of lines) {
        const trimmed = line.trim();
        if (trimmed.startsWith("require (")) {
          inRequire = true;
          continue;
        }
        if (inRequire) {
          if (trimmed.startsWith(")")) {
            inRequire = false;
            continue;
          }
          const parts = trimmed.split(/\s+/);
          if (parts.length >= 2) {
            deps.push(`go:${parts[0]}@${parts[1]}`);
          }
        } else if (trimmed.startsWith("require ") && !trimmed.includes("(")) {
          const parts = trimmed.substring(8).trim().split(/\s+/);
          if (parts.length >= 2) {
            deps.push(`go:${parts[0]}@${parts[1]}`);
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
        deps.push(`${item.ecosystem}:${item.name}@${item.version}`);
      }
      break;
    }
    case "conan":
    case "vcpkg":
    case "meson":
    case "julia": {
      for (const item of extractCppJuliaDependencies(manifestPath, content, ecosystem)) {
        deps.push(`${item.ecosystem}:${item.name}@${item.version}`);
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
        deps.push(`${item.ecosystem}:${item.name}@${item.version}`);
      }
      break;
    }
    case "hackage":
    case "cran":
    case "cpan":
    case "luarocks": {
      for (const item of extractLongTailDependencies(manifestPath, content, ecosystem)) {
        deps.push(`${item.ecosystem}:${item.name}@${item.version}`);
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
        deps.push(`${item.ecosystem}:${item.name}@${item.version}`);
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
        deps.push(`${item.ecosystem}:${item.name}@${item.version}`);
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
        deps.push(`${item.ecosystem}:${item.name}@${item.version}`);
      }
      break;
    }
    case "bcr":
    case "nix":
    case "guix": {
      for (const item of extractPhase9Dependencies(manifestPath, content, ecosystem)) {
        deps.push(`${item.ecosystem}:${item.name}@${item.version}`);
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
        deps.push(`${item.ecosystem}:${item.name}@${item.version}`);
      }
      break;
    }
  }

  return deps.sort();
}

function parseGradleCatalogContent(catalogContent: string, deps: ParsedManifestDep[]): void {
  const versions = new Map<string, string>();
  let section = "";
  const rawLibraries: string[] = [];

  for (const rawLine of catalogContent.split(/\r?\n/)) {
    const line = rawLine.replace(/#.*$/, "").trim();
    if (!line) continue;
    const sec = line.match(/^\[([^\]]+)\]$/);
    if (sec) {
      section = sec[1]?.trim() ?? "";
      continue;
    }
    if (section === "versions") {
      const kv = line.match(/^([a-zA-Z0-9_.-]+)\s*=\s*["']([^"']+)["']/);
      if (kv?.[1] && kv[2]) versions.set(kv[1], kv[2].trim());
    } else if (section === "libraries") {
      rawLibraries.push(line);
    }
  }

  for (const line of rawLibraries) {
    const moduleMatch = line.match(/\bmodule\s*=\s*["']([^"':]+):([^"']+)["']/);
    const groupMatch = line.match(/\bgroup\s*=\s*["']([^"']+)["']/);
    const nameMatch = line.match(/\bname\s*=\s*["']([^"']+)["']/);
    const groupId = moduleMatch?.[1] ?? groupMatch?.[1];
    const artifactId = moduleMatch?.[2] ?? nameMatch?.[1];
    if (!groupId || !artifactId) continue;

    const refMatch = line.match(/\bversion\.ref\s*=\s*["']([^"']+)["']/);
    const directVerMatch = line.match(/\bversion\s*=\s*["']([^"']+)["']/);
    const version = (refMatch?.[1] ? versions.get(refMatch[1]) : directVerMatch?.[1]) ?? "latest";
    deps.push({ ecosystem: "gradle", name: `${groupId}:${artifactId}`, version });
  }
}

/**
 * Extracts dependency name/version pairs for Phase 4 Tier 2 ecosystems
 * (Maven/Ivy, Gradle/Version Catalog, sbt, Mix/Hex, Rebar3, SPM, CocoaPods, Carthage).
 */
export function extractTier2ManifestDependencies(
  manifestPath: string,
  content: string,
  ecosystem: Ecosystem,
): ParsedManifestDep[] {
  const deps: ParsedManifestDep[] = [];
  const fileName = path.basename(manifestPath);

  if (ecosystem === "maven") {
    if (fileName === "ivy.xml") {
      for (const m of content.matchAll(
        /<dependency\b[^>]*org=["']([^"']+)["'][^>]*name=["']([^"']+)["'](?:\s+[^>]*rev=["']([^"']+)["'])?/gi,
      )) {
        if (m[1] && m[2]) {
          deps.push({
            ecosystem: "maven",
            name: `${m[1].trim()}:${m[2].trim()}`,
            version: (m[3] || "latest").trim(),
          });
        }
      }
      return deps;
    }
    for (const block of content.matchAll(/<dependency>([\s\S]*?)<\/dependency>/gi)) {
      const inner = block[1] ?? "";
      const g = inner.match(/<groupId>\s*([^<\s]+)\s*<\/groupId>/i)?.[1];
      const a = inner.match(/<artifactId>\s*([^<\s]+)\s*<\/artifactId>/i)?.[1];
      const v = inner.match(/<version>\s*([^<\s]+)\s*<\/version>/i)?.[1];
      if (g && a) {
        deps.push({ ecosystem: "maven", name: `${g}:${a}`, version: v || "latest" });
      }
    }
    return deps;
  }

  if (ecosystem === "gradle") {
    if (fileName === "libs.versions.toml") {
      parseGradleCatalogContent(content, deps);
      return deps;
    }
    for (const m of content.matchAll(
      /\b(?:implementation|api|testImplementation|compileOnly|runtimeOnly)\s*\(?\s*["']([^"':\s]+):([^"':\s]+)(?::([^"'\s]+))?["']/g,
    )) {
      if (m[1] && m[2]) {
        deps.push({
          ecosystem: "gradle",
          name: `${m[1]}:${m[2]}`,
          version: m[3] || "latest",
        });
      }
    }
    const siblingCatalog = path.join(path.dirname(manifestPath), "gradle", "libs.versions.toml");
    if (fs.existsSync(siblingCatalog)) {
      parseGradleCatalogContent(fs.readFileSync(siblingCatalog, "utf-8"), deps);
    }
    return deps;
  }

  if (ecosystem === "sbt") {
    for (const m of content.matchAll(
      /["']([^"']+)["']\s*%{1,2}\s*["']([^"']+)["']\s*%\s*["']([^"']+)["']/g,
    )) {
      if (m[1] && m[2]) {
        deps.push({ ecosystem: "sbt", name: `${m[1]}:${m[2]}`, version: m[3] || "latest" });
      }
    }
    return deps;
  }

  if (ecosystem === "hex") {
    for (const m of content.matchAll(/\{:([a-zA-Z0-9_]+),\s*["']([^"']+)["']/g)) {
      if (m[1]) {
        deps.push({
          ecosystem: "hex",
          name: m[1],
          version: m[2]?.replace(/^[~>=<\s]+/, "").trim() || "latest",
        });
      }
    }
    return deps;
  }

  if (ecosystem === "rebar3") {
    const block = content.match(/\{deps,\s*\[([\s\S]*?)\]\}\s*\./);
    const body = block?.[1] ?? content;
    for (const m of body.matchAll(/\{([a-zA-Z0-9_]+),\s*["']([^"']+)["']\}/g)) {
      if (m[1]) {
        deps.push({ ecosystem: "rebar3", name: m[1], version: m[2]?.trim() || "latest" });
      }
    }
    return deps;
  }

  if (ecosystem === "swift") {
    for (const m of content.matchAll(
      /\.package\(\s*url:\s*["']([^"']+)["'](?:\s*,\s*(?:from|exact)\s*:\s*["']([^"']+)["'])?/g,
    )) {
      if (m[1]) {
        const canonical = m[1].replace(/^https?:\/\//i, "").replace(/\.git$/i, "");
        deps.push({
          ecosystem: "swift",
          name: canonical,
          version: m[2]?.trim() || "latest",
        });
      }
    }
    return deps;
  }

  if (ecosystem === "cocoapods") {
    for (const rawLine of content.split(/\r?\n/)) {
      const m = rawLine.trim().match(/^pod\s+["']([^"']+)["'](?:\s*,\s*["']([^"']+)["'])?/);
      if (m?.[1]) {
        deps.push({
          ecosystem: "cocoapods",
          name: m[1],
          version: m[2]?.replace(/^[~>=<\s]+/, "").trim() || "latest",
        });
      }
    }
    return deps;
  }

  if (ecosystem === "carthage") {
    for (const rawLine of content.split(/\r?\n/)) {
      const m = rawLine
        .trim()
        .match(/^(?:github|git|binary)\s+["']([^"']+)["'](?:\s+(?:~>|==|>=)\s*([^\s#]+))?/);
      if (m?.[1]) {
        deps.push({
          ecosystem: "carthage",
          name: m[1],
          version: m[2]?.trim() || "latest",
        });
      }
    }
    return deps;
  }

  return deps;
}

function extractCppJuliaDependencies(
  manifestPath: string,
  content: string,
  ecosystem: string,
): Array<{ ecosystem: string; name: string; version: string }> {
  const results: Array<{ ecosystem: string; name: string; version: string }> = [];
  const lowerPath = manifestPath.toLowerCase();

  if (ecosystem === "conan") {
    if (lowerPath.endsWith(".txt")) {
      let inRequires = false;
      for (const rawLine of content.split(/\r?\n/)) {
        const line = rawLine.trim();
        if (!line || line.startsWith("#")) continue;
        if (line.startsWith("[")) {
          inRequires = line === "[requires]" || line === "[tool_requires]";
          continue;
        }
        if (inRequires) {
          const ref = line.split("@")[0]?.trim() ?? "";
          const slashIdx = ref.indexOf("/");
          if (slashIdx > 0) {
            const name = ref.slice(0, slashIdx).trim();
            const version = ref.slice(slashIdx + 1).trim() || "*";
            if (name) results.push({ ecosystem, name, version });
          }
        }
      }
    } else if (lowerPath.endsWith(".py")) {
      const matches = content.matchAll(/["']([A-Za-z0-9_.+-]+)\/([^"'@\s]+)(?:@[^"']*)?["']/g);
      for (const m of matches) {
        if (m[1] && m[2]) {
          results.push({ ecosystem, name: m[1], version: m[2] });
        }
      }
    }
    return results;
  }

  if (ecosystem === "vcpkg") {
    try {
      const parsed = JSON.parse(content) as {
        dependencies?: Array<string | { name?: string; "version>="?: string }>;
      };
      for (const dep of parsed.dependencies ?? []) {
        if (typeof dep === "string") {
          if (dep.trim()) results.push({ ecosystem, name: dep.trim(), version: "*" });
        } else if (
          dep &&
          typeof dep === "object" &&
          typeof dep.name === "string" &&
          dep.name.trim()
        ) {
          results.push({
            ecosystem,
            name: dep.name.trim(),
            version: dep["version>="]?.trim() || "*",
          });
        }
      }
    } catch {
      // Ignore malformed vcpkg.json during lockfile hashing
    }
    return results;
  }

  if (ecosystem === "meson") {
    const seen = new Set<string>();
    const matches = content.matchAll(/\b(?:dependency|subproject)\(\s*["']([^"']+)["']/g);
    for (const m of matches) {
      const name = m[1]?.trim();
      if (name && !seen.has(name)) {
        seen.add(name);
        results.push({ ecosystem, name, version: "*" });
      }
    }
    return results;
  }

  // Julia Project.toml: parse [deps] UUID entries and optional [compat] version constraints
  const compatVersions = new Map<string, string>();
  let section = "";
  const depNames: string[] = [];
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.replace(/#.*$/, "").trim();
    if (!line) continue;
    const secMatch = line.match(/^\[([^\]]+)\]$/);
    if (secMatch) {
      section = secMatch[1]?.trim() ?? "";
      continue;
    }
    if (section === "deps") {
      const kv = line.match(/^([A-Za-z0-9_]+)\s*=\s*"([^"]+)"/);
      if (kv?.[1]) depNames.push(kv[1]);
    } else if (section === "compat") {
      const kv = line.match(/^([A-Za-z0-9_]+)\s*=\s*"([^"]+)"/);
      if (kv?.[1] && kv[2]) compatVersions.set(kv[1], kv[2].trim());
    }
  }
  for (const name of depNames) {
    results.push({ ecosystem, name, version: compatVersions.get(name) ?? "*" });
  }
  return results;
}

/**
 * Extracts dependency name/version pairs for Phase 5 long-tail ecosystems
 * (Haskell Cabal/Stack, R DESCRIPTION/renv.lock, Perl cpanfile, Lua .rockspec).
 */
export function extractLongTailDependencies(
  manifestPath: string,
  content: string,
  ecosystem: Ecosystem,
): ParsedManifestDep[] {
  const deps: ParsedManifestDep[] = [];
  const fileName = path.basename(manifestPath).toLowerCase();

  if (ecosystem === "hackage") {
    if (fileName.endsWith(".cabal")) {
      let inBuildDeps = false;
      for (const rawLine of content.split(/\r?\n/)) {
        const cleaned = rawLine.replace(/--.*$/, "");
        if (/^\s*build-depends\s*:/i.test(cleaned)) {
          inBuildDeps = true;
          const after = cleaned.split(":").slice(1).join(":");
          for (const part of after.split(",")) {
            const m = part
              .trim()
              .match(/^([A-Za-z0-9-]+)(?:\s+(?:==|>=|<=|\^>=|>|<)\s*([0-9.]+))?/);
            if (m?.[1] && m[1] !== "base") {
              deps.push({ ecosystem: "hackage", name: m[1], version: m[2] || "latest" });
            }
          }
          continue;
        }
        if (inBuildDeps) {
          if (/^\S/.test(cleaned) || /^\s*[A-Za-z0-9-]+\s*:/.test(cleaned)) {
            inBuildDeps = false;
            continue;
          }
          for (const part of cleaned.split(",")) {
            const m = part
              .trim()
              .match(/^([A-Za-z0-9-]+)(?:\s+(?:==|>=|<=|\^>=|>|<)\s*([0-9.]+))?/);
            if (m?.[1] && m[1] !== "base") {
              deps.push({ ecosystem: "hackage", name: m[1], version: m[2] || "latest" });
            }
          }
        }
      }
    } else if (fileName === "package.yaml") {
      let inDeps = false;
      for (const rawLine of content.split(/\r?\n/)) {
        const trimmed = rawLine.trim();
        if (!trimmed || trimmed.startsWith("#")) continue;
        if (trimmed === "dependencies:") {
          inDeps = true;
          continue;
        }
        if (inDeps && !rawLine.startsWith(" ") && !trimmed.startsWith("-")) {
          inDeps = false;
          continue;
        }
        if (inDeps && trimmed.startsWith("-")) {
          const item = trimmed.slice(1).trim();
          const m = item.match(/^([A-Za-z0-9-]+)(?:\s+(?:==|>=|<=|\^>=|>|<)\s*([0-9.]+))?/);
          if (m?.[1] && m[1] !== "base") {
            deps.push({ ecosystem: "hackage", name: m[1], version: m[2] || "latest" });
          }
        }
      }
    }
    return deps;
  }

  if (ecosystem === "cran") {
    if (fileName === "renv.lock") {
      try {
        const json = JSON.parse(content) as {
          Packages?: Record<string, { Package?: string; Version?: string }>;
        };
        for (const [key, pkg] of Object.entries(json.Packages ?? {})) {
          deps.push({
            ecosystem: "cran",
            name: pkg.Package ?? key,
            version: pkg.Version ?? "latest",
          });
        }
      } catch {
        // Ignore malformed renv.lock
      }
      return deps;
    }

    let inField = false;
    for (const rawLine of content.split(/\r?\n/)) {
      if (/^(?:Imports|Depends|Suggests)\s*:/i.test(rawLine)) {
        inField = true;
        const after = rawLine.split(":").slice(1).join(":");
        for (const entry of after.split(",")) {
          const m = entry.trim().match(/^([A-Za-z0-9.]+)(?:\s*\((?:>=|==)\s*([^)]+)\))?/);
          if (m?.[1] && m[1] !== "R") {
            deps.push({ ecosystem: "cran", name: m[1], version: m[2]?.trim() || "latest" });
          }
        }
        continue;
      }
      if (inField) {
        if (/^\S/.test(rawLine)) {
          inField = false;
          continue;
        }
        for (const entry of rawLine.split(",")) {
          const m = entry.trim().match(/^([A-Za-z0-9.]+)(?:\s*\((?:>=|==)\s*([^)]+)\))?/);
          if (m?.[1] && m[1] !== "R") {
            deps.push({ ecosystem: "cran", name: m[1], version: m[2]?.trim() || "latest" });
          }
        }
      }
    }
    return deps;
  }

  if (ecosystem === "cpan") {
    for (const m of content.matchAll(
      /\brequires\s+["']([A-Za-z0-9_:]+)["'](?:\s*,\s*["'](?:[><=~!\s]*)?([^"']+)["'])?/g,
    )) {
      if (m[1]) {
        deps.push({
          ecosystem: "cpan",
          name: m[1],
          version: m[2]?.replace(/^[><=~\s]+/, "").trim() || "latest",
        });
      }
    }
    return deps;
  }

  if (ecosystem === "luarocks") {
    const depBlock = content.match(/\bdependencies\s*=\s*\{([\s\S]*?)\}/);
    const inner = depBlock?.[1] ?? "";
    for (const m of inner.matchAll(
      /["']([A-Za-z0-9_.-]+)(?:\s*(?:>=|==|~>|<=|>|<)\s*([^"']+))?["']/g,
    )) {
      if (m[1] && m[1].toLowerCase() !== "lua") {
        deps.push({
          ecosystem: "luarocks",
          name: m[1],
          version: m[2]?.trim() || "latest",
        });
      }
    }
    return deps;
  }

  return deps;
}

/**
 * Extracts dependency declarations for Phase 6 ecosystems
 * (vscode/openvsx extensions.json, mcp server.json/.mcp.json/mcp_config.json,
 * bioconductor DESCRIPTION/renv.lock, stackage stack.yaml, expo app.json/app.config.json).
 */
export function extractPhase6Dependencies(
  manifestPath: string,
  content: string,
  ecosystem: Ecosystem,
): ParsedManifestDep[] {
  const deps: ParsedManifestDep[] = [];
  const fileName = path.basename(manifestPath).toLowerCase();

  if (ecosystem === "vscode" || ecosystem === "openvsx") {
    try {
      const json = JSON.parse(content) as { recommendations?: unknown[] };
      for (const entry of json.recommendations ?? []) {
        if (typeof entry === "string" && entry.trim()) {
          const [rawId, ver] = entry.trim().split("@", 2);
          deps.push({ ecosystem, name: rawId, version: ver || "latest" });
        }
      }
    } catch {
      // Ignore malformed extensions.json
    }
    return deps;
  }

  if (ecosystem === "mcp") {
    try {
      const json = JSON.parse(content) as {
        packages?: Array<{ identifier?: string; version?: string }>;
        mcpServers?: Record<string, { args?: unknown[]; command?: string }>;
      };
      if (fileName === "server.json" || Array.isArray(json.packages)) {
        for (const pkg of json.packages ?? []) {
          if (pkg.identifier) {
            deps.push({
              ecosystem: "mcp",
              name: pkg.identifier,
              version: pkg.version || "latest",
            });
          }
        }
      }
      if (json.mcpServers && typeof json.mcpServers === "object") {
        for (const [serverKey, cfg] of Object.entries(json.mcpServers)) {
          const args = Array.isArray(cfg?.args) ? cfg.args.map(String) : [];
          const pkgArg = args.find((a) => !a.startsWith("-"));
          const atIdx = pkgArg ? pkgArg.lastIndexOf("@") : -1;
          const ver = pkgArg && atIdx > 0 ? pkgArg.slice(atIdx + 1) : "latest";
          const name = pkgArg && atIdx > 0 ? pkgArg.slice(0, atIdx) : pkgArg || serverKey;
          deps.push({ ecosystem: "mcp", name, version: ver });
        }
      }
    } catch {
      // Ignore malformed MCP manifest
    }
    return deps;
  }

  if (ecosystem === "bioconductor") {
    return extractLongTailDependencies(manifestPath, content, "cran").map((d) => ({
      ...d,
      ecosystem: "bioconductor",
    }));
  }

  if (ecosystem === "stackage") {
    let inExtraDeps = false;
    for (const rawLine of content.split(/\r?\n/)) {
      const trimmed = rawLine.trim();
      if (!trimmed || trimmed.startsWith("#")) continue;
      const resolverMatch = trimmed.match(/^resolver\s*:\s*([A-Za-z0-9._-]+)$/);
      if (resolverMatch?.[1]) {
        deps.push({ ecosystem: "stackage", name: resolverMatch[1], version: resolverMatch[1] });
        inExtraDeps = false;
        continue;
      }
      if (trimmed === "extra-deps:") {
        inExtraDeps = true;
        continue;
      }
      if (inExtraDeps && !rawLine.startsWith(" ") && !trimmed.startsWith("-")) {
        inExtraDeps = false;
        continue;
      }
      if (inExtraDeps && trimmed.startsWith("-")) {
        const entry = trimmed
          .slice(1)
          .trim()
          .replace(/@sha256:.*$/, "");
        const m = entry.match(/^([A-Za-z0-9-]+?)(?:-([0-9][A-Za-z0-9.]*))?$/);
        if (m?.[1]) {
          deps.push({ ecosystem: "stackage", name: m[1], version: m[2] || "latest" });
        }
      }
    }
    return deps;
  }

  if (ecosystem === "expo") {
    try {
      const json = JSON.parse(content) as {
        expo?: { sdkVersion?: string; plugins?: unknown[] };
        sdkVersion?: string;
        plugins?: unknown[];
      };
      const root = json.expo ?? json;
      if (root.sdkVersion) {
        deps.push({ ecosystem: "expo", name: "expo", version: String(root.sdkVersion) });
      }
      for (const entry of root.plugins ?? []) {
        const name =
          typeof entry === "string"
            ? entry
            : Array.isArray(entry) && typeof entry[0] === "string"
              ? entry[0]
              : undefined;
        if (name) {
          deps.push({ ecosystem: "expo", name, version: "latest" });
        }
      }
    } catch {
      // Ignore malformed Expo config
    }
    return deps;
  }

  return deps;
}

/**
 * Extracts dependency name/version pairs for Phase 7 languages & compilers
 * (nimble, opam, dub, shards, haxelib, fpm, zig, clojars, elm, pursuit).
 */
export function extractPhase7Dependencies(
  manifestPath: string,
  content: string,
  ecosystem: Ecosystem,
): ParsedManifestDep[] {
  const deps: ParsedManifestDep[] = [];
  const fileName = path.basename(manifestPath).toLowerCase();

  if (ecosystem === "nimble") {
    for (const m of content.matchAll(/^\s*requires\s+(.+)$/gm)) {
      const line = m[1] ?? "";
      for (const item of line.matchAll(
        /["']([A-Za-z0-9_.-]+)(?:\s*(?:>=|<=|==|~=|#)?\s*([^"']+))?["']/g,
      )) {
        if (item[1] && item[1].toLowerCase() !== "nim") {
          deps.push({
            ecosystem: "nimble",
            name: item[1],
            version: item[2]?.replace(/^[>=<~\s]+/, "").trim() || "latest",
          });
        }
      }
    }
    return deps;
  }

  if (ecosystem === "opam") {
    const depBlock = content.match(/\bdepends\s*:\s*\[([\s\S]*?)\]/);
    const inner = depBlock?.[1] ?? "";
    for (const m of inner.matchAll(
      /"([A-Za-z0-9_.-]+)"(?:\s*\{[^}]*(?:>=|==|=)\s*"([^"]+)"[^}]*\})?/g,
    )) {
      if (m[1] && m[1] !== "ocaml" && m[1] !== "dune") {
        deps.push({ ecosystem: "opam", name: m[1], version: m[2] || "latest" });
      }
    }
    return deps;
  }

  if (ecosystem === "dub") {
    if (fileName.endsWith(".sdl")) {
      for (const m of content.matchAll(/^\s*dependency\s+"([^"]+)"(?:\s+version="([^"]+)")?/gm)) {
        if (m[1]) {
          deps.push({
            ecosystem: "dub",
            name: m[1],
            version: m[2]?.replace(/^[~>=<\s]+/, "").trim() || "latest",
          });
        }
      }
      return deps;
    }
    try {
      const json = JSON.parse(content) as { dependencies?: Record<string, unknown> };
      for (const [name, raw] of Object.entries(json.dependencies ?? {})) {
        const ver =
          typeof raw === "string"
            ? raw.replace(/^[~>=<\s]+/, "").trim()
            : typeof raw === "object" && raw && "version" in raw
              ? String((raw as { version?: string }).version ?? "").replace(/^[~>=<\s]+/, "")
              : "";
        deps.push({ ecosystem: "dub", name, version: ver || "latest" });
      }
    } catch {
      // Ignore malformed dub.json
    }
    return deps;
  }

  if (ecosystem === "shards") {
    let section: "deps" | "other" = "other";
    let currentPkg: string | undefined;
    for (const rawLine of content.split(/\r?\n/)) {
      if (!rawLine.trim() || rawLine.trim().startsWith("#")) continue;
      if (/^(?:dependencies|development_dependencies)\s*:/i.test(rawLine)) {
        section = "deps";
        currentPkg = undefined;
        continue;
      }
      if (/^\S/.test(rawLine)) {
        section = "other";
        currentPkg = undefined;
        continue;
      }
      if (section === "deps") {
        const pkgHdr = rawLine.match(/^\s{2}([A-Za-z0-9_.-]+)\s*:/);
        if (pkgHdr?.[1]) {
          currentPkg = pkgHdr[1];
          deps.push({ ecosystem: "shards", name: currentPkg, version: "latest" });
          continue;
        }
        const verMatch = rawLine.match(
          /^\s{4,}version\s*:\s*["']?(?:~>\s*|>=?\s*)?([^"'\s#]+)["']?/,
        );
        if (verMatch?.[1] && currentPkg) {
          const target = deps[deps.length - 1];
          if (target && target.name === currentPkg) target.version = verMatch[1];
        }
      }
    }
    return deps;
  }

  if (ecosystem === "haxelib") {
    try {
      const json = JSON.parse(content) as { dependencies?: Record<string, string> };
      for (const [name, ver] of Object.entries(json.dependencies ?? {})) {
        deps.push({
          ecosystem: "haxelib",
          name,
          version: typeof ver === "string" && ver.trim() ? ver.trim() : "latest",
        });
      }
    } catch {
      // Ignore malformed haxelib.json
    }
    return deps;
  }

  if (ecosystem === "fpm") {
    let inDeps = false;
    for (const rawLine of content.split(/\r?\n/)) {
      const trimmed = rawLine.trim();
      if (!trimmed || trimmed.startsWith("#")) continue;
      if (/^\[(?:dependencies|dev-dependencies)\]$/.test(trimmed)) {
        inDeps = true;
        continue;
      }
      if (trimmed.startsWith("[") && inDeps) {
        inDeps = false;
        continue;
      }
      if (inDeps) {
        const m = trimmed.match(
          /^([A-Za-z0-9_.-]+)\s*=\s*(?:"([^"]+)"|\{[^}]*tag\s*=\s*"v?([^"]+)")/,
        );
        if (m?.[1]) {
          const v = m[2] ?? m[3] ?? "latest";
          deps.push({ ecosystem: "fpm", name: m[1], version: v === "*" ? "latest" : v });
        }
      }
    }
    return deps;
  }

  if (ecosystem === "zig") {
    for (const item of parseZigZonDependencies(content)) {
      deps.push({
        ecosystem: "zig",
        name: item.name,
        version: item.version || "latest",
      });
    }
    return deps;
  }

  if (ecosystem === "clojars") {
    if (fileName === "project.clj") {
      for (const m of content.matchAll(/\[([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)\s+"([^"]+)"\]/g)) {
        if (m[1] && m[1] !== "org.clojure/clojure") {
          deps.push({ ecosystem: "clojars", name: m[1], version: m[2] });
        }
      }
      return deps;
    }
    for (const m of content.matchAll(
      /([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)\s+\{:mvn\/version\s+"([^"]+)"/g,
    )) {
      if (m[1] && m[1] !== "org.clojure/clojure") {
        deps.push({ ecosystem: "clojars", name: m[1], version: m[2] });
      }
    }
    return deps;
  }

  if (ecosystem === "elm") {
    try {
      const json = JSON.parse(content) as {
        dependencies?: { direct?: Record<string, string> };
        "test-dependencies"?: { direct?: Record<string, string> };
      };
      for (const [name, ver] of Object.entries({
        ...(json.dependencies?.direct ?? {}),
        ...(json["test-dependencies"]?.direct ?? {}),
      })) {
        deps.push({ ecosystem: "elm", name, version: ver });
      }
    } catch {
      // Ignore malformed elm.json
    }
    return deps;
  }

  if (ecosystem === "pursuit") {
    let inDeps = false;
    for (const rawLine of content.split(/\r?\n/)) {
      const trimmed = rawLine.trim();
      if (!trimmed || trimmed.startsWith("#")) continue;
      if (trimmed === "dependencies:") {
        inDeps = true;
        continue;
      }
      if (inDeps && /^\S/.test(rawLine) && !trimmed.startsWith("-")) {
        inDeps = false;
        continue;
      }
      if (inDeps && trimmed.startsWith("-")) {
        const entry = trimmed.slice(1).trim();
        const m = entry.match(/^([A-Za-z0-9_-]+)(?:\s*:\s*["']?([^"'\s]+)["']?)?$/);
        if (m?.[1]) {
          deps.push({
            ecosystem: "pursuit",
            name: m[1],
            version: m[2]?.replace(/^[>=<~v\s]+/, "").trim() || "latest",
          });
        }
      }
    }
    return deps;
  }

  return deps;
}

/**
 * Extracts dependency declarations for Phase 8 ecosystems
 * (docker Dockerfile/compose.yaml, terraform .tf/.terraform.lock.hcl, helm Chart.yaml/Chart.lock,
 * ansible requirements.yml, openupm Packages/manifest.json, godot project.godot/plugin.cfg).
 */
export function extractPhase8Dependencies(
  manifestPath: string,
  content: string,
  ecosystem: Ecosystem,
): ParsedManifestDep[] {
  const deps: ParsedManifestDep[] = [];
  const fileName = path.basename(manifestPath).toLowerCase();

  if (ecosystem === "docker") {
    if (fileName === "dockerfile" || fileName.startsWith("dockerfile.")) {
      for (const m of content.matchAll(
        /^\s*FROM\s+(?:--platform=[^\s]+\s+)?([^\s]+?)(?:\s+AS\s+\S+)?\s*$/gim,
      )) {
        if (!m[1] || m[1] === "scratch") continue;
        const parsed = parseOciImageRef(m[1]);
        const name =
          parsed.registry === "registry-1.docker.io"
            ? parsed.repository
            : `${parsed.registry}/${parsed.repository}`;
        deps.push({
          ecosystem: "docker",
          name,
          version: parsed.digest ?? parsed.tag,
        });
      }
      return deps;
    }

    for (const m of content.matchAll(/^\s*image:\s*["']?([^"'\s#]+)["']?/gm)) {
      if (!m[1]) continue;
      const parsed = parseOciImageRef(m[1]);
      const name =
        parsed.registry === "registry-1.docker.io"
          ? parsed.repository
          : `${parsed.registry}/${parsed.repository}`;
      deps.push({
        ecosystem: "docker",
        name,
        version: parsed.digest ?? parsed.tag,
      });
    }
    return deps;
  }

  if (ecosystem === "terraform") {
    if (fileName === ".terraform.lock.hcl") {
      for (const lock of parseTerraformLockHcl(content)) {
        deps.push({ ecosystem: "terraform", name: lock.source, version: lock.version });
      }
      return deps;
    }

    const reqIdx = content.search(/required_providers\s*\{/);
    if (reqIdx !== -1) {
      const openIdx = content.indexOf("{", reqIdx);
      const closeIdx = findMatchingBraceEnd(content, openIdx);
      if (closeIdx !== -1) {
        const reqBody = content.slice(openIdx + 1, closeIdx);
        for (const m of reqBody.matchAll(/([A-Za-z0-9_-]+)\s*=\s*\{([^}]*)\}/g)) {
          const body = m[2] ?? "";
          const source = body.match(/source\s*=\s*"([^"]+)"/)?.[1] ?? `hashicorp/${m[1]}`;
          const rawVer = body.match(/version\s*=\s*"([^"]+)"/)?.[1];
          const cleanVer = rawVer?.replace(/^[~>=<\s]+/, "").trim() || "latest";
          deps.push({ ecosystem: "terraform", name: source, version: cleanVer });
        }
      }
    }

    for (const m of content.matchAll(/module\s+"[^"]+"\s*\{([^}]*)\}/g)) {
      const body = m[1] ?? "";
      const source = body.match(/source\s*=\s*"([^"]+)"/)?.[1];
      if (!source || source.startsWith("./") || source.startsWith("../")) continue;
      const rawVer = body.match(/version\s*=\s*"([^"]+)"/)?.[1];
      const cleanVer = rawVer?.replace(/^[~>=<\s]+/, "").trim() || "latest";
      deps.push({ ecosystem: "terraform", name: source, version: cleanVer });
    }
    return deps;
  }

  if (ecosystem === "helm") {
    let inDeps = false;
    let currentName: string | undefined;
    for (const rawLine of content.split(/\r?\n/)) {
      const trimmed = rawLine.trim();
      if (!trimmed || trimmed.startsWith("#")) continue;
      if (/^dependencies\s*:/i.test(rawLine)) {
        inDeps = true;
        currentName = undefined;
        continue;
      }
      if (/^\S/.test(rawLine)) {
        inDeps = false;
        currentName = undefined;
        continue;
      }
      if (inDeps) {
        const nameMatch = trimmed.match(/^-\s*name\s*:\s*["']?([^"'\s]+)["']?/);
        if (nameMatch?.[1]) {
          currentName = nameMatch[1];
          deps.push({ ecosystem: "helm", name: currentName, version: "latest" });
          continue;
        }
        const verMatch = trimmed.match(/^version\s*:\s*["']?([^"'\s]+)["']?/);
        if (verMatch?.[1] && currentName) {
          const last = deps[deps.length - 1];
          if (last && last.name === currentName) last.version = verMatch[1];
        }
      }
    }
    return deps;
  }

  if (ecosystem === "ansible") {
    let inSection = false;
    for (const rawLine of content.split(/\r?\n/)) {
      const trimmed = rawLine.trim();
      if (!trimmed || trimmed.startsWith("#")) continue;
      if (/^(?:collections|roles)\s*:/i.test(rawLine)) {
        inSection = true;
        continue;
      }
      if (/^\S/.test(rawLine)) {
        inSection = false;
        continue;
      }
      if (inSection) {
        const objName = trimmed.match(/^-\s*name\s*:\s*["']?([^"'\s]+)["']?/);
        if (objName?.[1]) {
          deps.push({ ecosystem: "ansible", name: objName[1], version: "latest" });
          continue;
        }
        const strItem = trimmed.match(/^-\s*["']?([A-Za-z0-9_.-]+)["']?$/);
        if (strItem?.[1]) {
          deps.push({ ecosystem: "ansible", name: strItem[1], version: "latest" });
          continue;
        }
        const verMatch = trimmed.match(/^version\s*:\s*["']?([^"']+)["']?/);
        if (verMatch?.[1] && deps.length > 0) {
          deps[deps.length - 1].version = verMatch[1].replace(/^[>=<~,\s]+/, "").trim() || "latest";
        }
      }
    }
    return deps;
  }

  if (ecosystem === "openupm") {
    try {
      const json = JSON.parse(content) as { dependencies?: Record<string, string> };
      for (const [name, ver] of Object.entries(json.dependencies ?? {})) {
        if (typeof ver === "string" && !ver.startsWith("file:")) {
          deps.push({ ecosystem: "openupm", name, version: ver });
        }
      }
    } catch {
      // Ignore malformed Unity manifest.json
    }
    return deps;
  }

  if (ecosystem === "godot") {
    if (fileName === "plugin.cfg") {
      const name = content.match(/^name\s*=\s*["']([^"']+)["']/m)?.[1];
      const version = content.match(/^version\s*=\s*["']([^"']+)["']/m)?.[1];
      if (name) deps.push({ ecosystem: "godot", name, version: version || "latest" });
      return deps;
    }

    const enabledMatch = content.match(/^enabled=PackedStringArray\(([^)]*)\)/m);
    if (enabledMatch?.[1]) {
      const baseDir = path.dirname(manifestPath);
      for (const m of enabledMatch[1].matchAll(/res:\/\/addons\/([^/"']+)\/plugin\.cfg/g)) {
        const addonName = m[1];
        if (!addonName) continue;
        let addonVer = "latest";
        const cfgPath = path.join(baseDir, "addons", addonName, "plugin.cfg");
        if (fs.existsSync(cfgPath)) {
          const cfgText = fs.readFileSync(cfgPath, "utf-8");
          addonVer = cfgText.match(/^version\s*=\s*["']([^"']+)["']/m)?.[1] || "latest";
        }
        deps.push({ ecosystem: "godot", name: addonName, version: addonVer });
      }
    }
    return deps;
  }

  return deps;
}

/**
 * Extracts dependency declarations for Phase 9 reproducible build systems
 * (bcr MODULE.bazel, nix flake.nix / flake.lock, guix manifest.scm / channels.scm).
 */
export function extractPhase9Dependencies(
  manifestPath: string,
  content: string,
  ecosystem: Ecosystem,
): ParsedManifestDep[] {
  const deps: ParsedManifestDep[] = [];
  const fileName = path.basename(manifestPath).toLowerCase();

  if (ecosystem === "bcr") {
    for (const m of content.matchAll(
      /bazel_dep\(\s*name\s*=\s*["']([^"']+)["'](?:\s*,\s*version\s*=\s*["']([^"']+)["'])?/g,
    )) {
      if (m[1]) {
        deps.push({ ecosystem: "bcr", name: m[1], version: m[2] || "latest" });
      }
    }
    return deps;
  }

  if (ecosystem === "nix") {
    const lockPath =
      fileName === "flake.lock"
        ? manifestPath
        : path.join(path.dirname(manifestPath), "flake.lock");
    if (fs.existsSync(lockPath)) {
      const lockText = fileName === "flake.lock" ? content : fs.readFileSync(lockPath, "utf-8");
      const nodes = parseFlakeLock(lockText);
      for (const node of nodes) {
        const refName = node.owner && node.repo ? `${node.owner}/${node.repo}` : node.name;
        const ver = node.rev ? node.rev.slice(0, 12) : "latest";
        deps.push({ ecosystem: "nix", name: refName, version: ver });
      }
      if (deps.length > 0) return deps;
    }

    for (const m of content.matchAll(/(?:inputs\.)?([A-Za-z0-9_-]+)\.url\s*=\s*"([^"]+)"/g)) {
      if (m[1] && m[2]) {
        const gh = m[2].match(/^github:([^/]+\/[^/]+)(?:\/([^/]+))?/);
        deps.push({
          ecosystem: "nix",
          name: gh?.[1] ?? m[1],
          version: gh?.[2] ?? "latest",
        });
      }
    }
    return deps;
  }

  if (ecosystem === "guix") {
    if (fileName === "channels.scm" || /\(channel\b/.test(content)) {
      for (const m of content.matchAll(
        /\(channel[\s\S]*?\(name\s+'([A-Za-z0-9_-]+)\)[\s\S]*?(?:\(branch\s+"([^"]+)"\))?/g,
      )) {
        if (m[1]) {
          deps.push({ ecosystem: "guix", name: m[1], version: m[2] || "latest" });
        }
      }
      return deps;
    }

    const listMatch = content.match(/\(list([\s\S]*?)\)/);
    const inner = listMatch?.[1] ?? content;
    for (const m of inner.matchAll(/"([A-Za-z0-9_+.-]+?)(?:@([^"]+))?"/g)) {
      if (m[1]) {
        deps.push({ ecosystem: "guix", name: m[1], version: m[2] || "latest" });
      }
    }
    return deps;
  }

  return deps;
}

function extractLinePackageList(
  content: string,
  ecosystem: Ecosystem,
  sepRegex: RegExp,
): ParsedManifestDep[] {
  const out: ParsedManifestDep[] = [];
  for (const rawLine of content.split(/\r?\n/)) {
    const trimmed = rawLine.replace(/#.*$/, "").trim();
    if (!trimmed) continue;
    const parts = trimmed.split(sepRegex);
    if (parts[0]) {
      out.push({ ecosystem, name: parts[0].trim(), version: parts[1]?.trim() || "latest" });
    }
  }
  return out;
}

/**
 * Extracts dependency declarations for Phase 10 OS & system package managers
 * (homebrew, macports, scoop, winget, chocolatey, apt, dnf, pacman, apk).
 */
export function extractPhase10Dependencies(
  manifestPath: string,
  content: string,
  ecosystem: Ecosystem,
): ParsedManifestDep[] {
  const deps: ParsedManifestDep[] = [];
  const fileName = path.basename(manifestPath).toLowerCase();

  if (ecosystem === "homebrew") {
    for (const m of content.matchAll(/^\s*(?:brew|cask)\s+["']([^"']+)["']/gm)) {
      if (m[1]) deps.push({ ecosystem: "homebrew", name: m[1], version: "latest" });
    }
    return deps;
  }

  if (ecosystem === "macports") {
    for (const m of content.matchAll(/\bport:([A-Za-z0-9_.-]+)/g)) {
      if (m[1]) deps.push({ ecosystem: "macports", name: m[1], version: "latest" });
    }
    return deps;
  }

  if (ecosystem === "scoop") {
    try {
      const json = JSON.parse(content) as {
        apps?: Array<{ Name?: string; Version?: string }>;
      };
      for (const app of json.apps ?? []) {
        if (app.Name) {
          deps.push({ ecosystem: "scoop", name: app.Name, version: app.Version || "latest" });
        }
      }
    } catch {
      // Ignore malformed scoopfile.json
    }
    return deps;
  }

  if (ecosystem === "winget") {
    let lastId: string | undefined;
    for (const rawLine of content.split(/\r?\n/)) {
      const idMatch = rawLine.match(/PackageIdentifier\s*:\s*["']?([^"'\s#]+)["']?/);
      if (idMatch?.[1]) {
        lastId = idMatch[1];
        deps.push({ ecosystem: "winget", name: lastId, version: "latest" });
        continue;
      }
      const verMatch = rawLine.match(/^\s*Version\s*:\s*["']?([^"'\s#]+)["']?/);
      if (verMatch?.[1] && lastId) {
        deps[deps.length - 1].version = verMatch[1];
        lastId = undefined;
      }
    }
    return deps;
  }

  if (ecosystem === "chocolatey") {
    for (const m of content.matchAll(/<package\b[^>]*>/gi)) {
      const tag = m[0];
      const id = tag.match(/\bid=["']([^"']+)["']/i)?.[1];
      const ver = tag.match(/\bversion=["']([^"']+)["']/i)?.[1];
      if (id) deps.push({ ecosystem: "chocolatey", name: id, version: ver || "latest" });
    }
    return deps;
  }

  if (ecosystem === "apt") {
    return extractLinePackageList(content, "apt", /=/);
  }

  if (ecosystem === "dnf") {
    if (fileName.endsWith(".yaml") || /^packages\s*:/m.test(content)) {
      let inPkgs = false;
      for (const rawLine of content.split(/\r?\n/)) {
        const trimmed = rawLine.trim();
        if (!trimmed || trimmed.startsWith("#")) continue;
        if (trimmed === "packages:") {
          inPkgs = true;
          continue;
        }
        if (inPkgs && /^\S/.test(rawLine) && !trimmed.startsWith("-")) {
          inPkgs = false;
          continue;
        }
        if (inPkgs && trimmed.startsWith("-")) {
          const item = trimmed.slice(1).trim();
          const m = item.match(/^([A-Za-z0-9_+.-]+?)(?:-([0-9][A-Za-z0-9._-]*))?$/);
          if (m?.[1]) deps.push({ ecosystem: "dnf", name: m[1], version: m[2] || "latest" });
        }
      }
      return deps;
    }
    return extractLinePackageList(content, "dnf", /-(?=[0-9])/);
  }

  if (ecosystem === "pacman") {
    if (fileName === "pkgbuild" || /^depends\s*=\s*\(/m.test(content)) {
      for (const blockMatch of content.matchAll(
        /(?:^|\n)(?:depends|makedepends)\s*=\s*\(([^)]*)\)/g,
      )) {
        for (const item of blockMatch[1].matchAll(
          /["']([A-Za-z0-9_@.+_-]+?)(?:(?:>=|<=|=)([^"']+))?["']/g,
        )) {
          if (item[1]) {
            deps.push({ ecosystem: "pacman", name: item[1], version: item[2] || "latest" });
          }
        }
      }
      return deps;
    }
    return extractLinePackageList(content, "pacman", /=/);
  }

  if (ecosystem === "apk") {
    if (fileName === "apkbuild" || /^depends\s*=\s*["']/m.test(content)) {
      for (const blockMatch of content.matchAll(
        /(?:^|\n)(?:depends|makedepends)\s*=\s*"([^"]*)"/g,
      )) {
        for (const tok of blockMatch[1].trim().split(/\s+/)) {
          if (!tok) continue;
          const [n, v] = tok.split("=", 2);
          if (n) deps.push({ ecosystem: "apk", name: n, version: v || "latest" });
        }
      }
      return deps;
    }
    return extractLinePackageList(content, "apk", /=/);
  }

  return deps;
}
