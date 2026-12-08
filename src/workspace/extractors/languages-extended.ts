import path from "node:path";
import { parseZigZonDependencies } from "../../engines/mutators/phase7.js";
import type { Ecosystem } from "../../types.js";
import type { ParsedManifestDep } from "./common.js";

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
