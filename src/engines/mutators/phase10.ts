import type { PackageSpec } from "../../types.js";
import { cleanVersionSpec, escapeRegex } from "./file-helpers.js";

function mutateLinePackageList(
  content: string,
  action: "add" | "remove",
  pkgName: string,
  version?: string,
  sep = "=",
): string {
  const eol = content.includes("\r\n") ? "\r\n" : "\n";
  const pEsc = escapeRegex(pkgName);
  const lineRegex = new RegExp(
    `^[ \\t]*${pEsc}(?:${escapeRegex(sep)}[^\\r\\n#]*)?[ \\t]*\\r?\\n?`,
    "gm",
  );

  if (action === "remove") {
    return content.replace(lineRegex, "");
  }

  const nextLine = version ? `${pkgName}${sep}${version}` : pkgName;
  if (lineRegex.test(content)) {
    return content.replace(
      new RegExp(`^([ \\t]*)${pEsc}(?:${escapeRegex(sep)}[^\\r\\n#]*)?`, "m"),
      `$1${nextLine}`,
    );
  }
  const prefix = content.endsWith("\n") || content.length === 0 ? "" : eol;
  return `${content}${prefix}${nextLine}${eol}`;
}

// ---------------------------------------------------------------------------
// 1. macOS / Cross-platform: Homebrew (Brewfile) & MacPorts (Portfile)
// ---------------------------------------------------------------------------

/**
 * Safely mutates Homebrew `Brewfile` (`brew "..."`, `cask "..."`, `tap "..."`).
 */
export function mutateBrewfile(
  content: string,
  action: "add" | "remove",
  pkg: PackageSpec,
): string {
  const name = pkg.name.trim();
  const ns = pkg.namespace?.replace(/^@/, "").trim();
  const isCask = pkg.isDev || ns === "cask";
  const kind = isCask ? "cask" : "brew";
  const formulaRef = ns && ns !== "cask" && ns !== "homebrew" ? `${ns}/${name}` : name;
  const eol = content.includes("\r\n") ? "\r\n" : "\n";
  const fEsc = escapeRegex(formulaRef);
  const lineRegex = new RegExp(
    `^[ \\t]*(?:brew|cask)\\s+["'](?:[^"'/]+/)?${escapeRegex(name)}["'][^\\r\\n]*\\r?\\n?`,
    "gm",
  );

  if (action === "remove") {
    return content.replace(lineRegex, "");
  }

  const entry = `${kind} "${formulaRef}"`;
  if (new RegExp(`^[ \\t]*${kind}\\s+["']${fEsc}["']`, "m").test(content)) {
    return content;
  }

  const prefix = content.endsWith("\n") || content.length === 0 ? "" : eol;
  return `${content}${prefix}${entry}${eol}`;
}

/**
 * Safely mutates MacPorts `Portfile` (`depends_lib-append` / `depends_build-append`).
 */
export function mutatePortfile(
  content: string,
  action: "add" | "remove",
  pkg: PackageSpec,
): string {
  const portName = pkg.name.trim();
  const eol = content.includes("\r\n") ? "\r\n" : "\n";
  const pEsc = escapeRegex(portName);
  const entryRegex = new RegExp(`[ \\t]+port:${pEsc}\\b`, "g");
  const soloRegex = new RegExp(
    `^[ \\t]*depends_(?:lib|build)-append\\s+port:${pEsc}\\s*\\r?\\n?`,
    "gm",
  );

  if (action === "remove") {
    return content.replace(soloRegex, "").replace(entryRegex, "");
  }

  if (new RegExp(`port:${pEsc}\\b`).test(content)) {
    return content;
  }

  const directive = pkg.isDev ? "depends_build-append" : "depends_lib-append";
  const dirRegex = new RegExp(`^([ \\t]*${directive}[ \\t]+[^\\r\\n]+)$`, "m");
  if (dirRegex.test(content)) {
    return content.replace(dirRegex, `$1 port:${portName}`);
  }

  const prefix = content.endsWith("\n") || content.length === 0 ? "" : eol;
  return `${content}${prefix}${directive} port:${portName}${eol}`;
}

// ---------------------------------------------------------------------------
// 2. Windows: Scoop (scoopfile.json), Winget (packages.winget), Chocolatey (packages.config)
// ---------------------------------------------------------------------------

interface ScoopAppEntry {
  Name: string;
  Source?: string;
  Version?: string;
  [k: string]: unknown;
}

/**
 * Safely mutates Windows Scoop `scoopfile.json` (`apps` & `buckets`).
 */
export function mutateScoopfileJson(
  content: string,
  action: "add" | "remove",
  pkg: PackageSpec,
): string {
  const name = pkg.name.trim();
  const ver = cleanVersionSpec(pkg.version);
  const bucket = pkg.namespace?.replace(/^@/, "").trim() || "main";

  let parsed: {
    apps?: ScoopAppEntry[];
    buckets?: Array<{ Name: string; Source?: string }>;
    [k: string]: unknown;
  };
  try {
    parsed = content.trim() ? (JSON.parse(content) as typeof parsed) : {};
  } catch {
    return content;
  }

  const apps = Array.isArray(parsed.apps) ? [...parsed.apps] : [];
  const idx = apps.findIndex((a) => a.Name.toLowerCase() === name.toLowerCase());

  if (action === "remove") {
    if (idx === -1) return content;
    apps.splice(idx, 1);
    parsed.apps = apps;
    return `${JSON.stringify(parsed, null, 2)}\n`;
  }

  const nextEntry: ScoopAppEntry = { Name: name, Source: bucket, ...(ver ? { Version: ver } : {}) };
  if (idx !== -1) apps[idx] = { ...apps[idx], ...nextEntry };
  else apps.push(nextEntry);
  parsed.apps = apps;
  return `${JSON.stringify(parsed, null, 2)}\n`;
}

/**
 * Safely mutates Windows Winget `packages.winget` / `winget.yaml` declarations.
 */
export function mutateWingetManifest(
  content: string,
  action: "add" | "remove",
  pkg: PackageSpec,
): string {
  const id = pkg.name.trim();
  const ver = cleanVersionSpec(pkg.version);
  const eol = content.includes("\r\n") ? "\r\n" : "\n";
  const idEsc = escapeRegex(id);
  const itemRegex = new RegExp(
    `^[ \\t]*-\\s*PackageIdentifier:\\s*${idEsc}\\s*\\r?\\n(?:^[ \\t]+(?!-\\s*PackageIdentifier:).*\\r?\\n?)*`,
    "gm",
  );

  if (action === "remove") {
    return content.replace(itemRegex, "");
  }

  const verLine = ver ? `          Version: ${ver}${eol}` : "";
  const entry = `      - PackageIdentifier: ${id}${eol}${verLine}`;
  if (itemRegex.test(content)) {
    return content.replace(itemRegex, entry);
  }

  const packagesHdr = /^([ \t]*)Packages:\s*\r?\n?/m;
  if (packagesHdr.test(content)) {
    return content.replace(packagesHdr, (hdr) => `${hdr}${entry}`);
  }

  const prefix = content.endsWith("\n") || content.length === 0 ? "" : eol;
  return (
    `${content}${prefix}Sources:${eol}` +
    `  - Packages:${eol}` +
    `${entry}` +
    `    SourceDetails:${eol}` +
    `      Name: winget${eol}`
  );
}

/**
 * Safely mutates Chocolatey `packages.config` XML manifest.
 */
export function mutateChocolateyConfig(
  content: string,
  action: "add" | "remove",
  pkg: PackageSpec,
): string {
  const id = pkg.name.trim();
  const ver = cleanVersionSpec(pkg.version);
  const iEsc = escapeRegex(id);
  const tagRegex = new RegExp(`[ \\t]*<package\\b[^>]*id=["']${iEsc}["'][^>]*/?>\\r?\\n?`, "gi");

  if (action === "remove") {
    return content.replace(tagRegex, "");
  }

  const eol = content.includes("\r\n") ? "\r\n" : "\n";
  const verAttr = ver ? ` version="${ver}"` : "";
  const existing = content.match(tagRegex);
  if (existing) {
    if (!ver) return content;
    let updated: string;
    if (/\bversion=/.test(existing[0])) {
      updated = existing[0].replace(/(\bversion=["'])[^"']*(["'])/i, `$1${ver}$2`);
    } else {
      const closeIdx = existing[0].lastIndexOf(">");
      if (closeIdx === -1) return content;
      const cutIdx = existing[0][closeIdx - 1] === "/" ? closeIdx - 1 : closeIdx;
      const head = existing[0].slice(0, cutIdx).replace(/[ \t]+$/, "");
      const tail = existing[0].slice(closeIdx + 1);
      updated = `${head} version="${ver}" />${tail}`;
    }
    return content.replace(existing[0], updated);
  }

  const closeMatch = content.match(/^([ \t]*)<\/packages>/m);
  if (closeMatch) {
    const indent = `${closeMatch[1]}  `;
    return content.replace(
      closeMatch[0],
      `${indent}<package id="${id}"${verAttr} />${eol}${closeMatch[0]}`,
    );
  }

  return `<?xml version="1.0" encoding="utf-8"?>${eol}<packages>${eol}  <package id="${id}"${verAttr} />${eol}</packages>${eol}`;
}

// ---------------------------------------------------------------------------
// 3. Linux: APT (Aptfile), DNF/YUM (rpms.in.yaml / dnf-packages.txt),
//           Pacman/AUR (PKGBUILD / aur-packages.txt), APK (APKBUILD / apk-packages.txt)
// ---------------------------------------------------------------------------

/** Safely mutates `Aptfile` / `apt-packages.txt` Debian/Ubuntu package lists. */
export function mutateAptfile(content: string, action: "add" | "remove", pkg: PackageSpec): string {
  return mutateLinePackageList(
    content,
    action,
    pkg.name.trim(),
    cleanVersionSpec(pkg.version),
    "=",
  );
}

/** Safely mutates Fedora/RHEL `rpms.in.yaml` or `dnf-packages.txt`. */
export function mutateDnfPackages(
  content: string,
  action: "add" | "remove",
  pkg: PackageSpec,
  manifestPath?: string,
): string {
  const pkgName = pkg.name.trim();
  const ver = cleanVersionSpec(pkg.version);
  const isYaml = manifestPath?.toLowerCase().endsWith(".yaml") || /^packages\s*:/m.test(content);

  if (!isYaml) {
    return mutateLinePackageList(content, action, pkgName, ver, "-");
  }

  const eol = content.includes("\r\n") ? "\r\n" : "\n";
  const pEsc = escapeRegex(pkgName);
  const yamlItemRegex = new RegExp(`^[ \\t]*-\\s*${pEsc}(?:-[0-9][^\\r\\n]*)?\\s*\\r?\\n?`, "gm");
  if (action === "remove") {
    return content.replace(yamlItemRegex, "");
  }

  const entry = ver ? `  - ${pkgName}-${ver}` : `  - ${pkgName}`;
  if (yamlItemRegex.test(content)) {
    return content.replace(new RegExp(`^[ \\t]*-\\s*${pEsc}(?:-[0-9][^\\r\\n]*)?$`, "m"), entry);
  }

  const hdr = /^packages:\s*\r?\n?/m;
  if (hdr.test(content)) {
    return content.replace(hdr, (h) => `${h}${entry}${eol}`);
  }
  const prefix = content.endsWith("\n") || content.length === 0 ? "" : eol;
  return `${content}${prefix}packages:${eol}${entry}${eol}`;
}

/** Safely mutates Arch `PKGBUILD` `depends=()` or `aur-packages.txt`. */
export function mutatePacmanManifest(
  content: string,
  action: "add" | "remove",
  pkg: PackageSpec,
  manifestPath?: string,
): string {
  const pkgName = pkg.name.trim();
  const ver = cleanVersionSpec(pkg.version);
  const isPkgbuild =
    manifestPath?.toLowerCase().endsWith("pkgbuild") || /^depends\s*=\s*\(/m.test(content);

  if (!isPkgbuild) {
    return mutateLinePackageList(content, action, pkgName, ver, "=");
  }

  const specStr = ver ? `${pkgName}>=${ver}` : pkgName;
  const arrayKey = pkg.isDev ? "makedepends" : "depends";
  const arrRegex = new RegExp(`^(${arrayKey}\\s*=\\s*\\()([^)]*)(\\))`, "m");
  const match = content.match(arrRegex);
  if (!match) {
    if (action === "remove") return content;
    const eol = content.includes("\r\n") ? "\r\n" : "\n";
    const prefix = content.endsWith("\n") || content.length === 0 ? "" : eol;
    return `${content}${prefix}${arrayKey}=('${specStr}')${eol}`;
  }

  const items = match[2]
    .split(/\s+/)
    .map((s) => s.replace(/^["']|["']$/g, "").trim())
    .filter(Boolean);
  const filtered = items.filter(
    (item) =>
      !item.startsWith(`${pkgName}>=`) && !item.startsWith(`${pkgName}=`) && item !== pkgName,
  );

  if (action === "remove") {
    const next = filtered.map((i) => `'${i}'`).join(" ");
    return content.replace(arrRegex, `$1${next}$3`);
  }

  filtered.push(specStr);
  const next = filtered.map((i) => `'${i}'`).join(" ");
  return content.replace(arrRegex, `$1${next}$3`);
}

/** Safely mutates Alpine `APKBUILD` `depends="..."` or `apk-packages.txt`. */
export function mutateApkManifest(
  content: string,
  action: "add" | "remove",
  pkg: PackageSpec,
  manifestPath?: string,
): string {
  const pkgName = pkg.name.trim();
  const ver = cleanVersionSpec(pkg.version);
  const isApkbuild =
    manifestPath?.toLowerCase().endsWith("apkbuild") || /^depends\s*=\s*["']/m.test(content);

  if (!isApkbuild) {
    return mutateLinePackageList(content, action, pkgName, ver, "=");
  }

  const specStr = ver ? `${pkgName}=${ver}` : pkgName;
  const fieldKey = pkg.isDev ? "makedepends" : "depends";
  const depRegex = new RegExp(`^(${fieldKey}\\s*=\\s*")([^"]*)(")`, "m");
  const match = content.match(depRegex);
  if (!match) {
    if (action === "remove") return content;
    const eol = content.includes("\r\n") ? "\r\n" : "\n";
    const prefix = content.endsWith("\n") || content.length === 0 ? "" : eol;
    return `${content}${prefix}${fieldKey}="${specStr}"${eol}`;
  }

  const items = match[2]
    .split(/\s+/)
    .map((s) => s.trim())
    .filter(Boolean)
    .filter((item) => !item.startsWith(`${pkgName}=`) && item !== pkgName);

  if (action === "add") {
    items.push(specStr);
  }
  return content.replace(depRegex, `$1${items.join(" ")}$3`);
}
