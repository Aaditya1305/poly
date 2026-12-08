import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  type AuditReport,
  CrossStackAuditor,
  generateSarifReport,
  LicenseAuditor,
  SbomGenerator,
} from "../src/compliance/index.js";
import { writeCompositeLockfile } from "../src/workspace/lockfile.js";

test("Auditor - Queries dependencies and generates structured report", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "poly-audit-"));
  try {
    const webDir = path.join(tmpDir, "apps", "web");
    fs.mkdirSync(webDir, { recursive: true });
    fs.writeFileSync(
      path.join(webDir, "package.json"),
      '{"name":"web","dependencies":{"zod":"3.22.4"}}',
    );
    fs.writeFileSync(path.join(tmpDir, "poly.toml"), '[workspace]\nmembers = ["apps/web"]\n');

    writeCompositeLockfile(tmpDir);

    const auditor = new CrossStackAuditor();
    const report = await auditor.audit(tmpDir, { failOn: "HIGH" });

    assert.ok(report.scannedPackages >= 1);
    assert.equal(typeof report.durationMs, "number");
    assert.ok(Array.isArray(report.findings));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("SARIF Generator - Exports valid OASIS SARIF v2.1.0 log", () => {
  const mockReport: AuditReport = {
    scannedPackages: 2,
    vulnerablePackages: 1,
    totalFindings: 1,
    durationMs: 120,
    hasFailure: true,
    findings: [
      {
        id: "GHSA-test-1234",
        packageName: "axios",
        ecosystem: "npm",
        installedVersion: "0.21.1",
        severity: "HIGH",
        summary: "Server-Side Request Forgery in axios",
        details: "Detailed explanation of SSRF",
        fixedVersion: "0.21.2",
        referenceUrl: "https://osv.dev/GHSA-test-1234",
        memberPath: "apps/web",
      },
    ],
  };

  const sarifRaw = generateSarifReport(mockReport);
  const sarif = JSON.parse(sarifRaw);

  assert.equal(sarif.version, "2.1.0");
  assert.equal(sarif.runs.length, 1);
  assert.equal(sarif.runs[0].tool.driver.name, "poly");
  assert.equal(sarif.runs[0].results.length, 1);
  assert.equal(sarif.runs[0].results[0].ruleId, "GHSA-test-1234");
  assert.equal(sarif.runs[0].results[0].level, "error");
  const [rule] = sarif.runs[0].tool.driver.rules;
  assert.equal(rule.helpUri, "https://osv.dev/GHSA-test-1234");
  assert.match(rule.help.markdown, /Upgrade to version `0\.21\.2`\./);
  assert.ok(rule.help.markdown.includes("](<https://osv.dev/GHSA-test-1234>)"));

  mockReport.findings[0].referenceUrl = "./local-advisory";
  mockReport.findings[0].fixedVersion = undefined;
  const [fallback] = JSON.parse(generateSarifReport(mockReport)).runs[0].tool.driver.rules;
  assert.equal(fallback.helpUri, "https://osv.dev/vulnerability/GHSA-test-1234");
  assert.match(fallback.help.markdown, /Review the advisory for remediation instructions\./);
});

test("License Auditor - Returns UNKNOWN when metadata unavailable and Permissive when resolved", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "poly-license-"));
  try {
    const webDir = path.join(tmpDir, "apps", "web");
    fs.mkdirSync(path.join(webDir, "node_modules", "react"), { recursive: true });
    fs.writeFileSync(
      path.join(webDir, "package.json"),
      '{"name":"web","dependencies":{"react":"18.3.1","uninstalled-pkg":"1.0.0"}}',
    );
    fs.writeFileSync(
      path.join(webDir, "node_modules", "react", "package.json"),
      '{"name":"react","version":"18.3.1","license":"MIT"}',
    );
    fs.writeFileSync(path.join(tmpDir, "poly.toml"), '[workspace]\nmembers = ["apps/web"]\n');

    writeCompositeLockfile(tmpDir);

    const auditor = new LicenseAuditor();
    const report = auditor.scan(tmpDir, { deny: ["AGPL-3.0", "GPL-3.0"] });

    assert.equal(report.totalPackages, 2);
    assert.equal(report.deniedCount, 0);
    assert.equal(report.isCompliant, true);
    const reactInfo = report.packages.find((p) => p.packageName === "react");
    const unknownInfo = report.packages.find((p) => p.packageName === "uninstalled-pkg");
    assert.equal(reactInfo?.category, "Permissive");
    assert.equal(unknownInfo?.license, "UNKNOWN");
    assert.equal(unknownInfo?.category, "Unknown");
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("SBOM Generator - Exports compliant CycloneDX v1.5 and SPDX v2.3", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "poly-sbom-"));
  try {
    const webDir = path.join(tmpDir, "apps", "web");
    fs.mkdirSync(webDir, { recursive: true });
    fs.writeFileSync(
      path.join(webDir, "package.json"),
      '{"name":"web","dependencies":{"zod":"3.22.4"}}',
    );
    fs.writeFileSync(path.join(tmpDir, "poly.toml"), '[workspace]\nmembers = ["apps/web"]\n');

    writeCompositeLockfile(tmpDir);

    const generator = new SbomGenerator();

    // 1. CycloneDX v1.5
    const cdxRaw = generator.generate(tmpDir, { format: "cyclonedx" });
    const cdx = JSON.parse(cdxRaw);
    assert.equal(cdx.bomFormat, "CycloneDX");
    assert.equal(cdx.specVersion, "1.5");
    assert.ok(cdx.components.length >= 1);
    assert.ok(cdx.components[0].purl.startsWith("pkg:npm/zod"));

    // 2. SPDX v2.3
    const spdxRaw = generator.generate(tmpDir, { format: "spdx" });
    const spdx = JSON.parse(spdxRaw);
    assert.equal(spdx.spdxVersion, "SPDX-2.3");
    assert.ok(spdx.packages.length >= 2); // Root + dependency
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
