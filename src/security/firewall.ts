import { formatPackageName } from "../purl/parser.js";
import type { Ecosystem, PackageSpec } from "../types.js";
import { loadWorkspaceConfig } from "../workspace/config.js";
import { fetchRegistryMetadata } from "./registry.js";
import type {
  FirewallBlockCode,
  FirewallEvaluation,
  FirewallOptions,
  RegistryMetadata,
} from "./types.js";

const DEFAULT_DENIED_LICENSES = [
  "GPL-2.0",
  "GPL-3.0",
  "AGPL-1.0",
  "AGPL-3.0",
  "SSPL-1.0",
  "COMMONS-CLAUSE",
];

export class FirewallBlockError extends Error {
  code: FirewallBlockCode;
  package: string;
  version?: string;
  detectedLicense?: string;
  ageHours?: number;
  quarantineHours?: number;
  remediation: string;
  rollbackVersion?: string;

  constructor(options: {
    code: FirewallBlockCode;
    package: string;
    version?: string;
    detectedLicense?: string;
    ageHours?: number;
    quarantineHours?: number;
    message: string;
    remediation: string;
    rollbackVersion?: string;
  }) {
    super(options.message);
    this.name = "FirewallBlockError";
    this.code = options.code;
    this.package = options.package;
    this.version = options.version;
    this.detectedLicense = options.detectedLicense;
    this.ageHours = options.ageHours;
    this.quarantineHours = options.quarantineHours;
    this.remediation = options.remediation;
    this.rollbackVersion = options.rollbackVersion;
  }

  toJSON() {
    return {
      status: "error",
      code: this.code,
      message: this.message,
      package: this.package,
      version: this.version,
      detected_license: this.detectedLicense,
      age_hours: this.ageHours !== undefined ? Number(this.ageHours.toFixed(2)) : undefined,
      quarantine_hours: this.quarantineHours,
      rollback_version: this.rollbackVersion,
      remediation: this.remediation,
    };
  }
}

export class SupplyChainFirewall {
  /**
   * Evaluates a package spec against pre-flight registry metadata and workspace security policies.
   */
  async evaluate(pkg: PackageSpec, options?: FirewallOptions): Promise<FirewallEvaluation> {
    const cwd = options?.cwd || process.cwd();
    const config = loadWorkspaceConfig(cwd);

    // 1. Resolve security settings from poly.toml with options overrides
    const quarantineHours = options?.quarantineHours ?? config?.security?.quarantineHours ?? 24;
    const quarantineAction =
      options?.quarantineAction ?? config?.security?.quarantineAction ?? "rollback";
    const deniedLicenses =
      options?.deniedLicenses ?? config?.security?.licenses?.denied ?? DEFAULT_DENIED_LICENSES;
    const allowedLicenses = options?.allowedLicenses ?? config?.security?.licenses?.allowed ?? [];
    const onLicenseViolation =
      options?.onLicenseViolation ?? config?.security?.licenses?.onViolation ?? "block";
    const allowUntested = options?.allowUntested ?? false;
    const failClosed =
      options?.failClosed ??
      config?.security?.failClosed ??
      process.env.POLY_FIREWALL_FAIL_CLOSED === "1";

    const ecosystem: Ecosystem = pkg.ecosystem || "npm";
    const fullName = formatPackageName(pkg);
    const meta = await fetchRegistryMetadata(ecosystem, fullName, 2500, {
      workspaceDir: cwd,
      registryUrl: options?.registryUrl,
      authToken: options?.authToken,
      airGapped: options?.airGapped,
    });

    // If registry query failed or offline, fail-closed when configured, otherwise fail-open cleanly.
    if (!meta || Object.keys(meta.versions).length === 0) {
      if (failClosed) {
        return {
          package: fullName,
          ecosystem,
          requestedVersion: pkg.version,
          effectiveVersion: pkg.version || "latest",
          quarantined: false,
          quarantineHours,
          rollbackOccurred: false,
          license: "UNKNOWN",
          licenseViolation: false,
          blocked: true,
          blockCode: "REGISTRY_UNAVAILABLE",
          blockReason: `Unable to verify '${fullName}' from package registry under strict failClosed policy.`,
          remediation:
            "Check registry connectivity or mirror configuration, or disable failClosed for offline installs.",
        };
      }
      return {
        package: fullName,
        ecosystem,
        requestedVersion: pkg.version,
        effectiveVersion: pkg.version || "latest",
        quarantined: false,
        quarantineHours,
        rollbackOccurred: false,
        licenseViolation: false,
        blocked: false,
      };
    }

    // 2. Identify requested / target version (normalize simple range prefixes like ^1.2.3 / ~1.2.3 / =1.2.3)
    const rawRequested = pkg.version && pkg.version !== "latest" ? pkg.version : meta.latestVersion;
    const normalizedRequested = rawRequested?.replace(/^[~^=v]+/, "");
    let targetVersion =
      (rawRequested && meta.versions[rawRequested] ? rawRequested : undefined) ??
      (normalizedRequested && meta.versions[normalizedRequested]
        ? normalizedRequested
        : undefined) ??
      rawRequested ??
      meta.latestVersion ??
      Object.keys(meta.versions)[0];

    let ageHours: number | undefined;
    let quarantined = false;
    let rollbackOccurred = false;
    let rollbackReason: string | undefined;
    let blocked = false;
    let blockCode: FirewallBlockCode | undefined;
    let blockReason: string | undefined;
    let remediation: string | undefined;

    // 3. Quarantine Evaluation (including missing/unverified metadata for requested pinned version)
    const targetVerMeta = targetVersion ? meta.versions[targetVersion] : undefined;
    if (quarantineHours > 0 && !allowUntested) {
      if (targetVerMeta?.publishedAt) {
        const pubTime = new Date(targetVerMeta.publishedAt).getTime();
        const now = Date.now();
        ageHours = Math.max(0, (now - pubTime) / (1000 * 60 * 60));

        if (ageHours < quarantineHours) {
          quarantined = true;

          if (quarantineAction === "rollback") {
            const safeVersion = this.findMatureVersion(meta, quarantineHours);
            if (safeVersion) {
              rollbackOccurred = true;
              rollbackReason = `Version ${targetVersion} published ${ageHours.toFixed(1)}h ago (< ${quarantineHours}h cooldown). Rolled back to mature release ${safeVersion}.`;
              targetVersion = safeVersion;
            } else {
              blocked = true;
              blockCode = "QUARANTINE_VIOLATION";
              blockReason = `Package '${fullName}@${targetVersion}' was published ${ageHours.toFixed(1)}h ago (< ${quarantineHours}h quarantine threshold) with no prior versions mature enough to rollback.`;
              remediation =
                "Pass '--allow-untested' to bypass the 24-hour quarantine window, or wait until the package matures.";
            }
          } else {
            blocked = true;
            blockCode = "QUARANTINE_VIOLATION";
            blockReason = `Package '${fullName}@${targetVersion}' was published ${ageHours.toFixed(1)}h ago (< ${quarantineHours}h quarantine threshold).`;
            remediation =
              "Pass '--allow-untested' to bypass the 24-hour quarantine window, or use a mature pinned version.";
          }
        }
      } else {
        // Requested version missing from registry metadata or lacking publish timestamp: do not silently skip quarantine.
        quarantined = true;
        const safeVersion =
          quarantineAction === "rollback" ? this.findMatureVersion(meta, quarantineHours) : null;
        if (safeVersion) {
          rollbackOccurred = true;
          rollbackReason = `Version '${targetVersion}' has unverified or missing publish metadata. Rolled back to mature release ${safeVersion}.`;
          targetVersion = safeVersion;
        } else {
          blocked = true;
          blockCode = "QUARANTINE_VIOLATION";
          blockReason = `Package '${fullName}@${targetVersion}' is missing verifiable publish timestamp metadata for ${quarantineHours}h quarantine evaluation.`;
          remediation =
            "Pass '--allow-untested' to bypass quarantine checks, or pin a verified mature version present in the registry.";
        }
      }
    }

    // 4. License Policy Evaluation (always evaluates, including UNKNOWN licenses, via SPDX parser)
    const effectiveMeta = meta.versions[targetVersion];
    const detectedLicense = effectiveMeta?.license || "UNKNOWN";
    let licenseViolation = false;

    if (!blocked) {
      const spdxEval = evaluateSpdxPolicy(detectedLicense, allowedLicenses, deniedLicenses);
      const unknownBlockedByStrict = failClosed && detectedLicense.toUpperCase() === "UNKNOWN";

      if (!spdxEval.compliant || unknownBlockedByStrict) {
        licenseViolation = true;
        const reasonDetail = unknownBlockedByStrict
          ? "has an unverified ('UNKNOWN') license under strict failClosed policy"
          : spdxEval.deniedMatches.length > 0 && allowedLicenses.length === 0
            ? `uses copyleft/prohibited license '${detectedLicense}' (${spdxEval.deniedMatches.join(", ")})`
            : `uses license '${detectedLicense}' which is not permitted by policy`;

        if (onLicenseViolation === "block") {
          blocked = true;
          blockCode = "LICENSE_VIOLATION";
          blockReason = `Package '${fullName}@${targetVersion}' ${reasonDetail}.`;
          remediation =
            "Select an alternative package with an approved permissive license (e.g. MIT, Apache-2.0, BSD), or modify [security.licenses] in poly.toml.";
        }
      }
    }

    return {
      package: fullName,
      ecosystem,
      requestedVersion: pkg.version,
      effectiveVersion: targetVersion,
      quarantined,
      ageHours,
      quarantineHours,
      rollbackOccurred,
      rollbackReason,
      license: detectedLicense,
      licenseViolation,
      blocked,
      blockCode,
      blockReason,
      remediation,
    };
  }

  /**
   * Scans versions sorted chronologically (newest to oldest) to find the latest version >= quarantineHours old
   */
  private findMatureVersion(meta: RegistryMetadata, quarantineHours: number): string | null {
    const now = Date.now();
    const sorted = Object.values(meta.versions)
      .filter((v) => Boolean(v.publishedAt))
      .sort((a, b) => {
        const timeA = a.publishedAt ? new Date(a.publishedAt).getTime() : 0;
        const timeB = b.publishedAt ? new Date(b.publishedAt).getTime() : 0;
        return timeB - timeA; // newest first
      });

    for (const ver of sorted) {
      if (!ver.publishedAt) continue;
      const ageHours = (now - new Date(ver.publishedAt).getTime()) / (1000 * 60 * 60);
      if (ageHours >= quarantineHours) {
        return ver.version;
      }
    }

    return null;
  }
}

type SpdxAstNode =
  | { type: "id"; id: string; base: string }
  | { type: "and"; left: SpdxAstNode; right: SpdxAstNode }
  | { type: "or"; left: SpdxAstNode; right: SpdxAstNode };

function normalizeSpdxToken(id: string): string {
  return id.trim().toUpperCase();
}

function spdxMatchesCandidate(licenseId: string, baseId: string, candidate: string): boolean {
  const normCand = normalizeSpdxToken(candidate);
  const stripSuffix = (v: string) => v.replace(/-(?:ONLY|OR-LATER)$/, "");
  return (
    licenseId === normCand ||
    baseId === normCand ||
    stripSuffix(licenseId) === stripSuffix(normCand) ||
    stripSuffix(baseId) === stripSuffix(normCand)
  );
}

function tokenizeSpdx(raw: string): string[] {
  const tokens: string[] = [];
  let i = 0;
  while (i < raw.length) {
    const ch = raw[i];
    if (/\s/.test(ch)) {
      i += 1;
      continue;
    }
    if (ch === "(" || ch === ")" || ch === "/") {
      tokens.push(ch);
      i += 1;
      continue;
    }
    let j = i;
    while (j < raw.length && !/[\s()/]/.test(raw[j])) {
      j += 1;
    }
    tokens.push(raw.slice(i, j));
    i = j;
  }
  return tokens;
}

function parseSpdxExpression(raw: string): SpdxAstNode {
  const tokens = tokenizeSpdx(raw);
  if (tokens.length === 0) {
    return { type: "id", id: "UNKNOWN", base: "UNKNOWN" };
  }
  let pos = 0;

  const parseOr = (): SpdxAstNode => {
    let left = parseAnd();
    while (pos < tokens.length && (tokens[pos].toUpperCase() === "OR" || tokens[pos] === "/")) {
      pos += 1;
      const right = parseAnd();
      left = { type: "or", left, right };
    }
    return left;
  };

  const parseAnd = (): SpdxAstNode => {
    let left = parseWith();
    while (pos < tokens.length && tokens[pos].toUpperCase() === "AND") {
      pos += 1;
      const right = parseWith();
      left = { type: "and", left, right };
    }
    return left;
  };

  const parseWith = (): SpdxAstNode => {
    const atom = parsePrimary();
    if (
      atom.type === "id" &&
      pos < tokens.length &&
      tokens[pos].toUpperCase() === "WITH" &&
      pos + 1 < tokens.length
    ) {
      pos += 1;
      const exc = normalizeSpdxToken(tokens[pos]);
      pos += 1;
      return { type: "id", id: `${atom.id} WITH ${exc}`, base: atom.base };
    }
    return atom;
  };

  const parsePrimary = (): SpdxAstNode => {
    const tok = tokens[pos];
    if (!tok) {
      return { type: "id", id: "UNKNOWN", base: "UNKNOWN" };
    }
    if (tok === "(") {
      pos += 1;
      const inner = parseOr();
      if (tokens[pos] === ")") {
        pos += 1;
      }
      return inner;
    }
    if (tok === ")") {
      pos += 1;
      return { type: "id", id: "UNKNOWN", base: "UNKNOWN" };
    }
    pos += 1;
    const norm = normalizeSpdxToken(tok);
    return { type: "id", id: norm, base: norm };
  };

  return parseOr();
}

export function evaluateSpdxPolicy(
  rawLicense: string,
  allowedLicenses: string[],
  deniedLicenses: string[],
): { compliant: boolean; deniedMatches: string[] } {
  const ast = parseSpdxExpression(rawLicense || "UNKNOWN");
  const deniedMatches = new Set<string>();

  const evalNode = (node: SpdxAstNode): boolean => {
    if (node.type === "id") {
      const denied = deniedLicenses.some((d) => spdxMatchesCandidate(node.id, node.base, d));
      if (denied) {
        deniedMatches.add(node.id);
        return false;
      }
      if (allowedLicenses.length > 0) {
        return allowedLicenses.some((a) => spdxMatchesCandidate(node.id, node.base, a));
      }
      return true;
    }
    if (node.type === "and") {
      return evalNode(node.left) && evalNode(node.right);
    }
    return evalNode(node.left) || evalNode(node.right);
  };

  return {
    compliant: evalNode(ast),
    deniedMatches: Array.from(deniedMatches),
  };
}

/**
 * Convenience helper to evaluate and enforce the firewall gate. Throws FirewallBlockError on block.
 */
export async function enforcePackageFirewall(
  pkg: PackageSpec,
  options?: FirewallOptions,
): Promise<FirewallEvaluation> {
  const firewall = new SupplyChainFirewall();
  const evaluation = await firewall.evaluate(pkg, options);

  if (evaluation.blocked) {
    throw new FirewallBlockError({
      code: evaluation.blockCode || "QUARANTINE_VIOLATION",
      package: evaluation.package,
      version: evaluation.effectiveVersion,
      detectedLicense: evaluation.license,
      ageHours: evaluation.ageHours,
      quarantineHours: evaluation.quarantineHours,
      message: evaluation.blockReason || "Blocked by Poly Supply-Chain Firewall",
      remediation: evaluation.remediation || "Check workspace security configuration.",
      rollbackVersion: evaluation.effectiveVersion,
    });
  }

  return evaluation;
}
