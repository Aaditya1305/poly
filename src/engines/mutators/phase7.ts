import { findBalancedDelimiterEnd } from "../../strings.js";
import type { PackageSpec } from "../../types.js";
import { cleanVersionSpec, escapeRegex } from "./file-helpers.js";

// ---------------------------------------------------------------------------
// 1. Zig Package Manager (build.zig.zon ZON AST + Fingerprint Tracking)
// ---------------------------------------------------------------------------

export interface ZigZonDependency {
  name: string;
  url?: string;
  hash?: string;
  path?: string;
  lazy?: boolean;
  version?: string;
}

export interface ZigZonMetadata {
  name?: string;
  version?: string;
  fingerprint?: string;
  minimumZigVersion?: string;
}

/**
 * Splits `owner/repo` whether parsed into `pkg.namespace` or embedded in `pkg.name`.
 */
export function splitOwnerRepo(pkg: PackageSpec): { owner?: string; repo: string } {
  if (pkg.namespace) {
    return { owner: pkg.namespace.replace(/^@/, "").trim(), repo: pkg.name.trim() };
  }
  if (pkg.name.includes("/")) {
    const [owner, repo] = pkg.name.split("/", 2);
    return { owner: owner.trim(), repo: repo.trim() };
  }
  return { repo: pkg.name.trim() };
}

/**
 * Resolves a Zig package tarball or zigistry reference URL from a PackageSpec.
 */
export function formatZigDependencyUrl(pkg: PackageSpec): string {
  const { owner, repo } = splitOwnerRepo(pkg);
  const ver = cleanVersionSpec(pkg.version);
  return owner
    ? `https://github.com/${owner}/${repo}/archive/refs/tags/${ver ?? "main"}.tar.gz`
    : `git+https://zigistry.dev/${repo}${ver ? `#${ver}` : ""}`;
}

export function findMatchingBraceEnd(text: string, openBraceIdx: number): number {
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = openBraceIdx; i < text.length; i++) {
    const ch = text[i];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === "\\") {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }
    if (ch === '"') {
      inString = true;
      continue;
    }
    if (ch === "{") depth++;
    else if (ch === "}") {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

function extractVersionFromZigUrl(url?: string): string | undefined {
  if (!url) return undefined;
  const tagMatch = url.match(
    /\/(?:tags|releases\/download|archive\/refs\/tags)\/v?([0-9]+\.[0-9]+\.[0-9]+[^/]*?)(?:\.tar\.gz|\.zip)?$/i,
  );
  if (tagMatch?.[1]) return tagMatch[1];
  const commitOrVer = url.match(/[#/]v?([0-9]+\.[0-9]+(?:\.[0-9]+)?)(?:\.tar\.gz|\.zip)?$/i);
  return commitOrVer?.[1];
}

/**
 * Extracts package metadata including Zig 0.14+ `.fingerprint` hex hash from `build.zig.zon`.
 */
export function parseZigZonFingerprint(content: string): ZigZonMetadata {
  const name =
    content.match(/\.name\s*=\s*(?:\.([A-Za-z0-9_]+)|"([^"]+)")/)?.[1] ??
    content.match(/\.name\s*=\s*"([^"]+)"/)?.[1];
  const version = content.match(/\.version\s*=\s*"([^"]+)"/)?.[1];
  const fingerprint = content.match(/\.fingerprint\s*=\s*(0x[0-9a-fA-F]+)/)?.[1];
  const minimumZigVersion = content.match(/\.minimum_zig_version\s*=\s*"([^"]+)"/)?.[1];
  return { name, version, fingerprint, minimumZigVersion };
}

/**
 * Parses `.dependencies = .{ ... }` entries from a Zig `build.zig.zon` AST safely.
 */
export function parseZigZonDependencies(content: string): ZigZonDependency[] {
  const depsMatch = content.match(/\.dependencies\s*=\s*\.\{/);
  if (!depsMatch || depsMatch.index === undefined) return [];
  const openBraceIdx = content.indexOf("{", depsMatch.index);
  const closeBraceIdx = findMatchingBraceEnd(content, openBraceIdx);
  if (closeBraceIdx === -1) return [];

  const body = content.slice(openBraceIdx + 1, closeBraceIdx);
  const deps: ZigZonDependency[] = [];
  const entryRegex = /\.([A-Za-z0-9_]+)\s*=\s*\.\{/g;

  let m: RegExpExecArray | null = entryRegex.exec(body);
  while (m !== null) {
    const depName = m[1];
    const subOpen = body.indexOf("{", m.index);
    const subClose = findMatchingBraceEnd(body, subOpen);
    if (subClose === -1) break;
    const block = body.slice(subOpen + 1, subClose);
    const url = block.match(/\.url\s*=\s*"([^"]+)"/)?.[1];
    const hash = block.match(/\.hash\s*=\s*"([^"]+)"/)?.[1];
    const depPath = block.match(/\.path\s*=\s*"([^"]+)"/)?.[1];
    const lazyStr = block.match(/\.lazy\s*=\s*(true|false)/)?.[1];
    deps.push({
      name: depName,
      url,
      hash,
      path: depPath,
      lazy: lazyStr ? lazyStr === "true" : undefined,
      version: extractVersionFromZigUrl(url),
    });
    entryRegex.lastIndex = subClose + 1;
    m = entryRegex.exec(body);
  }
  return deps;
}

/**
 * Safely mutates a Zig `build.zig.zon` AST while preserving `.fingerprint` and comments.
 */
export function mutateZigZon(content: string, action: "add" | "remove", pkg: PackageSpec): string {
  const { repo } = splitOwnerRepo(pkg);
  const depName = repo.replace(/[^a-zA-Z0-9_]/g, "_");
  const ver = cleanVersionSpec(pkg.version);
  const eol = content.includes("\r\n") ? "\r\n" : "\n";

  const depsMatch = content.match(/^([ \t]*)\.dependencies\s*=\s*\.\{/m);
  if (!depsMatch || depsMatch.index === undefined) {
    if (action === "remove") return content;
    const closeRootIdx = content.lastIndexOf("};");
    if (closeRootIdx === -1) return content;
    const url = formatZigDependencyUrl(pkg);
    const hash = `${depName}-${ver ?? "0.0.0"}`;
    const block =
      `    .dependencies = .{${eol}` +
      `        .${depName} = .{${eol}` +
      `            .url = "${url}",${eol}` +
      `            .hash = "${hash}",${eol}` +
      `        },${eol}` +
      `    },${eol}`;
    return `${content.slice(0, closeRootIdx)}${block}${content.slice(closeRootIdx)}`;
  }

  const baseIndent = depsMatch[1] ?? "    ";
  const openBraceIdx = content.indexOf("{", depsMatch.index);
  const closeBraceIdx = findMatchingBraceEnd(content, openBraceIdx);
  if (closeBraceIdx === -1) return content;

  const innerBody = content.slice(openBraceIdx + 1, closeBraceIdx);
  const existingRegex = new RegExp(`(?:^|\\r?\\n)[ \\t]*\\.${escapeRegex(depName)}\\s*=\\s*\\.\\{`);
  const existingMatch = existingRegex.exec(innerBody);

  if (existingMatch) {
    const startOffset = openBraceIdx + 1 + existingMatch.index;
    const subOpen = content.indexOf("{", startOffset);
    const subClose = findMatchingBraceEnd(content, subOpen);
    if (subClose === -1) return content;

    let endOffset = subClose + 1;
    while (
      endOffset < content.length &&
      (content[endOffset] === "," || content[endOffset] === " ")
    ) {
      endOffset++;
    }
    if (content.slice(endOffset).startsWith("\r\n")) endOffset += 2;
    else if (content[endOffset] === "\n") endOffset += 1;

    if (action === "remove") {
      const sliceStart =
        existingMatch[0].startsWith("\n") || existingMatch[0].startsWith("\r")
          ? startOffset + (existingMatch[0].startsWith("\r\n") ? 2 : 1)
          : startOffset;
      return `${content.slice(0, sliceStart)}${content.slice(endOffset)}`;
    }

    if (ver) {
      const subBlock = content.slice(subOpen, subClose + 1);
      const updatedBlock = subBlock.replace(
        /(\.url\s*=\s*"[^"]*\/)([^"/]+?)(\.(?:tar\.gz|zip)")/,
        `$1${ver}$3`,
      );
      if (updatedBlock !== subBlock) {
        return `${content.slice(0, subOpen)}${updatedBlock}${content.slice(subClose + 1)}`;
      }
    }
    return content;
  }

  if (action === "remove") return content;

  const itemIndent = `${baseIndent}    `;
  const fieldIndent = `${itemIndent}    `;
  const url = formatZigDependencyUrl(pkg);
  const hash = `${depName}-${ver ?? "0.0.0"}`;
  const entryBlock =
    `${innerBody.trim().length === 0 ? eol : ""}` +
    `${itemIndent}.${depName} = .{${eol}` +
    `${fieldIndent}.url = "${url}",${eol}` +
    `${fieldIndent}.hash = "${hash}",${eol}` +
    `${itemIndent}},${eol}`;

  const needsLeadingCommaTrim = content.slice(0, closeBraceIdx).trimEnd();
  const insertPos =
    closeBraceIdx - (content.slice(0, closeBraceIdx).length - needsLeadingCommaTrim.length);
  const beforeClose = content.slice(0, closeBraceIdx);
  const lastNewline = beforeClose.lastIndexOf("\n");
  const pos = lastNewline !== -1 ? lastNewline + 1 : closeBraceIdx;
  const separator = insertPos === closeBraceIdx ? eol : "";
  return `${content.slice(0, pos)}${separator}${entryBlock}${content.slice(pos)}`;
}

// ---------------------------------------------------------------------------
// 2. Clojars / Clojure CLI (deps.edn) & Leiningen (project.clj)
// ---------------------------------------------------------------------------

export function parseClojureCoordinates(pkg: PackageSpec): {
  groupId: string;
  artifactId: string;
  coord: string;
  version?: string;
} {
  const version = cleanVersionSpec(pkg.version);
  if (pkg.namespace) {
    const groupId = pkg.namespace.replace(/^@/, "").trim();
    const artifactId = pkg.name.trim();
    return { groupId, artifactId, coord: `${groupId}/${artifactId}`, version };
  }
  if (pkg.name.includes("/")) {
    const [groupId, artifactId] = pkg.name.split("/", 2);
    return {
      groupId: groupId.trim(),
      artifactId: artifactId.trim(),
      coord: `${groupId.trim()}/${artifactId.trim()}`,
      version,
    };
  }
  const single = pkg.name.trim();
  return { groupId: single, artifactId: single, coord: `${single}/${single}`, version };
}

/**
 * Safely mutates Clojure CLI `deps.edn` (`:deps { group/artifact {:mvn/version "x.y.z"} }`).
 */
export function mutateClojureDepsEdn(
  content: string,
  action: "add" | "remove",
  pkg: PackageSpec,
): string {
  const { coord, version } = parseClojureCoordinates(pkg);
  const ver = version ?? "RELEASE";
  const eol = content.includes("\r\n") ? "\r\n" : "\n";
  const cEsc = escapeRegex(coord);

  const depsKeyMatch = content.match(/:deps\s*\{/);
  if (!depsKeyMatch || depsKeyMatch.index === undefined) {
    if (action === "remove") return content;
    const closeIdx = content.lastIndexOf("}");
    if (closeIdx === -1) return content;
    const prefix = content.slice(0, closeIdx).trimEnd();
    return `${prefix}${eol} :deps {${coord} {:mvn/version "${ver}"}}${eol}}${eol}`;
  }

  const openBraceIdx = content.indexOf("{", depsKeyMatch.index);
  const closeBraceIdx = findMatchingBraceEnd(content, openBraceIdx);
  if (closeBraceIdx === -1) return content;

  const depsInner = content.slice(openBraceIdx + 1, closeBraceIdx);
  const entryRegex = new RegExp(`([ \\t]*)${cEsc}\\s*\\{`);
  const existing = entryRegex.exec(depsInner);

  if (existing) {
    const mapOpen = openBraceIdx + 1 + existing.index + existing[0].length - 1;
    const mapClose = findMatchingBraceEnd(content, mapOpen);
    if (mapClose === -1) return content;

    if (action === "remove") {
      let removeStart = openBraceIdx + 1 + existing.index;
      if (removeStart > 0 && content[removeStart - 1] === "\n") removeStart--;
      if (removeStart > 0 && content[removeStart - 1] === "\r") removeStart--;
      return `${content.slice(0, removeStart)}${content.slice(mapClose + 1)}`;
    }

    const mapText = content.slice(mapOpen, mapClose + 1);
    const updatedMap = /:mvn\/version\s+"[^"]*"/.test(mapText)
      ? mapText.replace(/(:mvn\/version\s+")[^"]*(")/, `$1${ver}$2`)
      : `{:mvn/version "${ver}"}`;
    return `${content.slice(0, mapOpen)}${updatedMap}${content.slice(mapClose + 1)}`;
  }

  if (action === "remove") return content;
  const line = `        ${coord} {:mvn/version "${ver}"}${eol}`;
  const beforeClose = content.slice(0, closeBraceIdx);
  const lastNl = beforeClose.lastIndexOf("\n");
  const pos = lastNl > openBraceIdx ? lastNl + 1 : closeBraceIdx;
  return `${content.slice(0, pos)}${pos === closeBraceIdx ? eol : ""}${line}${content.slice(pos)}`;
}

/**
 * Safely mutates Leiningen `project.clj` (`:dependencies [[group/artifact "x.y.z"]]`).
 */
export function mutateLeinProjectClj(
  content: string,
  action: "add" | "remove",
  pkg: PackageSpec,
): string {
  const { coord, version } = parseClojureCoordinates(pkg);
  const ver = version ?? "RELEASE";
  const eol = content.includes("\r\n") ? "\r\n" : "\n";
  const cEsc = escapeRegex(coord);

  const entryRegex = new RegExp(`[ \\t]*\\[${cEsc}\\s+"[^"]*"\\]\\r?\\n?`, "m");
  if (action === "remove") {
    return content.replace(entryRegex, "");
  }

  if (entryRegex.test(content)) {
    return content.replace(new RegExp(`(\\[${cEsc}\\s+")[^"]*("\\])`), `$1${ver}$2`);
  }

  const depsHdr = content.match(/:dependencies\s*\[/);
  if (depsHdr && depsHdr.index !== undefined) {
    const openBracketPos = depsHdr.index + depsHdr[0].length - 1;
    const closeBracketPos = findBalancedDelimiterEnd(content, openBracketPos, "[", "]");
    if (closeBracketPos !== -1) {
      const inner = content.slice(openBracketPos + 1, closeBracketPos);
      const lastNewline = inner.lastIndexOf("\n");
      if (lastNewline !== -1) {
        const closingIndent = inner.slice(lastNewline + 1);
        if (/^[ \t]*$/.test(closingIndent)) {
          return `${content.slice(0, closeBracketPos)}  [${coord} "${ver}"]${eol}${closingIndent}${content.slice(closeBracketPos)}`;
        }
      }
      const prefix = inner.trim().length > 0 ? " " : "";
      return `${content.slice(0, closeBracketPos)}${prefix}[${coord} "${ver}"]${content.slice(closeBracketPos)}`;
    }
  }

  return content;
}

// ---------------------------------------------------------------------------
// 3. Elm (elm.json Exact Version Map)
// ---------------------------------------------------------------------------

/**
 * Safely mutates Elm's `elm.json` exact version map (`dependencies.direct` / `test-dependencies.direct`).
 */
export function mutateElmJson(content: string, action: "add" | "remove", pkg: PackageSpec): string {
  const key = pkg.namespace ? `${pkg.namespace.replace(/^@/, "")}/${pkg.name}` : pkg.name.trim();
  const ver = cleanVersionSpec(pkg.version) ?? "1.0.0";

  let parsed: {
    dependencies?: { direct?: Record<string, string>; indirect?: Record<string, string> };
    "test-dependencies"?: { direct?: Record<string, string>; indirect?: Record<string, string> };
    [k: string]: unknown;
  };
  try {
    parsed = JSON.parse(content) as typeof parsed;
  } catch {
    return content;
  }

  const sectionKey = pkg.isDev ? "test-dependencies" : "dependencies";
  const section = parsed[sectionKey] ?? { direct: {}, indirect: {} };
  const direct = { ...(section.direct ?? {}) };
  const indirect = { ...(section.indirect ?? {}) };

  if (action === "remove") {
    if (!(key in direct) && !(key in indirect)) return content;
    delete direct[key];
    delete indirect[key];
  } else {
    delete indirect[key];
    direct[key] = ver;
  }

  const sortedDirect: Record<string, string> = {};
  for (const k of Object.keys(direct).sort()) {
    sortedDirect[k] = direct[k];
  }
  section.direct = sortedDirect;
  section.indirect = indirect;
  parsed[sectionKey] = section;
  return `${JSON.stringify(parsed, null, 4)}\n`;
}

// ---------------------------------------------------------------------------
// 4. PureScript Spago / Pursuit (spago.yaml)
// ---------------------------------------------------------------------------

/**
 * Safely mutates PureScript `spago.yaml` (`dependencies:` YAML list).
 */
export function mutateSpagoYaml(
  content: string,
  action: "add" | "remove",
  pkg: PackageSpec,
): string {
  const pkgName = pkg.name.replace(/^purescript-/, "").trim();
  const ver = cleanVersionSpec(pkg.version);
  const eol = content.includes("\r\n") ? "\r\n" : "\n";
  const entryRegex = new RegExp(`^[ \\t]*-\\s*${escapeRegex(pkgName)}(?::.*)?\\s*\\r?\\n?`, "gm");

  if (action === "remove") {
    return content.replace(entryRegex, "");
  }

  const itemLine = ver ? `- ${pkgName}: ">=${ver}"` : `- ${pkgName}`;
  if (entryRegex.test(content)) {
    return content.replace(
      new RegExp(`^([ \\t]*)-\\s*${escapeRegex(pkgName)}(?::.*)?$`, "m"),
      `$1${itemLine}`,
    );
  }

  const depsHeader = /^([ \t]*)dependencies:\s*\r?\n?/m;
  const match = content.match(depsHeader);
  if (match) {
    const indent = `${match[1]}  `;
    return content.replace(depsHeader, (hdr) => `${hdr}${indent}${itemLine}${eol}`);
  }

  const prefix = content.endsWith("\n") ? "" : eol;
  return `${content}${prefix}dependencies:${eol}  ${itemLine}${eol}`;
}

// ---------------------------------------------------------------------------
// 5. Nim (*.nimble), OCaml (*.opam), D (dub.json / dub.sdl),
//    Crystal (shard.yml), Haxe (haxelib.json), Fortran (fpm.toml)
// ---------------------------------------------------------------------------

/** Safely mutates Nim `*.nimble` `requires` lines. */
export function mutateNimbleFile(
  content: string,
  action: "add" | "remove",
  pkg: PackageSpec,
): string {
  const pkgName = pkg.name.trim();
  const ver = cleanVersionSpec(pkg.version);
  const eol = content.includes("\r\n") ? "\r\n" : "\n";
  const pEsc = escapeRegex(pkgName);
  const reqLineRegex = new RegExp(
    `^[ \\t]*requires\\s+["']${pEsc}(?:\\s*[^"']*)?["']\\s*\\r?\\n?`,
    "gm",
  );

  if (action === "remove") {
    return content.replace(reqLineRegex, "");
  }

  const line = ver ? `requires "${pkgName} >= ${ver}"` : `requires "${pkgName}"`;
  if (reqLineRegex.test(content)) {
    return content.replace(
      new RegExp(`^([ \\t]*)requires\\s+["']${pEsc}(?:\\s*[^"']*)?["']`, "m"),
      `$1${line}`,
    );
  }

  const prefix = content.endsWith("\n") ? "" : eol;
  return `${content}${prefix}${line}${eol}`;
}

/** Safely mutates OCaml `*.opam` `depends: [ ... ]` declarations. */
export function mutateOpamFile(
  content: string,
  action: "add" | "remove",
  pkg: PackageSpec,
): string {
  const pkgName = pkg.name.trim();
  const ver = cleanVersionSpec(pkg.version);
  const eol = content.includes("\r\n") ? "\r\n" : "\n";
  const pEsc = escapeRegex(pkgName);
  const entryRegex = new RegExp(`^[ \\t]*"${pEsc}"(?:\\s*\\{[^}]*\\})?\\s*\\r?\\n?`, "gm");

  if (action === "remove") {
    return content.replace(entryRegex, "");
  }

  const constraint = ver
    ? pkg.isDev
      ? `{with-test & >= "${ver}"}`
      : `{>= "${ver}"}`
    : pkg.isDev
      ? "{with-test}"
      : "";
  const formatted = constraint ? `"${pkgName}" ${constraint}` : `"${pkgName}"`;

  if (entryRegex.test(content)) {
    return content.replace(
      new RegExp(`^([ \\t]*)"${pEsc}"(?:\\s*\\{[^}]*\\})?`, "m"),
      `$1${formatted}`,
    );
  }

  const dependsMatch = content.match(/^depends:\s*\[\s*\r?\n?/m);
  if (dependsMatch) {
    return content.replace(/^depends:\s*\[\s*\r?\n?/m, (hdr) => `${hdr}  ${formatted}${eol}`);
  }

  const prefix = content.endsWith("\n") ? "" : eol;
  return `${content}${prefix}depends: [${eol}  ${formatted}${eol}]${eol}`;
}

/** Safely mutates D `dub.json` or `dub.sdl` manifests. */
export function mutateDubManifest(
  content: string,
  action: "add" | "remove",
  pkg: PackageSpec,
  manifestPath?: string,
): string {
  const pkgName = pkg.name.trim();
  const ver = cleanVersionSpec(pkg.version) ?? "*";
  const isSdl =
    manifestPath?.toLowerCase().endsWith(".sdl") ||
    (!content.trimStart().startsWith("{") && /\bname\s+"/.test(content));

  if (isSdl) {
    const eol = content.includes("\r\n") ? "\r\n" : "\n";
    const pEsc = escapeRegex(pkgName);
    const sdlRegex = new RegExp(`^[ \\t]*dependency\\s+"${pEsc}".*\\r?\\n?`, "gm");
    if (action === "remove") {
      return content.replace(sdlRegex, "");
    }
    const line = `dependency "${pkgName}" version="~>${ver}"`;
    if (sdlRegex.test(content)) {
      return content.replace(new RegExp(`^([ \\t]*)dependency\\s+"${pEsc}".*$`, "m"), `$1${line}`);
    }
    const prefix = content.endsWith("\n") ? "" : eol;
    return `${content}${prefix}${line}${eol}`;
  }

  let parsed: { dependencies?: Record<string, string>; [k: string]: unknown };
  try {
    parsed = JSON.parse(content) as typeof parsed;
  } catch {
    return content;
  }

  const deps = { ...(parsed.dependencies ?? {}) };
  if (action === "remove") {
    if (!(pkgName in deps)) return content;
    delete deps[pkgName];
  } else {
    deps[pkgName] = ver === "*" ? "*" : `~>${ver}`;
  }
  parsed.dependencies = deps;
  return `${JSON.stringify(parsed, null, 2)}\n`;
}

/** Safely mutates Crystal `shard.yml` manifests. */
export function mutateShardYml(
  content: string,
  action: "add" | "remove",
  pkg: PackageSpec,
): string {
  const { owner, repo: pkgName } = splitOwnerRepo(pkg);
  const ver = cleanVersionSpec(pkg.version);
  const eol = content.includes("\r\n") ? "\r\n" : "\n";
  const section = pkg.isDev ? "development_dependencies" : "dependencies";
  const pEsc = escapeRegex(pkgName);
  const blockRegex = new RegExp(`^[ \\t]{2}${pEsc}:\\s*\\r?\\n(?:^[ \\t]{4}.*\\r?\\n?)*`, "gm");

  if (action === "remove") {
    return content.replace(blockRegex, "");
  }

  const githubRef = owner ? `${owner}/${pkgName}` : `${pkgName}/${pkgName}`;
  const verLine = ver ? `    version: ~> ${ver}${eol}` : "";
  const entryBlock = `  ${pkgName}:${eol}    github: ${githubRef}${eol}${verLine}`;

  if (blockRegex.test(content)) {
    return content.replace(blockRegex, entryBlock);
  }

  const secRegex = new RegExp(`^${section}:\\s*\\r?\\n?`, "m");
  if (secRegex.test(content)) {
    return content.replace(secRegex, (hdr) => `${hdr}${entryBlock}`);
  }

  const prefix = content.endsWith("\n") ? "" : eol;
  return `${content}${prefix}${section}:${eol}${entryBlock}`;
}

/** Safely mutates Haxe `haxelib.json` manifests. */
export function mutateHaxelibJson(
  content: string,
  action: "add" | "remove",
  pkg: PackageSpec,
): string {
  const pkgName = pkg.name.trim();
  const ver = cleanVersionSpec(pkg.version) ?? "";

  let parsed: { dependencies?: Record<string, string>; [k: string]: unknown };
  try {
    parsed = JSON.parse(content) as typeof parsed;
  } catch {
    return content;
  }

  const deps = { ...(parsed.dependencies ?? {}) };
  if (action === "remove") {
    if (!(pkgName in deps)) return content;
    delete deps[pkgName];
  } else {
    deps[pkgName] = ver;
  }
  parsed.dependencies = deps;
  return `${JSON.stringify(parsed, null, 2)}\n`;
}

/** Safely mutates Fortran `fpm.toml` manifests. */
export function mutateFpmToml(content: string, action: "add" | "remove", pkg: PackageSpec): string {
  const { owner, repo: pkgName } = splitOwnerRepo(pkg);
  const ver = cleanVersionSpec(pkg.version);
  const eol = content.includes("\r\n") ? "\r\n" : "\n";
  const section = pkg.isDev ? "dev-dependencies" : "dependencies";
  const pEsc = escapeRegex(pkgName);
  const lineRegex = new RegExp(`^[ \\t]*${pEsc}\\s*=.*\\r?\\n?`, "gm");

  if (action === "remove") {
    return content.replace(lineRegex, "");
  }

  const line = owner
    ? `${pkgName} = { git = "https://github.com/${owner}/${pkgName}"${ver ? `, tag = "v${ver}"` : ""} }`
    : `${pkgName} = "${ver ?? "*"}"`;

  if (lineRegex.test(content)) {
    return content.replace(new RegExp(`^([ \\t]*)${pEsc}\\s*=.*$`, "m"), `$1${line}`);
  }

  const secRegex = new RegExp(`^\\[${section}\\]\\s*\\r?\\n?`, "m");
  if (secRegex.test(content)) {
    return content.replace(secRegex, (hdr) => `${hdr}${line}${eol}`);
  }

  const prefix = content.endsWith("\n") ? "" : eol;
  return `${content}${prefix}${eol}[${section}]${eol}${line}${eol}`;
}
