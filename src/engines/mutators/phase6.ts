import fs from "node:fs";
import path from "node:path";
import type { PackageSpec } from "../../types.js";
import { cleanVersionSpec } from "./file-helpers.js";

/**
 * Normalizes a VS Code / Open VSX extension identifier (`publisher.extension`).
 * Supports `publisher.extension`, `@publisher/extension`, or `publisher/extension`.
 */
export function normalizeExtensionId(pkg: PackageSpec): string {
  const rawName = pkg.name.trim();
  if (pkg.namespace) {
    const pub = pkg.namespace.replace(/^@/, "").trim();
    return `${pub}.${rawName}`;
  }
  if (rawName.includes("/")) {
    const [pub, ext] = rawName.replace(/^@/, "").split("/", 2);
    return `${pub}.${ext}`;
  }
  return rawName;
}

/**
 * Safely mutates `.vscode/extensions.json` (`recommendations` array).
 */
export function mutateVscodeExtensionsJson(
  content: string,
  action: "add" | "remove",
  pkg: PackageSpec,
): string {
  const extId = normalizeExtensionId(pkg);
  let parsed: {
    recommendations?: string[];
    unwantedRecommendations?: string[];
    [key: string]: unknown;
  };
  try {
    parsed = content.trim() ? (JSON.parse(content) as typeof parsed) : {};
  } catch {
    return content;
  }

  const recs = Array.isArray(parsed.recommendations) ? [...parsed.recommendations] : [];
  const lowerTarget = extId.toLowerCase();
  const idx = recs.findIndex((item) => item.toLowerCase() === lowerTarget);

  if (action === "remove") {
    if (idx === -1) return content;
    recs.splice(idx, 1);
    parsed.recommendations = recs;
    return `${JSON.stringify(parsed, null, 2)}\n`;
  }

  if (idx !== -1) return content;
  recs.push(extId);
  parsed.recommendations = recs;
  return `${JSON.stringify(parsed, null, 2)}\n`;
}

/**
 * Normalizes MCP server identifier (`namespace/name` or `name`).
 */
export function normalizeMcpServerName(pkg: PackageSpec): string {
  if (pkg.namespace) {
    return `${pkg.namespace}/${pkg.name}`;
  }
  return pkg.name.trim();
}

/**
 * Safely mutates MCP manifests (`server.json`, `.mcp.json`, `mcp_config.json`).
 */
export function mutateMcpManifest(
  content: string,
  action: "add" | "remove",
  pkg: PackageSpec,
  manifestPath?: string,
): string {
  const fullName = normalizeMcpServerName(pkg);
  const shortKey = pkg.name.trim();
  const version = cleanVersionSpec(pkg.version);
  const fileName = manifestPath ? path.basename(manifestPath).toLowerCase() : "";

  let parsed: Record<string, unknown>;
  try {
    parsed = content.trim() ? (JSON.parse(content) as Record<string, unknown>) : {};
  } catch {
    return content;
  }

  if (fileName === "server.json" || Array.isArray(parsed.packages)) {
    const packages = Array.isArray(parsed.packages)
      ? ([...parsed.packages] as Array<Record<string, unknown>>)
      : [];
    const idx = packages.findIndex(
      (entry) => String(entry.identifier ?? "").toLowerCase() === fullName.toLowerCase(),
    );

    if (action === "remove") {
      if (idx === -1) return content;
      packages.splice(idx, 1);
      parsed.packages = packages;
      return `${JSON.stringify(parsed, null, 2)}\n`;
    }

    const nextEntry: Record<string, unknown> = {
      registryType: "npm",
      identifier: fullName,
      ...(version ? { version } : {}),
    };
    if (idx !== -1) {
      packages[idx] = { ...packages[idx], ...nextEntry };
    } else {
      packages.push(nextEntry);
    }
    parsed.packages = packages;
    return `${JSON.stringify(parsed, null, 2)}\n`;
  }

  const servers =
    parsed.mcpServers && typeof parsed.mcpServers === "object"
      ? ({ ...(parsed.mcpServers as Record<string, unknown>) } as Record<string, unknown>)
      : {};

  if (action === "remove") {
    const matchKey = Object.keys(servers).find(
      (k) => k === shortKey || k === fullName || k.toLowerCase() === shortKey.toLowerCase(),
    );
    if (!matchKey) return content;
    delete servers[matchKey];
    parsed.mcpServers = servers;
    return `${JSON.stringify(parsed, null, 2)}\n`;
  }

  const npmSpec = version ? `${fullName}@${version}` : fullName;
  const serverKey = shortKey.replace(/[^a-zA-Z0-9._-]+/g, "-");
  servers[serverKey] = {
    command: "npx",
    args: ["-y", npmSpec],
  };
  parsed.mcpServers = servers;
  return `${JSON.stringify(parsed, null, 2)}\n`;
}

/**
 * Formats an Rscript expression for Bioconductor package management via `BiocManager`.
 */
export function formatBioconductorInstallScript(
  pkg: PackageSpec,
  action: "add" | "remove",
): string {
  const pkgName = pkg.name.trim();
  if (action === "remove") {
    return `remove.packages('${pkgName}')`;
  }
  const version = cleanVersionSpec(pkg.version);
  if (version) {
    return `BiocManager::install('${pkgName}', version = '${version}', update = FALSE, ask = FALSE)`;
  }
  return `BiocManager::install('${pkgName}', update = FALSE, ask = FALSE)`;
}

/**
 * Safely mutates an R `DESCRIPTION` manifest for Bioconductor packages (Imports + Remotes).
 */
export function mutateBioconductorDescription(
  content: string,
  action: "add" | "remove",
  pkg: PackageSpec,
): string {
  const eol = content.includes("\r\n") ? "\r\n" : "\n";
  const pkgName = pkg.name.trim();
  const ver = cleanVersionSpec(pkg.version);
  const specEntry = ver ? `${pkgName} (>= ${ver})` : pkgName;

  if (action === "remove") {
    const lines = content.split(/\r?\n/);
    const filtered = lines.filter((line) => {
      const trimmed = line.trim().replace(/,$/, "");
      return !trimmed.startsWith(pkgName) || /^(?:Package|Title|Version|biocViews)\s*:/i.test(line);
    });
    const next = filtered.join(eol);
    return next === content ? content : next;
  }

  let next = content;
  const importsRegex = /^(Imports:\s*)([^\r\n]*(?:\r?\n[ \t]+[^\r\n]*)*)/m;
  if (importsRegex.test(next)) {
    next = next.replace(importsRegex, (full, header, body) => {
      if (new RegExp(`\\b${pkgName}\\b`).test(body)) {
        return full;
      }
      const cleanBody = body.trimEnd();
      if (!cleanBody) {
        return `${header}${eol}    ${specEntry}`;
      }
      return `${header}${cleanBody},${eol}    ${specEntry}`;
    });
  } else {
    const suffix = next.endsWith("\n") ? "" : eol;
    next = `${next}${suffix}Imports:${eol}    ${specEntry}${eol}`;
  }

  if (!/^biocViews\s*:/im.test(next)) {
    const suffix = next.endsWith("\n") ? "" : eol;
    next = `${next}${suffix}biocViews: Software${eol}`;
  }

  return next;
}

/**
 * Safely mutates Haskell `stack.yaml` (`resolver` snapshots or `extra-deps`).
 */
export function mutateStackYaml(
  content: string,
  action: "add" | "remove",
  pkg: PackageSpec,
): string {
  const eol = content.includes("\r\n") ? "\r\n" : "\n";
  const name = pkg.name.trim();
  const ver = cleanVersionSpec(pkg.version);
  const isSnapshot = /^(?:lts-\d+\.\d+|nightly-\d{4}-\d{2}-\d{2})$/i.test(name);

  if (isSnapshot) {
    if (action === "remove") return content;
    if (/^resolver\s*:/m.test(content)) {
      return content.replace(/^resolver\s*:.*$/m, `resolver: ${name}`);
    }
    const prefix = content.endsWith("\n") ? "" : eol;
    return `${content}${prefix}resolver: ${name}${eol}`;
  }

  const depSpec = ver ? `${name}-${ver}` : name;
  const entryRegex = new RegExp(`^[ \\t]*-\\s*${name}(?:-[0-9][A-Za-z0-9._-]*)?\\s*\\r?\\n?`, "gm");

  if (action === "remove") {
    return content.replace(entryRegex, "");
  }

  if (entryRegex.test(content)) {
    return content.replace(
      new RegExp(`^([ \\t]*-\\s*)${name}(?:-[0-9][A-Za-z0-9._-]*)?`, "m"),
      `$1${depSpec}`,
    );
  }

  const extraDepsHeader = /^extra-deps:\s*\r?\n?/m;
  if (extraDepsHeader.test(content)) {
    return content.replace(extraDepsHeader, (hdr) => `${hdr}  - ${depSpec}${eol}`);
  }

  const prefix = content.endsWith("\n") ? "" : eol;
  return `${content}${prefix}extra-deps:${eol}  - ${depSpec}${eol}`;
}

/**
 * Safely mutates Expo `app.json` / `app.config.json` (`expo.plugins` array).
 */
export function mutateExpoAppConfig(
  content: string,
  action: "add" | "remove",
  pkg: PackageSpec,
): string {
  const pluginName = pkg.namespace ? `${pkg.namespace}/${pkg.name}` : pkg.name.trim();
  let parsed: {
    expo?: { sdkVersion?: string; plugins?: unknown[]; [key: string]: unknown };
    [key: string]: unknown;
  };
  try {
    parsed = content.trim() ? (JSON.parse(content) as typeof parsed) : {};
  } catch {
    return content;
  }

  const expoObj = parsed.expo && typeof parsed.expo === "object" ? { ...parsed.expo } : {};
  const plugins = Array.isArray(expoObj.plugins) ? [...expoObj.plugins] : [];

  const matchesPlugin = (entry: unknown): boolean => {
    if (typeof entry === "string") return entry === pluginName;
    if (Array.isArray(entry) && typeof entry[0] === "string") return entry[0] === pluginName;
    return false;
  };

  const idx = plugins.findIndex(matchesPlugin);
  if (action === "remove") {
    if (idx === -1) return content;
    plugins.splice(idx, 1);
    expoObj.plugins = plugins;
    parsed.expo = expoObj;
    return `${JSON.stringify(parsed, null, 2)}\n`;
  }

  if (idx !== -1) return content;
  plugins.push(pluginName);
  expoObj.plugins = plugins;
  parsed.expo = expoObj;
  return `${JSON.stringify(parsed, null, 2)}\n`;
}

export interface ExpoCompatibilityIssue {
  package: string;
  severity: "warning" | "error";
  message: string;
}

export interface ExpoCompatibilityReport {
  expoVersion?: string;
  sdkMajor?: number;
  expectedReactNative?: string;
  actualReactNative?: string;
  pluginsConfigured: string[];
  issues: ExpoCompatibilityIssue[];
  compatible: boolean;
}

const EXPO_SDK_RN_MATRIX: Record<number, string> = {
  49: "0.72",
  50: "0.73",
  51: "0.74",
  52: "0.76",
  53: "0.79",
};

/**
 * Inspects Expo SDK <-> React Native directory compatibility and `app.json` / `app.config.*` plugins.
 */
export function inspectExpoCompatibility(cwd: string): ExpoCompatibilityReport {
  const issues: ExpoCompatibilityIssue[] = [];
  let expoVersion: string | undefined;
  let actualReactNative: string | undefined;
  const pluginsConfigured: string[] = [];
  const allDeps: Record<string, string> = {};

  const pkgPath = path.join(cwd, "package.json");
  if (fs.existsSync(pkgPath)) {
    try {
      const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf-8")) as {
        dependencies?: Record<string, string>;
        devDependencies?: Record<string, string>;
      };
      Object.assign(allDeps, pkg.dependencies ?? {}, pkg.devDependencies ?? {});
      expoVersion = allDeps.expo;
      actualReactNative = allDeps["react-native"];
    } catch {
      issues.push({
        package: "package.json",
        severity: "error",
        message: "Malformed package.json prevents Expo SDK compatibility verification",
      });
    }
  }

  let configSdkVersion: string | undefined;
  for (const cfgFile of ["app.json", "app.config.json", "app.config.ts", "app.config.js"]) {
    const cfgPath = path.join(cwd, cfgFile);
    if (!fs.existsSync(cfgPath)) continue;
    const raw = fs.readFileSync(cfgPath, "utf-8");

    if (cfgFile.endsWith(".json")) {
      try {
        const json = JSON.parse(raw) as {
          expo?: { sdkVersion?: string; plugins?: unknown[] };
          sdkVersion?: string;
          plugins?: unknown[];
        };
        const root = json.expo ?? json;
        configSdkVersion = configSdkVersion ?? root.sdkVersion;
        for (const p of root.plugins ?? []) {
          if (typeof p === "string") pluginsConfigured.push(p);
          else if (Array.isArray(p) && typeof p[0] === "string") pluginsConfigured.push(p[0]);
        }
      } catch {
        issues.push({
          package: cfgFile,
          severity: "error",
          message: `Malformed ${cfgFile} prevents plugin validation`,
        });
      }
    } else {
      // Static plugin extraction from app.config.ts / app.config.js
      const pluginsMatch = raw.match(/plugins\s*:\s*\[([\s\S]*?)\]/);
      if (pluginsMatch?.[1]) {
        for (const m of pluginsMatch[1].matchAll(/["']([^"']+)["']/g)) {
          if (m[1]) pluginsConfigured.push(m[1]);
        }
      }
      const sdkMatch = raw.match(/sdkVersion\s*:\s*["']([^"']+)["']/);
      if (sdkMatch?.[1]) {
        configSdkVersion = configSdkVersion ?? sdkMatch[1];
      }
    }
  }

  const resolvedSdkRaw = expoVersion ?? configSdkVersion;
  const sdkMajorMatch = resolvedSdkRaw?.match(/(\d+)\./);
  const sdkMajor = sdkMajorMatch ? Number.parseInt(sdkMajorMatch[1], 10) : undefined;
  const expectedReactNative = sdkMajor ? EXPO_SDK_RN_MATRIX[sdkMajor] : undefined;

  if (sdkMajor && expectedReactNative && actualReactNative) {
    const cleanRn = actualReactNative.replace(/^[~^>=<\s]+/, "");
    if (!cleanRn.startsWith(expectedReactNative)) {
      issues.push({
        package: "react-native",
        severity: "error",
        message: `Expo SDK ${sdkMajor} expects react-native ${expectedReactNative}.x, found ${actualReactNative}`,
      });
    }
  }

  // Flag native config plugins installed in package.json but missing from app.json / app.config.*
  const commonConfigPlugins = [
    "expo-router",
    "expo-camera",
    "expo-location",
    "expo-notifications",
    "expo-splash-screen",
    "expo-font",
    "expo-secure-store",
  ];
  const configuredSet = new Set(pluginsConfigured);
  for (const pluginPkg of commonConfigPlugins) {
    if (allDeps[pluginPkg] && !configuredSet.has(pluginPkg)) {
      issues.push({
        package: pluginPkg,
        severity: "warning",
        message: `${pluginPkg} is in package.json but not listed in expo.plugins in app.json/app.config.*`,
      });
    }
  }

  return {
    expoVersion,
    sdkMajor,
    expectedReactNative,
    actualReactNative,
    pluginsConfigured,
    issues,
    compatible: !issues.some((i) => i.severity === "error"),
  };
}
