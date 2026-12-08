import fs from "node:fs";
import path from "node:path";
import { findMatchingBraceEnd } from "../../engines/mutators/phase7.js";
import { parseOciImageRef, parseTerraformLockHcl } from "../../engines/mutators/phase8.js";
import { parseFlakeLock } from "../../engines/mutators/phase9.js";
import { findBalancedDelimiterEnd, splitVersionSuffix, stripLineComment } from "../../strings.js";
import type { Ecosystem } from "../../types.js";
import type { ParsedManifestDep } from "./common.js";
import { extractLongTailDependencies } from "./languages-extended.js";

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
        const entry = stripLineComment(trimmed.slice(1).trim(), "@sha256:");
        const parsed = splitVersionSuffix(entry, /^[0-9][A-Za-z0-9.]*$/);
        if (parsed) {
          deps.push({ ecosystem: "stackage", name: parsed.name, version: parsed.version });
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

    for (const m of content.matchAll(/^module[ \t]+"[^"]+"[ \t]*\{/gm)) {
      if (m.index === undefined) continue;
      const openIdx = m.index + m[0].length - 1;
      const closeIdx = findBalancedDelimiterEnd(content, openIdx, "{", "}");
      if (closeIdx === -1) continue;
      const body = content.slice(openIdx + 1, closeIdx);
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

    for (const m of content.matchAll(
      /(?:^|[\s;])(?:inputs\.)?([A-Za-z0-9_-]+)\.url\s*=\s*"([^"]+)"/g,
    )) {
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
      for (const m of content.matchAll(/\(channel\b/g)) {
        if (m.index === undefined) continue;
        const closeIdx = findBalancedDelimiterEnd(content, m.index, "(", ")");
        if (closeIdx === -1) continue;
        const block = content.slice(m.index, closeIdx + 1);
        const name = block.match(/\(name\s+'([A-Za-z0-9_-]+)\)/)?.[1];
        const branch = block.match(/\(branch\s+"([^"]+)"\)/)?.[1];
        if (name) {
          deps.push({ ecosystem: "guix", name, version: branch || "latest" });
        }
      }
      return deps;
    }

    const listMatch = content.match(/\(list\b/);
    let inner = content;
    if (listMatch && listMatch.index !== undefined) {
      const closeIdx = findBalancedDelimiterEnd(content, listMatch.index, "(", ")");
      if (closeIdx !== -1) {
        inner = content.slice(listMatch.index + 5, closeIdx);
      }
    }
    for (const m of inner.matchAll(/"([^"]+)"/g)) {
      const token = m[1];
      if (!token) continue;
      const atIdx = token.lastIndexOf("@");
      const pkgName = atIdx > 0 ? token.slice(0, atIdx) : token;
      const pkgVer = atIdx > 0 ? token.slice(atIdx + 1) : "latest";
      if (/^[A-Za-z0-9_+.-]+$/.test(pkgName)) {
        deps.push({ ecosystem: "guix", name: pkgName, version: pkgVer || "latest" });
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
    const trimmed = stripLineComment(rawLine, "#").trim();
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
          const parsed = splitVersionSuffix(item);
          if (parsed) {
            deps.push({ ecosystem: "dnf", name: parsed.name, version: parsed.version });
          }
        }
      }
      return deps;
    }
    return extractLinePackageList(content, "dnf", /-(?=[0-9])/);
  }

  if (ecosystem === "pacman") {
    if (fileName === "pkgbuild" || /^depends\s*=\s*\(/m.test(content)) {
      for (const blockMatch of content.matchAll(/^(?:depends|makedepends)[ \t]*=[ \t]*\(/gm)) {
        if (blockMatch.index === undefined) continue;
        const openIdx = blockMatch.index + blockMatch[0].length - 1;
        const closeIdx = findBalancedDelimiterEnd(content, openIdx, "(", ")");
        if (closeIdx === -1) continue;
        const inner = content.slice(openIdx + 1, closeIdx);
        for (const item of inner.matchAll(/["']([^"']+)["']/g)) {
          const tok = item[1];
          if (!tok) continue;
          const opIdx = [">=", "<=", "="]
            .map((op) => ({ op, idx: tok.indexOf(op) }))
            .filter((entry) => entry.idx !== -1)
            .sort((a, b) => a.idx - b.idx)[0];
          const pkgName = (opIdx ? tok.slice(0, opIdx.idx) : tok).trim();
          const pkgVer = (opIdx ? tok.slice(opIdx.idx + opIdx.op.length) : "latest").trim();
          if (/^[A-Za-z0-9_@.+_-]+$/.test(pkgName)) {
            deps.push({ ecosystem: "pacman", name: pkgName, version: pkgVer || "latest" });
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
