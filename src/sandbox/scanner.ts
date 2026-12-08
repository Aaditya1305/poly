import { encodeNpmPackageName } from "../security/registry.js";
import type { Ecosystem } from "../types.js";
import type { DetectedScript, LifecycleHook, SandboxScanResult } from "./types.js";

const DANGEROUS_PATTERNS: Array<{ regex: RegExp; reason: string; risk: "medium" | "critical" }> = [
  {
    regex: /\b(curl|wget|fetch|Invoke-WebRequest|Invoke-RestMethod)\b/i,
    reason: "Uncontrolled external network download in lifecycle script",
    risk: "critical",
  },
  {
    regex: /\b(bash\s+-c|sh\s+-c|cmd\.exe\s+\/c|powershell\s+-Command|eval\(|exec\()\b/i,
    reason: "Arbitrary shell invocation or code evaluation",
    risk: "critical",
  },
  {
    regex: /\b(subprocess\.(?:run|Popen|call)|os\.system|urllib\.request)\b/,
    reason: "Python build hook invokes external subprocess or network client",
    risk: "critical",
  },
  {
    regex: /\b(std::process::Command|std::net::TcpStream|Open3\.popen)\b/,
    reason: "Native build hook invokes external process or raw network socket",
    risk: "critical",
  },
  {
    regex: /(\/dev\/tcp|\bnet\.Socket\b|\bsocket\.socket\b)/i,
    reason: "Direct raw network socket or reverse-shell primitive",
    risk: "critical",
  },
  {
    regex: /((\.ssh|\.aws|\.env|id_rsa|\/etc\/passwd|%APPDATA%))/i,
    reason: "Sensitive credential directory access attempt",
    risk: "critical",
  },
  {
    regex: /(Buffer\.from\([^)\r\n]{0,200}base64|atob\(|from_base64|\\x[0-9a-f]{2})/i,
    reason: "Obfuscated payload encoding detected",
    risk: "critical",
  },
  {
    regex: /\b(node-gyp|make|gcc|clang|cmake|extconf\.rb|setuptools)\b/i,
    reason: "Native compilation toolchain or build-hook invocation",
    risk: "medium",
  },
];

export interface SandboxScanOptions {
  allowScripts?: string[];
  ecosystem?: Ecosystem;
  strict?: boolean;
}

/**
 * Inspects a script or build-hook string for supply-chain risks.
 */
export function analyzeLifecycleScript(hook: LifecycleHook, scriptCommand: string): DetectedScript {
  const reasons: string[] = [];
  let highestRisk: "low" | "medium" | "critical" = "low";

  for (const pattern of DANGEROUS_PATTERNS) {
    if (pattern.regex.test(scriptCommand)) {
      reasons.push(pattern.reason);
      if (pattern.risk === "critical") {
        highestRisk = "critical";
      } else if (highestRisk === "low" && pattern.risk === "medium") {
        highestRisk = "medium";
      }
    }
  }

  if (reasons.length === 0) {
    reasons.push("Standard lifecycle script execution");
  }

  return {
    hook,
    command: scriptCommand,
    risk: highestRisk,
    reasons,
  };
}

function offlineFallbackResult(pkgName: string, ecosystem: Ecosystem): SandboxScanResult {
  return {
    safe: true,
    package: pkgName,
    ecosystem,
    scripts: [],
    blocked: false,
    neutralized: true,
  };
}

function buildScanResult(
  pkgName: string,
  ecosystem: Ecosystem,
  detected: DetectedScript[],
  options?: SandboxScanOptions,
): SandboxScanResult {
  const isAllowed = options?.allowScripts?.includes(pkgName) ?? false;
  const hasCritical = detected.some((d) => d.risk === "critical");
  const hasMediumOrCritical = detected.some((d) => d.risk === "critical" || d.risk === "medium");
  const shouldBlockRisk = options?.strict ? hasMediumOrCritical : hasCritical;
  const blocked = shouldBlockRisk && !isAllowed;

  return {
    safe: !hasCritical && (!options?.strict || !hasMediumOrCritical),
    package: pkgName,
    ecosystem,
    scripts: detected,
    blocked,
    neutralized: !blocked && detected.length > 0,
    details: hasCritical
      ? `Package '${pkgName}' contains critical lifecycle script (${detected.find((d) => d.risk === "critical")?.command})`
      : detected.length > 0
        ? `Package '${pkgName}' contains ${detected.length} lifecycle/build hook(s): ${detected.map((d) => d.hook).join(", ")}`
        : undefined,
    remediation: blocked
      ? `Neutralized by sandbox. Run with --allow-scripts=${pkgName} if this script is verified safe.`
      : undefined,
  };
}

async function fetchRegistryJson<T>(
  url: string,
  headers: Record<string, string> = { Accept: "application/json" },
  timeoutMs = 2000,
): Promise<T | null> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: controller.signal, headers });
    clearTimeout(timeout);
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    clearTimeout(timeout);
    return null;
  }
}

async function scanNpmLifecycleScripts(
  pkgName: string,
  version?: string,
  options?: SandboxScanOptions,
): Promise<SandboxScanResult> {
  const data = await fetchRegistryJson<{
    "dist-tags"?: { latest?: string };
    versions?: Record<string, { scripts?: Record<string, string> }>;
  }>(`https://registry.npmjs.org/${encodeNpmPackageName(pkgName)}`);

  if (!data) return offlineFallbackResult(pkgName, "npm");

  const targetVersion = version || data["dist-tags"]?.latest;
  const versionData = targetVersion && data.versions ? data.versions[targetVersion] : undefined;
  const scriptsObj = versionData?.scripts || {};

  const hooks: LifecycleHook[] = [
    "preinstall",
    "install",
    "postinstall",
    "prepublish",
    "prepublishOnly",
  ];

  const detected: DetectedScript[] = [];
  for (const hook of hooks) {
    if (scriptsObj[hook]) {
      detected.push(analyzeLifecycleScript(hook, scriptsObj[hook]));
    }
  }

  return buildScanResult(pkgName, "npm", detected, options);
}

async function scanPyPiBuildHooks(
  pkgName: string,
  version?: string,
  options?: SandboxScanOptions,
): Promise<SandboxScanResult> {
  const data = await fetchRegistryJson<{
    info?: { version?: string; setup_script?: string };
    urls?: Array<{ packagetype?: string; filename?: string }>;
    releases?: Record<string, Array<{ packagetype?: string; filename?: string }>>;
  }>(`https://pypi.org/pypi/${encodeURIComponent(pkgName)}/json`);

  if (!data) return offlineFallbackResult(pkgName, "pypi");

  const targetVersion = version || data.info?.version;
  const releaseFiles =
    (targetVersion ? data.releases?.[targetVersion] : undefined) ?? data.urls ?? [];

  const detected: DetectedScript[] = [];
  if (typeof data.info?.setup_script === "string" && data.info.setup_script.trim()) {
    detected.push(analyzeLifecycleScript("sdist-setup", data.info.setup_script));
  }

  if (releaseFiles.length > 0) {
    const hasWheel = releaseFiles.some(
      (f) => f.packagetype === "bdist_wheel" || f.filename?.endsWith(".whl"),
    );
    const hasSdist = releaseFiles.some(
      (f) =>
        f.packagetype === "sdist" ||
        f.filename?.endsWith(".tar.gz") ||
        f.filename?.endsWith(".zip"),
    );

    if (hasSdist && !hasWheel) {
      detected.push({
        hook: "sdist-setup",
        command: "python setup.py / PEP 517 source build (sdist-only release, no binary wheel)",
        risk: "medium",
        reasons: [
          "PyPI release provides only source distribution (sdist), executing arbitrary setup.py build hooks on install",
        ],
      });
    }
  }

  return buildScanResult(pkgName, "pypi", detected, options);
}

async function scanCargoBuildHooks(
  pkgName: string,
  version?: string,
  options?: SandboxScanOptions,
): Promise<SandboxScanResult> {
  const data = await fetchRegistryJson<{
    crate?: { max_stable_version?: string; max_version?: string };
    versions?: Array<{
      num: string;
      lib_links?: string | null;
      links?: string | Record<string, unknown>;
      build_script?: string;
    }>;
  }>(`https://crates.io/api/v1/crates/${encodeURIComponent(pkgName)}`, {
    Accept: "application/json",
    "User-Agent": "poly-sandbox/0.6.2 (developer@ritualdev.in)",
  });

  if (!data) return offlineFallbackResult(pkgName, "cargo");

  const targetVersion = version || data.crate?.max_stable_version || data.crate?.max_version;
  const verEntry =
    (targetVersion ? data.versions?.find((v) => v.num === targetVersion) : undefined) ??
    data.versions?.[0];

  const detected: DetectedScript[] = [];
  if (typeof verEntry?.build_script === "string" && verEntry.build_script.trim()) {
    detected.push(analyzeLifecycleScript("build.rs", verEntry.build_script));
  }

  const linkedLib =
    typeof verEntry?.lib_links === "string" && verEntry.lib_links.trim()
      ? verEntry.lib_links
      : typeof verEntry?.links === "string" && verEntry.links.trim()
        ? verEntry.links
        : undefined;

  if (linkedLib) {
    detected.push({
      hook: "build.rs",
      command: `Cargo build.rs native C/FFI linkage (links = "${linkedLib}")`,
      risk: "medium",
      reasons: [
        `Declares native C/FFI library linkage ('${linkedLib}'), requiring arbitrary build.rs execution during compilation`,
      ],
    });
  }

  return buildScanResult(pkgName, "cargo", detected, options);
}

async function scanRubyGemExtensions(
  pkgName: string,
  version?: string,
  options?: SandboxScanOptions,
): Promise<SandboxScanResult> {
  const items = await fetchRegistryJson<
    Array<{
      number?: string;
      platform?: string;
      prerelease?: boolean;
      extensions?: string[];
      build_script?: string;
    }>
  >(`https://rubygems.org/api/v1/versions/${encodeURIComponent(pkgName)}.json`);

  if (!items || !Array.isArray(items) || items.length === 0) {
    return offlineFallbackResult(pkgName, "gem");
  }

  const latestNumber = items.find((v) => !v.prerelease)?.number ?? items[0]?.number;
  const targetVersion = version || latestNumber;
  const targetEntries = targetVersion ? items.filter((v) => v.number === targetVersion) : items;

  const detected: DetectedScript[] = [];
  for (const entry of targetEntries) {
    if (typeof entry.build_script === "string" && entry.build_script.trim()) {
      detected.push(analyzeLifecycleScript("extconf", entry.build_script));
    }
    if (entry.extensions && entry.extensions.length > 0) {
      const analysed = analyzeLifecycleScript("extconf", entry.extensions.join(", "));
      if (analysed.risk === "low") {
        analysed.risk = "medium";
        analysed.reasons = [
          "RubyGem declares native extension build scripts compiled during installation",
        ];
      }
      detected.push(analysed);
    }
  }

  const nativePlatforms = [
    ...new Set(
      targetEntries.map((v) => v.platform).filter((p): p is string => Boolean(p && p !== "ruby")),
    ),
  ];
  if (nativePlatforms.length > 0 && !detected.some((d) => d.hook === "extconf")) {
    detected.push({
      hook: "native-extension",
      command: `Native platform extension targets (${nativePlatforms.join(", ")})`,
      risk: "medium",
      reasons: ["RubyGem ships platform-specific native extensions / extconf.rb compilation hooks"],
    });
  }

  return buildScanResult(pkgName, "gem", detected, options);
}

type EcosystemScanner = (
  pkgName: string,
  version?: string,
  options?: SandboxScanOptions,
) => Promise<SandboxScanResult>;

const ECOSYSTEM_SCANNERS: Partial<Record<Ecosystem, EcosystemScanner>> = {
  npm: scanNpmLifecycleScripts,
  pypi: scanPyPiBuildHooks,
  cargo: scanCargoBuildHooks,
  gem: scanRubyGemExtensions,
};

/**
 * Pre-flight scanner inspecting a package's registry metadata for lifecycle scripts and build hooks.
 */
export async function scanPackageLifecycleScripts(
  pkgName: string,
  version?: string,
  options?: SandboxScanOptions,
): Promise<SandboxScanResult> {
  const ecosystem: Ecosystem = options?.ecosystem ?? "npm";
  const scanner = ECOSYSTEM_SCANNERS[ecosystem];

  if (!scanner) {
    return {
      safe: true,
      package: pkgName,
      ecosystem,
      scripts: [],
      blocked: false,
      neutralized: false,
    };
  }

  return scanner(pkgName, version, options);
}
