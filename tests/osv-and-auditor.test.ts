import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { AttestationEngine } from "../src/compliance/attestation.js";
import { CrossStackAuditor } from "../src/compliance/auditor.js";
import { SecurityAutoHealer } from "../src/compliance/fixer.js";
import { OsvClient } from "../src/compliance/osv.js";

test("DSSE PAE binds payloadType and verifies multi-signature envelopes", () => {
  const engine = new AttestationEngine();
  const { privateKey, publicKey } = engine.generateKeyPair();
  const statement = engine.generateStatement({ workspaceDir: process.cwd(), subjects: [] });
  const envelope = engine.signStatement(statement, privateKey, "key-primary");

  // Mutating payloadType must invalidate PAE signature
  const tamperedType = { ...envelope, payloadType: "application/json" };
  assert.equal(engine.verifyEnvelope(tamperedType, publicKey).signatureVerified, false);

  // Prepending an unverified key signature should still verify when second signature matches
  const multiSig = {
    ...envelope,
    signatures: [{ keyid: "untrusted-key", sig: "AAAA" }, ...envelope.signatures],
  };
  assert.equal(engine.verifyEnvelope(multiSig, publicKey).signatureVerified, true);
});

test("OsvClient chunks >500 packages and hydrates /v1/vulns/{id} records", async () => {
  const originalFetch = globalThis.fetch;
  const batchSizes: number[] = [];
  const hydratedIds: string[] = [];

  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url =
      typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    if (url.endsWith("/v1/querybatch")) {
      const body = JSON.parse(String(init?.body)) as { queries: unknown[] };
      batchSizes.push(body.queries.length);
      return new Response(
        JSON.stringify({
          results: body.queries.map((_, idx) =>
            idx === 0 && batchSizes.length === 1
              ? { vulns: [{ id: "GHSA-hydration-0001", modified: "2026-01-01T00:00:00Z" }] }
              : {},
          ),
        }),
        { status: 200 },
      );
    }
    if (url.includes("/v1/vulns/GHSA-hydration-0001")) {
      hydratedIds.push("GHSA-hydration-0001");
      return new Response(
        JSON.stringify({
          id: "GHSA-hydration-0001",
          summary: "Hydrated prototype pollution advisory",
          database_specific: { severity: "HIGH" },
          affected: [
            {
              package: { ecosystem: "npm", name: "pkg-0" },
              ranges: [{ type: "SEMVER", events: [{ introduced: "0" }, { fixed: "2.10.0" }] }],
            },
          ],
        }),
        { status: 200 },
      );
    }
    return new Response("{}", { status: 404 });
  }) as typeof fetch;

  try {
    const client = new OsvClient();
    const pkgs = Array.from({ length: 505 }, (_, i) => ({
      name: `pkg-${i}`,
      ecosystem: "npm" as const,
      version: "1.0.0",
      memberPath: ".",
    }));

    const findings = await client.queryPackages(pkgs);
    assert.deepEqual(batchSizes, [500, 5]);
    assert.deepEqual(hydratedIds, ["GHSA-hydration-0001"]);
    assert.equal(findings.length, 1);
    assert.equal(findings[0].severity, "HIGH");
    assert.equal(findings[0].fixedVersion, "2.10.0");
    assert.equal(findings[0].summary, "Hydrated prototype pollution advisory");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("CrossStackAuditor parses real lockfiles across npm, pnpm, Cargo, Go, and Python", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "poly-lockfiles-"));
  try {
    fs.writeFileSync(
      path.join(tmpDir, "package-lock.json"),
      JSON.stringify({
        lockfileVersion: 3,
        packages: {
          "": { version: "1.0.0" },
          "node_modules/lodash": { version: "4.17.21" },
          "node_modules/@scope/pkg": { version: "2.0.1" },
        },
      }),
    );
    fs.writeFileSync(
      path.join(tmpDir, "pnpm-lock.yaml"),
      "lockfileVersion: '9.0'\npackages:\n  'ms@2.1.3':\n    resolution: {}\n",
    );
    fs.writeFileSync(
      path.join(tmpDir, "Cargo.lock"),
      '[[package]]\nname = "serde"\nversion = "1.0.210"\n',
    );
    fs.writeFileSync(path.join(tmpDir, "go.sum"), "golang.org/x/net v0.28.0 h1:abc=\n");
    fs.writeFileSync(path.join(tmpDir, "requirements.txt"), "requests==2.32.3\n# comment\n");
    fs.writeFileSync(
      path.join(tmpDir, "uv.lock"),
      '[[package]]\nname = "pydantic"\nversion = "2.9.2"\n',
    );

    const deps = new CrossStackAuditor().collectDependencies(tmpDir);
    const has = (eco: string, name: string, ver: string) =>
      deps.some((d) => d.ecosystem === eco && d.name === name && d.version === ver);

    assert.equal(has("npm", "lodash", "4.17.21"), true);
    assert.equal(has("npm", "@scope/pkg", "2.0.1"), true);
    assert.equal(has("npm", "ms", "2.1.3"), true);
    assert.equal(has("cargo", "serde", "1.0.210"), true);
    assert.equal(has("go", "golang.org/x/net", "0.28.0"), true);
    assert.equal(has("pypi", "requests", "2.32.3"), true);
    assert.equal(has("pypi", "pydantic", "2.9.2"), true);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("SecurityAutoHealer selects highest semver fix (1.10.0 > 1.9.0)", async () => {
  const healer = new SecurityAutoHealer();
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "poly-semver-"));
  const pkgPath = path.join(tmpDir, "package.json");
  fs.writeFileSync(pkgPath, JSON.stringify({ name: "app", dependencies: { foo: "1.0.0" } }));

  const fakeAuditor = {
    audit: async () => ({
      scannedPackages: 1,
      vulnerablePackages: 1,
      totalFindings: 2,
      durationMs: 1,
      hasFailure: false,
      findings: [
        {
          id: "CVE-1",
          packageName: "foo",
          ecosystem: "npm",
          installedVersion: "1.0.0",
          severity: "HIGH",
          summary: "Issue 1",
          fixedVersion: "1.9.0",
          referenceUrl: "https://osv.dev/CVE-1",
          memberPath: ".",
        },
        {
          id: "CVE-2",
          packageName: "foo",
          ecosystem: "npm",
          installedVersion: "1.0.0",
          severity: "CRITICAL",
          summary: "Issue 2",
          fixedVersion: "1.10.0",
          referenceUrl: "https://osv.dev/CVE-2",
          memberPath: ".",
        },
      ],
    }),
  };

  (healer as unknown as { auditor: typeof fakeAuditor }).auditor = fakeAuditor;

  try {
    const report = await healer.fix(tmpDir);
    assert.equal(report.fixedCount, 1);
    assert.equal(report.remediated[0].fixedVersion, "1.10.0");
    const updated = JSON.parse(fs.readFileSync(pkgPath, "utf-8"));
    assert.equal(updated.dependencies.foo, "^1.10.0");
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
