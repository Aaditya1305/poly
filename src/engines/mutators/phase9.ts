import type { PackageSpec } from "../../types.js";
import { cleanVersionSpec, escapeRegex } from "./file-helpers.js";
import { findMatchingBraceEnd, splitOwnerRepo } from "./phase7.js";

// ---------------------------------------------------------------------------
// 1. Bazel Central Registry — MODULE.bazel Starlark Mutator
// ---------------------------------------------------------------------------

/**
 * Safely mutates Starlark `MODULE.bazel` `bazel_dep(...)` declarations.
 */
export function mutateBazelModule(
  content: string,
  action: "add" | "remove",
  pkg: PackageSpec,
): string {
  const modName = pkg.name.trim();
  const ver = cleanVersionSpec(pkg.version);
  const eol = content.includes("\r\n") ? "\r\n" : "\n";
  const mEsc = escapeRegex(modName);
  const depRegex = new RegExp(
    `[ \\t]*bazel_dep\\(\\s*name\\s*=\\s*["']${mEsc}["'][^)]*\\)\\r?\\n?`,
    "m",
  );

  if (action === "remove") {
    return content.replace(depRegex, "");
  }

  const existing = content.match(depRegex);
  if (existing) {
    if (!ver) return content;
    const updated = /version\s*=/.test(existing[0])
      ? existing[0].replace(/(version\s*=\s*["'])[^"']*(["'])/, `$1${ver}$2`)
      : existing[0].replace(/\)$/, `, version = "${ver}")`);
    return content.replace(existing[0], updated);
  }

  const verPart = ver ? `, version = "${ver}"` : "";
  const devPart = pkg.isDev ? ", dev_dependency = True" : "";
  const line = `bazel_dep(name = "${modName}"${verPart}${devPart})${eol}`;
  const prefix = content.endsWith("\n") ? "" : eol;
  return `${content}${prefix}${line}`;
}

// ---------------------------------------------------------------------------
// 2. Nixpkgs / Flakes — flake.nix Mutator & flake.lock JSON Graph Parser
// ---------------------------------------------------------------------------

export interface FlakeLockInputNode {
  name: string;
  type: string;
  owner?: string;
  repo?: string;
  rev?: string;
  lastModified?: number;
  narHash?: string;
}

/**
 * Parses `flake.lock` JSON graph into concrete locked input nodes.
 */
export function parseFlakeLock(content: string): FlakeLockInputNode[] {
  let parsed: {
    nodes?: Record<
      string,
      {
        inputs?: Record<string, string | string[]>;
        locked?: {
          type?: string;
          owner?: string;
          repo?: string;
          rev?: string;
          lastModified?: number;
          narHash?: string;
        };
      }
    >;
  };
  try {
    parsed = JSON.parse(content) as typeof parsed;
  } catch {
    return [];
  }

  const nodes = parsed.nodes ?? {};
  const rootInputs = nodes.root?.inputs ?? {};
  const results: FlakeLockInputNode[] = [];

  for (const [inputName, targetKey] of Object.entries(rootInputs)) {
    const key = Array.isArray(targetKey) ? targetKey[0] : targetKey;
    const locked = key ? nodes[key]?.locked : undefined;
    if (!locked) continue;
    results.push({
      name: inputName,
      type: locked.type ?? "unknown",
      owner: locked.owner,
      repo: locked.repo,
      rev: locked.rev,
      lastModified: locked.lastModified,
      narHash: locked.narHash,
    });
  }
  return results;
}

function buildFlakeInputUrl(pkg: PackageSpec): string {
  const { owner, repo } = splitOwnerRepo(pkg);
  const ref = cleanVersionSpec(pkg.version);
  if (repo === "nixpkgs" && !owner) {
    const branch = ref ?? "nixos-unstable";
    return `github:NixOS/nixpkgs/${branch}`;
  }
  if (owner) {
    return ref ? `github:${owner}/${repo}/${ref}` : `github:${owner}/${repo}`;
  }
  return ref ? `github:NixOS/${repo}/${ref}` : `github:NixOS/${repo}`;
}

/**
 * Safely mutates `flake.nix` `inputs` declarations (`inputs.<name>.url` or `inputs = { ... };`).
 */
export function mutateFlakeNix(
  content: string,
  action: "add" | "remove",
  pkg: PackageSpec,
): string {
  const { repo } = splitOwnerRepo(pkg);
  const inputName = repo.trim();
  const nEsc = escapeRegex(inputName);
  const eol = content.includes("\r\n") ? "\r\n" : "\n";
  const url = buildFlakeInputUrl(pkg);

  const flatRegex = new RegExp(`^[ \\t]*inputs\\.${nEsc}\\.url\\s*=\\s*"[^"]*";\\r?\\n?`, "m");
  const nestedLineRegex = new RegExp(`^[ \\t]*${nEsc}\\.url\\s*=\\s*"[^"]*";\\r?\\n?`, "m");

  if (action === "remove") {
    let next = content.replace(flatRegex, "").replace(nestedLineRegex, "");
    const blockStart = next.search(new RegExp(`^[ \\t]*${nEsc}\\s*=\\s*\\{`, "m"));
    if (blockStart !== -1) {
      const openIdx = next.indexOf("{", blockStart);
      const closeIdx = findMatchingBraceEnd(next, openIdx);
      if (closeIdx !== -1) {
        let end = closeIdx + 1;
        if (next[end] === ";") end++;
        if (next.slice(end).startsWith("\r\n")) end += 2;
        else if (next[end] === "\n") end += 1;
        next = `${next.slice(0, blockStart)}${next.slice(end)}`;
      }
    }
    return next;
  }

  if (flatRegex.test(content)) {
    return content.replace(
      new RegExp(`^([ \\t]*inputs\\.${nEsc}\\.url\\s*=\\s*")[^"]*(";)`, "m"),
      `$1${url}$2`,
    );
  }
  if (nestedLineRegex.test(content)) {
    return content.replace(
      new RegExp(`^([ \\t]*${nEsc}\\.url\\s*=\\s*")[^"]*(";)`, "m"),
      `$1${url}$2`,
    );
  }

  const inputsIdx = content.search(/\binputs\s*=\s*\{/);
  if (inputsIdx !== -1) {
    const openIdx = content.indexOf("{", inputsIdx);
    const closeIdx = findMatchingBraceEnd(content, openIdx);
    if (closeIdx !== -1) {
      const line = `    ${inputName}.url = "${url}";${eol}`;
      const beforeClose = content.slice(0, closeIdx);
      const lastNl = beforeClose.lastIndexOf("\n");
      const pos = lastNl > openIdx ? lastNl + 1 : closeIdx;
      const sep = pos === closeIdx ? eol : "";
      return `${content.slice(0, pos)}${sep}${line}${content.slice(pos)}`;
    }
  }

  const prefix = content.endsWith("\n") ? "" : eol;
  return `${content}${prefix}  inputs.${inputName}.url = "${url}";${eol}`;
}

// ---------------------------------------------------------------------------
// 3. GNU Guix — manifest.scm & channels.scm
// ---------------------------------------------------------------------------

/**
 * Safely mutates GNU Guix `manifest.scm` or `channels.scm`.
 */
export function mutateGuixManifest(
  content: string,
  action: "add" | "remove",
  pkg: PackageSpec,
  manifestPath?: string,
): string {
  const pkgName = pkg.name.trim();
  const ver = cleanVersionSpec(pkg.version);
  const eol = content.includes("\r\n") ? "\r\n" : "\n";
  const isChannels =
    manifestPath?.toLowerCase().endsWith("channels.scm") || /\(channel\b/.test(content);

  if (isChannels) {
    const cEsc = escapeRegex(pkgName);
    const channelRegex = new RegExp(
      `[ \\t]*\\(channel[\\s\\S]*?\\(name\\s+'${cEsc}\\)[\\s\\S]*?\\)\\r?\\n?`,
      "m",
    );
    if (action === "remove") {
      return content.replace(channelRegex, "");
    }
    const repoUrl = pkg.namespace
      ? `https://github.com/${pkg.namespace.replace(/^@/, "")}/${pkgName}`
      : `https://git.savannah.gnu.org/git/${pkgName}.git`;
    const branchPart = ver ? `${eol}        (branch "${ver}")` : "";
    const entry = `  (channel${eol}    (name '${pkgName})${eol}    (url "${repoUrl}")${branchPart})${eol}`;

    if (channelRegex.test(content)) {
      return content.replace(channelRegex, entry);
    }
    const closeListIdx = content.lastIndexOf(")");
    if (closeListIdx !== -1) {
      return `${content.slice(0, closeListIdx)}${eol}${entry}${content.slice(closeListIdx)}`;
    }
    return `${content}${eol}${entry}`;
  }

  // manifest.scm: specifications->manifest (list "pkg" ...)
  const pEsc = escapeRegex(pkgName);
  const itemRegex = new RegExp(`[ \\t]*"${pEsc}(?:@[^"]*)?"`, "g");
  if (action === "remove") {
    return content.replace(new RegExp(`[ \\t]*"${pEsc}(?:@[^"]*)?"\\r?\\n?`, "g"), "");
  }

  const specStr = ver ? `"${pkgName}@${ver}"` : `"${pkgName}"`;
  if (itemRegex.test(content)) {
    return content.replace(new RegExp(`"${pEsc}(?:@[^"]*)?"`, "g"), specStr);
  }

  const listCloseIdx = content.lastIndexOf(")");
  const manifestCloseIdx = content.indexOf(")", content.search(/\(list\b/));
  const insertAt = manifestCloseIdx !== -1 ? manifestCloseIdx : listCloseIdx;
  if (insertAt !== -1) {
    return `${content.slice(0, insertAt)}${eol}    ${specStr}${content.slice(insertAt)}`;
  }

  const prefix = content.endsWith("\n") ? "" : eol;
  return `${content}${prefix}(specifications->manifest (list ${specStr}))${eol}`;
}
