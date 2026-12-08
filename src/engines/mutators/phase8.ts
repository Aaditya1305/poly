import { findBalancedDelimiterEnd } from "../../strings.js";
import type { PackageSpec } from "../../types.js";
import { cleanVersionSpec, escapeRegex } from "./file-helpers.js";

// ---------------------------------------------------------------------------
// 1. Containers — Docker / OCI v2 Image Refs, Dockerfile & compose.yaml
// ---------------------------------------------------------------------------

export interface OciImageRef {
  registry: string;
  repository: string;
  tag: string;
  digest?: string;
}

/**
 * Parses an OCI/Docker image reference (`ghcr.io/org/app:1.2.3@sha256:...` or `nginx:1.27`).
 */
export function parseOciImageRef(image: string): OciImageRef {
  let raw = image.trim();
  let digest: string | undefined;
  const atIdx = raw.indexOf("@sha256:");
  if (atIdx !== -1) {
    digest = raw.slice(atIdx + 1);
    raw = raw.slice(0, atIdx);
  }

  let tag = "latest";
  const lastSlash = raw.lastIndexOf("/");
  const lastColon = raw.lastIndexOf(":");
  if (lastColon > lastSlash) {
    tag = raw.slice(lastColon + 1) || "latest";
    raw = raw.slice(0, lastColon);
  }

  const firstSlash = raw.indexOf("/");
  let registry = "registry-1.docker.io";
  let repository = raw;
  if (firstSlash !== -1) {
    const firstPart = raw.slice(0, firstSlash);
    if (firstPart.includes(".") || firstPart.includes(":") || firstPart === "localhost") {
      registry = firstPart === "docker.io" ? "registry-1.docker.io" : firstPart;
      repository = raw.slice(firstSlash + 1);
    }
  } else {
    repository = `library/${raw}`;
  }

  return { registry, repository, tag, digest };
}

function resolveDockerSpec(pkg: PackageSpec): { imageBase: string; formattedRef: string } {
  const imageBase = pkg.namespace
    ? `${pkg.namespace.replace(/^@/, "")}/${pkg.name}`
    : pkg.name.trim();
  const ver = pkg.version?.trim();
  if (!ver) return { imageBase, formattedRef: `${imageBase}:latest` };
  if (ver.startsWith("sha256:")) return { imageBase, formattedRef: `${imageBase}@${ver}` };
  return { imageBase, formattedRef: `${imageBase}:${ver}` };
}

/**
 * Safely updates `FROM` instructions in a `Dockerfile`.
 */
export function mutateDockerfile(
  content: string,
  action: "add" | "remove",
  pkg: PackageSpec,
): string {
  const { imageBase, formattedRef } = resolveDockerSpec(pkg);
  const eol = content.includes("\r\n") ? "\r\n" : "\n";
  const baseEsc = escapeRegex(imageBase);
  const fromRegex = new RegExp(
    `^([ \\t]*FROM\\s+(?:--platform=[^\\s]+\\s+)?)${baseEsc}(?::[^\\s@]+)?(?:@sha256:[a-fA-F0-9]+)?([ \\t]+AS\\s+[^\\r\\n]+)?\\s*$`,
    "gmi",
  );

  if (action === "remove") {
    const removeRegex = new RegExp(
      `^[ \\t]*FROM\\s+(?:--platform=[^\\s]+\\s+)?${baseEsc}(?::[^\\s@]+)?(?:@sha256:[a-fA-F0-9]+)?(?:[ \\t]+AS\\s+[^\\r\\n]+)?\\s*\\r?\\n?`,
      "gmi",
    );
    return content.replace(removeRegex, "");
  }

  if (fromRegex.test(content)) {
    return content.replace(
      new RegExp(
        `^([ \\t]*FROM\\s+(?:--platform=[^\\s]+\\s+)?)${baseEsc}(?::[^\\s@]+)?(?:@sha256:[a-fA-F0-9]+)?([ \\t]+AS\\s+[^\\r\\n]+)?\\s*$`,
        "gmi",
      ),
      (_full, prefix: string, stage?: string) => `${prefix}${formattedRef}${stage ?? ""}`,
    );
  }

  const prefix = content.endsWith("\n") ? "" : eol;
  return `${content}${prefix}FROM ${formattedRef}${eol}`;
}

/**
 * Safely mutates container `image:` references inside `compose.yaml` / `docker-compose.yml`.
 */
export function mutateComposeYaml(
  content: string,
  action: "add" | "remove",
  pkg: PackageSpec,
): string {
  const { imageBase, formattedRef } = resolveDockerSpec(pkg);
  const eol = content.includes("\r\n") ? "\r\n" : "\n";
  const baseEsc = escapeRegex(imageBase);
  const imageLineRegex = new RegExp(
    `^([ \\t]*image:\\s*["']?)${baseEsc}(?::[^"'\\s@]+)?(?:@sha256:[a-fA-F0-9]+)?(["']?)`,
    "gm",
  );

  if (action === "remove") {
    return content.replace(
      new RegExp(
        `^[ \\t]*[A-Za-z0-9_.-]+:\\s*\\r?\\n[ \\t]*image:\\s*["']?${baseEsc}(?::[^"'\\s@]+)?(?:@sha256:[a-fA-F0-9]+)?["']?\\s*\\r?\\n?`,
        "gm",
      ),
      "",
    );
  }

  if (imageLineRegex.test(content)) {
    return content.replace(
      new RegExp(
        `^([ \\t]*image:\\s*["']?)${baseEsc}(?::[^"'\\s@]+)?(?:@sha256:[a-fA-F0-9]+)?(["']?)`,
        "gm",
      ),
      `$1${formattedRef}$2`,
    );
  }

  const serviceKey =
    pkg.name
      .split("/")
      .pop()
      ?.replace(/[^a-zA-Z0-9_-]/g, "-") || "service";
  const servicesHdr = /^services:\s*\r?\n?/m;
  const entry = `  ${serviceKey}:${eol}    image: ${formattedRef}${eol}`;
  if (servicesHdr.test(content)) {
    return content.replace(servicesHdr, (hdr) => `${hdr}${entry}`);
  }
  const prefix = content.endsWith("\n") ? "" : eol;
  return `${content}${prefix}services:${eol}${entry}`;
}

/**
 * Queries OCI Registry v2 manifest HEAD endpoint for `Docker-Content-Digest` (with Bearer challenge support).
 */
export async function fetchOciManifestDigest(
  image: string,
  timeoutMs = 2500,
): Promise<string | null> {
  const { registry, repository, tag } = parseOciImageRef(image);
  const manifestUrl = `https://${registry}/v2/${repository}/manifests/${encodeURIComponent(tag)}`;
  const accept =
    "application/vnd.oci.image.index.v1+json, application/vnd.docker.distribution.manifest.list.v2+json, application/vnd.oci.image.manifest.v1+json, application/vnd.docker.distribution.manifest.v2+json";

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    let res = await fetch(manifestUrl, {
      method: "HEAD",
      signal: controller.signal,
      headers: { Accept: accept },
    });

    if (res.status === 401) {
      const challenge = res.headers.get("www-authenticate") ?? "";
      const realm = challenge.match(/realm="([^"]+)"/)?.[1];
      const service = challenge.match(/service="([^"]+)"/)?.[1];
      const scope = challenge.match(/scope="([^"]+)"/)?.[1] ?? `repository:${repository}:pull`;
      if (realm) {
        const tokenUrl = new URL(realm);
        if (service) tokenUrl.searchParams.set("service", service);
        tokenUrl.searchParams.set("scope", scope);
        const tokenRes = await fetch(tokenUrl.toString(), { signal: controller.signal });
        if (tokenRes.ok) {
          const tokenData = (await tokenRes.json()) as { token?: string; access_token?: string };
          const token = tokenData.token ?? tokenData.access_token;
          if (token) {
            res = await fetch(manifestUrl, {
              method: "HEAD",
              signal: controller.signal,
              headers: { Accept: accept, Authorization: `Bearer ${token}` },
            });
          }
        }
      }
    }

    clearTimeout(timer);
    if (!res.ok) return null;
    return res.headers.get("docker-content-digest") ?? null;
  } catch {
    clearTimeout(timer);
    return null;
  }
}

// ---------------------------------------------------------------------------
// 2. Terraform / OpenTofu (.tf HCL & .terraform.lock.hcl)
// ---------------------------------------------------------------------------

export interface TerraformProviderLock {
  source: string;
  version: string;
  constraints?: string;
}

/**
 * Parses `.terraform.lock.hcl` provider blocks.
 */
export function parseTerraformLockHcl(content: string): TerraformProviderLock[] {
  const results: TerraformProviderLock[] = [];
  const headerRegex = /^provider[ \t]+"([^"]+)"[ \t]*\{/gm;
  for (const m of content.matchAll(headerRegex)) {
    const source = m[1];
    if (m.index === undefined) continue;
    const openIdx = m.index + m[0].length - 1;
    const closeIdx = findBalancedDelimiterEnd(content, openIdx, "{", "}");
    if (closeIdx === -1) continue;
    const body = content.slice(openIdx + 1, closeIdx);
    const version = body.match(/^[ \t]*version[ \t]*=[ \t]*"([^"]+)"/m)?.[1];
    const constraints = body.match(/^[ \t]*constraints[ \t]*=[ \t]*"([^"]+)"/m)?.[1];
    if (source && version) {
      results.push({ source, version, constraints });
    }
  }
  return results;
}

/**
 * Safely mutates Terraform / OpenTofu `.tf` `required_providers` or `module` HCL blocks.
 */
export function mutateTerraformHcl(
  content: string,
  action: "add" | "remove",
  pkg: PackageSpec,
): string {
  const full = pkg.namespace ? `${pkg.namespace.replace(/^@/, "")}/${pkg.name}` : pkg.name.trim();
  const ver = cleanVersionSpec(pkg.version);
  const eol = content.includes("\r\n") ? "\r\n" : "\n";
  const segments = full.split("/").filter(Boolean);

  // Module blocks when 3+ segments (namespace/name/provider)
  if (segments.length >= 3 && !full.includes(".")) {
    const modName = segments[1].replace(/[^a-zA-Z0-9_-]/g, "_");
    const mEsc = escapeRegex(modName);
    const modBlockRegex = new RegExp(
      `^[ \\t]*module\\s+"${mEsc}"\\s*\\{[\\s\\S]*?^\\}\\r?\\n?`,
      "gm",
    );
    if (action === "remove") {
      return content.replace(modBlockRegex, "");
    }
    const existing = content.match(modBlockRegex);
    if (existing) {
      const updated = ver
        ? existing[0].replace(/(version\s*=\s*")[^"]*(")/, `$1~> ${ver}$2`)
        : existing[0];
      return content.replace(existing[0], updated);
    }
    const verLine = ver ? `${eol}  version = "~> ${ver}"` : "";
    const block = `module "${modName}" {${eol}  source  = "${full}"${verLine}${eol}}${eol}`;
    const prefix = content.endsWith("\n") ? "" : eol;
    return `${content}${prefix}${block}`;
  }

  // Provider blocks inside required_providers
  const source = full.includes("/") ? full : `hashicorp/${full}`;
  const localName = segments[segments.length - 1] ?? full;
  const lEsc = escapeRegex(localName);
  const provBlockRegex = new RegExp(`[ \\t]*${lEsc}\\s*=\\s*\\{[^}]*\\}\\r?\\n?`, "m");

  if (action === "remove") {
    return content.replace(provBlockRegex, "");
  }

  const versionExpr = ver ? `~> ${ver}` : ">= 0.1.0";
  const existing = content.match(provBlockRegex);
  if (existing) {
    const updated = existing[0].replace(/(version\s*=\s*")[^"]*(")/, `$1${versionExpr}$2`);
    return content.replace(existing[0], updated);
  }

  const reqProvHdr = /^([ \t]*)required_providers[ \t]*\{[ \t]*\r?\n?/m;
  const match = content.match(reqProvHdr);
  if (match) {
    const base = match[1] ?? "  ";
    const entryIndent = `${base}  `;
    const propIndent = `${entryIndent}  `;
    const block =
      `${entryIndent}${localName} = {${eol}` +
      `${propIndent}source  = "${source}"${eol}` +
      `${propIndent}version = "${versionExpr}"${eol}` +
      `${entryIndent}}${eol}`;
    return content.replace(reqProvHdr, (hdr) => `${hdr}${block}`);
  }

  const prefix = content.endsWith("\n") ? "" : eol;
  return (
    `${content}${prefix}terraform {${eol}` +
    `  required_providers {${eol}` +
    `    ${localName} = {${eol}` +
    `      source  = "${source}"${eol}` +
    `      version = "${versionExpr}"${eol}` +
    `    }${eol}` +
    `  }${eol}` +
    `}${eol}`
  );
}

// ---------------------------------------------------------------------------
// 3. Helm (Chart.yaml)
// ---------------------------------------------------------------------------

/**
 * Safely mutates Helm `Chart.yaml` `dependencies:` list.
 */
function resolveHelmRepoUrl(namespace?: string): string {
  const cleanNs = namespace?.replace(/^@/, "").trim();
  if (!cleanNs) return "https://charts.bitnami.com/bitnami";
  if (cleanNs.startsWith("http") || cleanNs.startsWith("oci://")) return cleanNs;
  return `https://charts.${cleanNs}.com/${cleanNs}`;
}

export function mutateChartYaml(
  content: string,
  action: "add" | "remove",
  pkg: PackageSpec,
): string {
  const chartName = pkg.name.trim();
  const ver = cleanVersionSpec(pkg.version);
  const repo = resolveHelmRepoUrl(pkg.namespace);
  const eol = content.includes("\r\n") ? "\r\n" : "\n";
  const cEsc = escapeRegex(chartName);
  const itemRegex = new RegExp(
    `^[ \\t]*-\\s*name:\\s*["']?${cEsc}["']?\\s*\\r?\\n(?:^[ \\t]+(?!-\\s*name:).*\\r?\\n?)*`,
    "gm",
  );

  if (action === "remove") {
    return content.replace(itemRegex, "");
  }

  const existing = content.match(itemRegex);
  if (existing && ver) {
    const updated = existing[0].replace(/(version:\s*["']?)([^"'\r\n]+)(["']?)/, `$1${ver}$3`);
    return content.replace(existing[0], updated);
  }

  const block =
    `  - name: ${chartName}${eol}` +
    `    version: "${ver ?? "*"}"${eol}` +
    `    repository: "${repo}"${eol}`;
  const depsHdr = /^dependencies:\s*\r?\n?/m;
  if (depsHdr.test(content)) {
    return content.replace(depsHdr, (hdr) => `${hdr}${block}`);
  }

  const prefix = content.endsWith("\n") ? "" : eol;
  return `${content}${prefix}dependencies:${eol}${block}`;
}

// ---------------------------------------------------------------------------
// 4. Ansible Galaxy (requirements.yml)
// ---------------------------------------------------------------------------

/**
 * Safely mutates Ansible `requirements.yml` (`collections:` / `roles:`).
 */
export function mutateAnsibleRequirementsYaml(
  content: string,
  action: "add" | "remove",
  pkg: PackageSpec,
): string {
  const fullName = pkg.namespace
    ? `${pkg.namespace.replace(/^@/, "")}.${pkg.name}`
    : pkg.name.trim();
  const ver = cleanVersionSpec(pkg.version);
  const eol = content.includes("\r\n") ? "\r\n" : "\n";
  const section = pkg.isDev ? "roles" : "collections";
  const nEsc = escapeRegex(fullName);

  const objRegex = new RegExp(
    `^[ \\t]*-\\s*name:\\s*["']?${nEsc}["']?\\s*\\r?\\n(?:^[ \\t]+(?!-\\s*).*\\r?\\n?)*`,
    "gm",
  );
  const strRegex = new RegExp(`^[ \\t]*-\\s*["']?${nEsc}["']?\\s*\\r?\\n?`, "gm");

  if (action === "remove") {
    return content.replace(objRegex, "").replace(strRegex, "");
  }

  const verLine = ver ? `    version: ">=${ver}"${eol}` : "";
  const entry = `  - name: ${fullName}${eol}${verLine}`;

  if (objRegex.test(content)) {
    return content.replace(objRegex, entry);
  }
  if (strRegex.test(content)) {
    return content.replace(strRegex, entry);
  }

  const secHdr = new RegExp(`^${section}:\\s*\\r?\\n?`, "m");
  if (secHdr.test(content)) {
    return content.replace(secHdr, (hdr) => `${hdr}${entry}`);
  }

  const prefix = content.endsWith("\n") ? "" : eol;
  return `${content}${prefix}${section}:${eol}${entry}`;
}

// ---------------------------------------------------------------------------
// 5. Unity OpenUPM (Packages/manifest.json)
// ---------------------------------------------------------------------------

interface ScopedRegistryEntry {
  name?: string;
  url?: string;
  scopes?: string[];
  [key: string]: unknown;
}

/**
 * Safely mutates Unity `Packages/manifest.json` (`dependencies` + OpenUPM `scopedRegistries`).
 */
export function mutateUnityManifestJson(
  content: string,
  action: "add" | "remove",
  pkg: PackageSpec,
): string {
  const pkgName = pkg.name.trim();
  const ver = cleanVersionSpec(pkg.version) ?? "1.0.0";

  let parsed: {
    dependencies?: Record<string, string>;
    scopedRegistries?: ScopedRegistryEntry[];
    [k: string]: unknown;
  };
  try {
    parsed = content.trim() ? (JSON.parse(content) as typeof parsed) : {};
  } catch {
    return content;
  }

  const deps = { ...(parsed.dependencies ?? {}) };
  if (action === "remove") {
    if (!(pkgName in deps)) return content;
    delete deps[pkgName];
    parsed.dependencies = deps;
    return `${JSON.stringify(parsed, null, 2)}\n`;
  }

  deps[pkgName] = ver;
  parsed.dependencies = deps;

  if (!pkgName.startsWith("com.unity.")) {
    const registries = Array.isArray(parsed.scopedRegistries) ? [...parsed.scopedRegistries] : [];
    const openUpmUrl = "https://package.openupm.com";
    const scopePrefix = pkgName.split(".").slice(0, 2).join(".") || pkgName;
    let openUpm = registries.find((r) => r.url === openUpmUrl);
    if (!openUpm) {
      openUpm = { name: "package.openupm.com", url: openUpmUrl, scopes: [scopePrefix] };
      registries.push(openUpm);
    } else {
      const scopes = Array.isArray(openUpm.scopes) ? [...openUpm.scopes] : [];
      if (!scopes.includes(scopePrefix) && !scopes.includes(pkgName)) {
        scopes.push(scopePrefix);
      }
      openUpm.scopes = scopes;
    }
    parsed.scopedRegistries = registries;
  }

  return `${JSON.stringify(parsed, null, 2)}\n`;
}

// ---------------------------------------------------------------------------
// 6. Godot Asset Library (project.godot & addons/<name>/plugin.cfg)
// ---------------------------------------------------------------------------

/**
 * Safely mutates `addons/<name>/plugin.cfg` or `project.godot` (`[editor_plugins]` enabled list).
 */
export function mutateGodotManifest(
  content: string,
  action: "add" | "remove",
  pkg: PackageSpec,
  manifestPath?: string,
): string {
  const pluginName = pkg.name.trim();
  const ver = cleanVersionSpec(pkg.version);
  const eol = content.includes("\r\n") ? "\r\n" : "\n";

  if (manifestPath?.toLowerCase().endsWith("plugin.cfg") || /^\[plugin\]/m.test(content)) {
    if (action === "remove") return content;
    if (!ver) return content;
    if (/^version\s*=/m.test(content)) {
      return content.replace(/^version\s*=\s*["'][^"']*["']/m, `version="${ver}"`);
    }
    const prefix = content.endsWith("\n") ? "" : eol;
    return `${content}${prefix}version="${ver}"${eol}`;
  }

  const pluginPath = `res://addons/${pluginName}/plugin.cfg`;
  const enabledMatch = content.match(/^enabled=PackedStringArray\(([^)]*)\)/m);

  if (enabledMatch) {
    const items = enabledMatch[1]
      .split(",")
      .map((s) => s.trim().replace(/^["']|["']$/g, ""))
      .filter(Boolean);
    const exists = items.includes(pluginPath);

    if (action === "remove") {
      if (!exists) return content;
      const next = items.filter((item) => item !== pluginPath);
      const formatted = next.map((item) => `"${item}"`).join(", ");
      return content.replace(enabledMatch[0], `enabled=PackedStringArray(${formatted})`);
    }

    if (exists) return content;
    const formatted = [...items, pluginPath].map((item) => `"${item}"`).join(", ");
    return content.replace(enabledMatch[0], `enabled=PackedStringArray(${formatted})`);
  }

  if (action === "remove") return content;

  if (/^\[editor_plugins\]/m.test(content)) {
    return content.replace(
      /^\[editor_plugins\]\s*\r?\n?/m,
      `[editor_plugins]${eol}${eol}enabled=PackedStringArray("${pluginPath}")${eol}`,
    );
  }

  const prefix = content.endsWith("\n") ? "" : eol;
  return `${content}${prefix}${eol}[editor_plugins]${eol}${eol}enabled=PackedStringArray("${pluginPath}")${eol}`;
}
