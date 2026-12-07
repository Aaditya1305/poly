import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { PolyDoctor } from "../src/doctor/checker.js";
import type { DoctorReport } from "../src/doctor/types.js";

test("PolyDoctor - System & Toolchain Diagnostics", async (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "poly-doctor-test-"));
  const doctor = new PolyDoctor();

  await t.test("executes complete diagnostic report", async () => {
    const report = await doctor.diagnose(tmpDir);

    assert.ok(report.checks.length >= 6);
    assert.ok(typeof report.durationMs === "number");
    assert.ok(["OK", "WARN", "FAIL"].includes(report.overallStatus));

    // Verify Node runtime check
    const nodeCheck = report.checks.find((c) => c.id === "toolchain-node");
    assert.ok(nodeCheck);
    assert.equal(nodeCheck?.status, "OK");
    assert.ok(nodeCheck?.version);

    // Verify categories are present
    const categories = new Set(report.checks.map((c) => c.category));
    assert.ok(categories.has("Toolchain"));
    assert.ok(categories.has("BuildEnvironment"));
    assert.ok(categories.has("NetworkRegistry"));
    assert.ok(categories.has("WorkspaceIntegrity"));
  });

  await t.test("emits structured --json output for Node, Python, Rust, and Go", async () => {
    const jsonDir = fs.mkdtempSync(path.join(os.tmpdir(), "poly-doctor-json-"));
    try {
      const report = await doctor.diagnose(jsonDir);

      // Mirror the `poly doctor --json` serialization contract.
      const parsed = JSON.parse(JSON.stringify(report, null, 2)) as DoctorReport;

      // Top-level health status and summary counts
      assert.ok(["OK", "WARN", "FAIL"].includes(parsed.overallStatus));
      assert.equal(typeof parsed.durationMs, "number");
      assert.ok(parsed.durationMs >= 0);
      assert.equal(parsed.passedCount + parsed.warnCount + parsed.failCount, parsed.checks.length);
      assert.equal(parsed.passedCount, parsed.checks.filter((c) => c.status === "OK").length);
      assert.equal(parsed.warnCount, parsed.checks.filter((c) => c.status === "WARN").length);
      assert.equal(parsed.failCount, parsed.checks.filter((c) => c.status === "FAIL").length);

      const expectedStatus = parsed.failCount > 0 ? "FAIL" : parsed.warnCount > 0 ? "WARN" : "OK";
      assert.equal(parsed.overallStatus, expectedStatus);

      // Every check must expose the structured fields consumed by JSON clients
      const categories = new Set([
        "Toolchain",
        "BuildEnvironment",
        "NetworkRegistry",
        "WorkspaceIntegrity",
      ]);
      for (const check of parsed.checks) {
        assert.equal(typeof check.id, "string");
        assert.ok(check.id.length > 0);
        assert.equal(typeof check.name, "string");
        assert.ok(categories.has(check.category));
        assert.ok(["OK", "WARN", "FAIL"].includes(check.status));
        assert.equal(typeof check.message, "string");
        if (check.version !== undefined) {
          assert.equal(typeof check.version, "string");
          assert.ok(check.version.trim().length > 0);
        }
        if (check.remediation !== undefined) {
          assert.equal(typeof check.remediation, "string");
        }
      }
      assert.equal(
        new Set(parsed.checks.map((c) => c.id)).size,
        parsed.checks.length,
        "check ids must be unique",
      );

      const toolchainChecks = parsed.checks.filter((c) => c.category === "Toolchain");
      assert.ok(toolchainChecks.length >= 4);

      // Node.js runtime
      const node = parsed.checks.find((c) => c.id === "toolchain-node");
      assert.ok(node);
      assert.equal(node.name, "Node.js Runtime");
      assert.equal(node.category, "Toolchain");
      assert.ok(["OK", "WARN"].includes(node.status));
      assert.equal(node.version, process.version);
      assert.match(node.message, /Node\.js/);

      // Python runtime: optional, so a missing interpreter is a warning without a version
      const python = parsed.checks.find((c) => c.id === "toolchain-python");
      assert.ok(python);
      assert.equal(python.name, "Python Runtime");
      assert.equal(python.category, "Toolchain");
      assert.ok(["OK", "WARN"].includes(python.status));
      if (python.status === "OK") {
        assert.equal(typeof python.version, "string");
        assert.match(python.version ?? "", /Python/i);
        assert.match(python.message, /Python/i);
      } else {
        assert.equal(python.version, undefined);
        assert.equal(typeof python.remediation, "string");
      }

      // Rust / Cargo: optional, so a missing toolchain is a warning without a version
      const rust = parsed.checks.find((c) => c.id === "toolchain-rust-cargo");
      assert.ok(rust);
      assert.equal(rust.name, "Rust & Cargo");
      assert.equal(rust.category, "Toolchain");
      assert.ok(["OK", "WARN"].includes(rust.status));
      if (rust.status === "OK") {
        assert.equal(typeof rust.version, "string");
        assert.match(rust.version ?? "", /cargo/i);
        assert.match(rust.message, /cargo/i);
      } else {
        assert.equal(rust.version, undefined);
        assert.equal(typeof rust.remediation, "string");
      }

      // Go compiler: optional, so a missing toolchain is a warning without a version
      const go = parsed.checks.find((c) => c.id === "toolchain-go");
      assert.ok(go);
      assert.equal(go.name, "Go Compiler");
      assert.equal(go.category, "Toolchain");
      assert.ok(["OK", "WARN"].includes(go.status));
      if (go.status === "OK") {
        assert.equal(typeof go.version, "string");
        assert.match(go.version ?? "", /^go version/i);
        assert.match(go.message, /^go version/i);
      } else {
        assert.equal(go.version, undefined);
        assert.equal(typeof go.remediation, "string");
      }
    } finally {
      fs.rmSync(jsonDir, { recursive: true, force: true });
    }
  });

  await t.test("detects workspace drift in doctor report", async () => {
    const driftDir = fs.mkdtempSync(path.join(os.tmpdir(), "poly-doctor-drift-"));
    // Create an invalid or drifted poly.lock
    fs.writeFileSync(
      path.join(driftDir, "poly.toml"),
      '[workspace]\nmembers = ["nonexistent/*"]\n',
    );
    fs.writeFileSync(path.join(driftDir, "poly.lock"), "version = 1\n");

    const report = await doctor.diagnose(driftDir);
    const lockCheck = report.checks.find((c) => c.id === "workspace-lock-drift");
    assert.ok(lockCheck);

    fs.rmSync(driftDir, { recursive: true, force: true });
  });

  fs.rmSync(tmpDir, { recursive: true, force: true });
});
