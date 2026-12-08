import path from "node:path";
import { loadWorkspaceConfig } from "../workspace/config.js";
import { verifyCompositeLockfile } from "../workspace/lockfile.js";
import { CrossStackAuditor } from "./auditor.js";
import { LicenseAuditor } from "./licenses.js";
import { OpaPolicyEngine } from "./opa.js";
import { OsvClient, type OsvClientOptions } from "./osv.js";
import type {
  AuditReport,
  PolicyEvaluationReport,
  PolicyViolation,
  VulnerabilitySeverity,
} from "./types.js";

export interface PolicyOptions {
  deniedLicenses?: string[];
  allowedLicenses?: string[];
  failOnCveSeverity?: VulnerabilitySeverity;
  checkLockfileDrift?: boolean;
  opaBundlePath?: string;
  osvOptions?: OsvClientOptions;
}

export class PolicyEvaluator {
  /**
   * Evaluates workspace compliance against corporate license and security gate rules.
   */
  async evaluate(
    workspaceDir: string,
    options: PolicyOptions = {},
  ): Promise<PolicyEvaluationReport> {
    const wsDir = path.resolve(workspaceDir);
    const violations: PolicyViolation[] = [];

    // 1. Load workspace configuration to check for configured [policy] table
    let configDenied = options.deniedLicenses || ["GPL-3.0", "AGPL-3.0", "SSPL-1.0"];
    let configAllowed = options.allowedLicenses;
    let cveThreshold = options.failOnCveSeverity || "HIGH";

    try {
      const config = loadWorkspaceConfig(wsDir);
      // @ts-expect-error - dynamic policy table in poly.toml
      const policyTable = config?.policy as Record<string, unknown> | undefined;
      if (policyTable) {
        if (Array.isArray(policyTable.denied_licenses)) {
          configDenied = policyTable.denied_licenses as string[];
        }
        if (Array.isArray(policyTable.allowed_licenses)) {
          configAllowed = policyTable.allowed_licenses as string[];
        }
        if (typeof policyTable.fail_on_cve === "string") {
          cveThreshold = policyTable.fail_on_cve.toUpperCase() as VulnerabilitySeverity;
        }
      }
    } catch {
      // Use defaults if poly.toml policy table not present
    }

    // 2. Audit Licenses
    const licenseAuditor = new LicenseAuditor();
    const licenseReport = licenseAuditor.scan(wsDir, {
      deny: configDenied,
    });

    for (const pkg of licenseReport.packages) {
      const normLicense = pkg.license.toUpperCase();

      // Check denied licenses
      for (const denied of configDenied) {
        if (normLicense.includes(denied.toUpperCase())) {
          violations.push({
            rule: "LICENSE_DENIED",
            packageName: pkg.packageName,
            severity: "HIGH",
            message: `Package '${pkg.packageName}' (${pkg.ecosystem}) uses forbidden license '${pkg.license}'.`,
          });
        }
      }

      // Check allowed license whitelist if configured
      if (configAllowed && configAllowed.length > 0) {
        const isAllowed = configAllowed.some((a) => normLicense.includes(a.toUpperCase()));
        if (!isAllowed) {
          violations.push({
            rule: "LICENSE_NOT_ALLOWED",
            packageName: pkg.packageName,
            severity: "HIGH",
            message: `Package '${pkg.packageName}' (${pkg.ecosystem}) license '${pkg.license}' is not in approved corporate whitelist.`,
          });
        }
      }
    }

    // 3. Security CVE Vulnerability Gate
    const crossStackAuditor = new CrossStackAuditor(
      options.osvOptions ? new OsvClient(options.osvOptions) : undefined,
    );
    let auditReport: AuditReport | undefined;
    try {
      auditReport = await crossStackAuditor.audit(wsDir);
      const severityOrder: Record<VulnerabilitySeverity, number> = {
        CRITICAL: 4,
        HIGH: 3,
        MEDIUM: 2,
        LOW: 1,
      };

      const minSeverityLevel = severityOrder[cveThreshold] || 3;

      for (const finding of auditReport.findings) {
        const findingLevel = severityOrder[finding.severity] || 1;
        if (findingLevel >= minSeverityLevel) {
          violations.push({
            rule: "CVE_THRESHOLD_EXCEEDED",
            packageName: finding.packageName,
            severity: finding.severity,
            message: `Package '${finding.packageName}' has ${finding.severity} severity CVE (${finding.id}): ${finding.summary}`,
          });
        }
      }
    } catch {
      // Ignored if network unavailable
    }

    // 4. Lockfile Cryptographic Drift Check
    let lockfileDrifted = false;
    let lockfileIssuesCount = 0;
    if (options.checkLockfileDrift) {
      const lockRes = verifyCompositeLockfile(wsDir);
      lockfileDrifted = lockRes.isDrifted;
      lockfileIssuesCount = lockRes.issues.length;
      if (lockRes.isDrifted) {
        violations.push({
          rule: "LOCKFILE_DRIFT",
          severity: "CRITICAL",
          message: `poly.lock is not synchronized with workspace manifests (${lockRes.issues.length} drift issues detected).`,
        });
      }
    }

    // 5. Optional OPA / Rego Policy Bundle Evaluation
    let opaEngine: "opa-cli" | "builtin-rego" | undefined;
    const opaBundlePath = options.opaBundlePath || process.env.POLY_OPA_BUNDLE;
    if (opaBundlePath) {
      const opa = new OpaPolicyEngine();
      const resolvedBundle = path.isAbsolute(opaBundlePath)
        ? opaBundlePath
        : path.resolve(wsDir, opaBundlePath);
      const opaRes = await opa.evaluateBundle(resolvedBundle, {
        workspaceDir: wsDir,
        packages: licenseReport.packages.map((p) => ({
          name: p.packageName,
          ecosystem: p.ecosystem,
          version: p.version,
          license: p.license,
        })),
        vulnerabilities: (auditReport?.findings ?? []).map((f) => ({
          id: f.id,
          packageName: f.packageName,
          ecosystem: f.ecosystem,
          severity: f.severity,
          installedVersion: f.installedVersion,
          fixedVersion: f.fixedVersion,
        })),
        lockfile: {
          checked: Boolean(options.checkLockfileDrift),
          drifted: lockfileDrifted,
          issuesCount: lockfileIssuesCount,
        },
      });
      opaEngine = opaRes.engine;
      violations.push(...opaRes.violations);
    }

    const deniedLicenseCount = violations.filter(
      (v) => v.rule === "LICENSE_DENIED" || v.rule === "LICENSE_NOT_ALLOWED",
    ).length;
    const cveViolationCount = violations.filter((v) => v.rule === "CVE_THRESHOLD_EXCEEDED").length;

    return {
      passed: violations.length === 0,
      violations,
      totalPackagesChecked: licenseReport.totalPackages,
      deniedLicenseCount,
      cveViolationCount,
      ...(opaEngine ? { opaEngine } : {}),
    };
  }
}
