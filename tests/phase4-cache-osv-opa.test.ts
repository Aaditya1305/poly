import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import type net from "node:net";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { LocalDiskAdapter } from "../src/cache/adapter.js";
import { supportsZstd } from "../src/cache/archive.js";
import { PolyCacheManager } from "../src/cache/manager.js";
import { RemoteCloudAdapter } from "../src/cache/remote.js";
import type { PolyCloudClient } from "../src/cloud/client.js";
import { OpaPolicyEngine } from "../src/compliance/opa.js";
import { OsvClient } from "../src/compliance/osv.js";
import { PolicyEvaluator } from "../src/compliance/policy.js";
import { SupplyChainFirewall } from "../src/security/firewall.js";

test("Phase 4 (poly): Content-addressed chunked tar+zstd cache with symlinks and relative workspace paths", async () => {
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), "poly-p4-ws-"));
  const cacheDir = fs.mkdtempSync(path.join(os.tmpdir(), "poly-p4-cas-"));
  const restoreWs = fs.mkdtempSync(path.join(os.tmpdir(), "poly-p4-restore-"));

  try {
    const memberA = path.join(ws, "apps", "web", "node_modules", "pkg-a");
    const memberB = path.join(ws, "apps", "api", "node_modules", "pkg-b");
    fs.mkdirSync(memberA, { recursive: true });
    fs.mkdirSync(memberB, { recursive: true });
    fs.writeFileSync(
      path.join(ws, "apps", "web", "package.json"),
      JSON.stringify({ name: "@app/web", version: "1.0.0" }),
    );
    fs.writeFileSync(
      path.join(ws, "apps", "api", "package.json"),
      JSON.stringify({ name: "@app/api", version: "1.0.0" }),
    );
    fs.writeFileSync(path.join(memberA, "index.js"), "export const a = 1;\n".repeat(300));
    fs.writeFileSync(path.join(memberB, "index.js"), "export const b = 2;\n".repeat(300));
    fs.writeFileSync(path.join(ws, "poly.toml"), '[workspace]\nmembers = ["apps/*"]\n');
    // Relative symlink inside workspace
    try {
      fs.symlinkSync("pkg-a/index.js", path.join(ws, "apps", "web", "node_modules", "link-a.js"));
    } catch {
      // Symlinks may require Developer Mode on some Windows hosts; test handles both cleanly
    }

    const adapter = new LocalDiskAdapter({
      customRootDir: cacheDir,
      contentAddressed: true,
      chunkSizeBytes: 2048,
    });
    const manager = new PolyCacheManager(adapter);
    const saved = await manager.save(ws, { key: "cas-key-1" });
    assert.equal(saved.hit, true);
    assert.ok((adapter.getChunkStore()?.countChunks() ?? 0) >= 1);

    const restored = await adapter.restore("cas-key-1", restoreWs);
    assert.equal(restored.hit, true);
    assert.equal(
      fs.existsSync(path.join(restoreWs, "apps", "web", "node_modules", "pkg-a", "index.js")),
      true,
    );
    assert.equal(
      fs.existsSync(path.join(restoreWs, "apps", "api", "node_modules", "pkg-b", "index.js")),
      true,
    );
    const manifest = adapter.getChunkStore()?.loadBuffer("cas-key-1")?.manifest;
    assert.equal(manifest?.format, supportsZstd() ? "tar.zst" : "tar.gz");

    // Verify RemoteCloudAdapter uses tar+zstd / tar+gz preserving relative paths
    const remoteMem = new Map<string, Buffer>();
    const remoteAdapter = new RemoteCloudAdapter({
      upload: async (k: string, b: Buffer) => {
        remoteMem.set(k, b);
        return true;
      },
      download: async (k: string) => remoteMem.get(k) ?? null,
      hasKey: async (k: string) => remoteMem.has(k),
      purge: async () => ({ deletedCount: 0, freedBytes: 0 }),
    } as unknown as PolyCloudClient);
    const rSaved = await remoteAdapter.save(
      "rem-cas-1",
      [path.join(ws, "apps", "web", "node_modules")],
      {
        baseDir: ws,
      },
    );
    assert.equal(rSaved.hit, true);
    const remoteRestore = fs.mkdtempSync(path.join(os.tmpdir(), "poly-p4-rem-"));
    try {
      const rRestored = await remoteAdapter.restore("rem-cas-1", remoteRestore);
      assert.equal(rRestored.hit, true);
      assert.equal(
        fs.existsSync(path.join(remoteRestore, "apps", "web", "node_modules", "pkg-a", "index.js")),
        true,
      );
    } finally {
      fs.rmSync(remoteRestore, { recursive: true, force: true });
    }
  } finally {
    fs.rmSync(ws, { recursive: true, force: true });
    fs.rmSync(cacheDir, { recursive: true, force: true });
    fs.rmSync(restoreWs, { recursive: true, force: true });
  }
});

test("Phase 4 (poly): Air-gapped OSV DB + private registry mirror routing for audit & firewall", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "poly-osv-offline-"));
  const offlineFile = path.join(dir, "osv-npm.json");
  fs.writeFileSync(
    offlineFile,
    JSON.stringify({
      vulns: [
        {
          id: "GHSA-offline-9999",
          summary: "Critical offline advisory",
          database_specific: { severity: "CRITICAL" },
          affected: [
            {
              package: { ecosystem: "npm", name: "@acme/core" },
              ranges: [{ type: "SEMVER", events: [{ introduced: "1.0.0" }, { fixed: "1.5.0" }] }],
            },
          ],
        },
      ],
    }),
  );

  // Private registry mirror for firewall
  const mirrorHits: string[] = [];
  const mirror = http.createServer((req, res) => {
    mirrorHits.push(`${req.method} ${req.url} auth=${req.headers.authorization || ""}`);
    if (req.url === "/@acme%2Fcore") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          "dist-tags": { latest: "1.2.0" },
          time: { "1.2.0": "2020-01-01T00:00:00.000Z" },
          versions: { "1.2.0": { version: "1.2.0", license: "GPL-3.0" } },
        }),
      );
      return;
    }
    res.writeHead(404).end();
  });
  await new Promise<void>((resolve) => mirror.listen(0, "127.0.0.1", resolve));
  const port = (mirror.address() as net.AddressInfo).port;

  try {
    const osv = new OsvClient({ offlineDbPath: offlineFile, airGapped: true });
    const findings = await osv.queryPackages([
      { name: "@acme/core", ecosystem: "npm", version: "1.2.0", memberPath: "." },
      { name: "@acme/core", ecosystem: "npm", version: "1.5.0", memberPath: "." },
    ]);
    assert.equal(findings.length, 1);
    assert.equal(findings[0].id, "GHSA-offline-9999");
    assert.equal(findings[0].fixedVersion, "1.5.0");

    fs.writeFileSync(
      path.join(dir, "poly.toml"),
      `[registries.npm]\nurl = "http://127.0.0.1:${port}"\nauth_token_env = "POLY_MIRROR_TOK"\n`,
    );
    process.env.POLY_MIRROR_TOK = "mirror-secret-tok";
    try {
      const firewall = new SupplyChainFirewall();
      const ev = await firewall.evaluate(
        {
          raw: "@acme/core@1.2.0",
          ecosystem: "npm",
          namespace: "@acme",
          name: "core",
          version: "1.2.0",
        },
        { cwd: dir },
      );
      assert.equal(ev.blocked, true);
      assert.equal(ev.blockCode, "LICENSE_VIOLATION");
      assert.ok(
        mirrorHits.some(
          (h) => h.includes("/@acme%2Fcore") && h.includes("Bearer mirror-secret-tok"),
        ),
      );
    } finally {
      process.env.POLY_MIRROR_TOK = undefined;
    }
  } finally {
    mirror.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("Phase 4 (poly): Evaluates OPA/Rego policy bundles in PolicyEvaluator and OpaPolicyEngine", async () => {
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), "poly-opa-"));
  const bundleDir = path.join(ws, "policies");
  fs.mkdirSync(bundleDir, { recursive: true });

  fs.writeFileSync(
    path.join(ws, "package.json"),
    JSON.stringify({
      name: "opa-demo",
      version: "1.0.0",
      license: "MIT",
      dependencies: { lodash: "4.17.20" },
    }),
  );
  fs.writeFileSync(
    path.join(ws, "package-lock.json"),
    JSON.stringify({
      name: "opa-demo",
      lockfileVersion: 3,
      packages: { "node_modules/lodash": { version: "4.17.20", license: "MIT" } },
    }),
  );

  const rego = `package poly.security

deny[msg] {
  v := input.vulnerabilities[_]
  v.severity == "CRITICAL"
  msg := sprintf("Critical CVE %s blocked by OPA", [v.id])
}

deny[msg] {
  p := input.packages[_]
  p.name == "lodash"
  msg := "Deprecated lodash package disallowed"
}
`;
  fs.writeFileSync(path.join(bundleDir, "security.rego"), rego);

  const osvDb = path.join(ws, "osv.json");
  fs.writeFileSync(
    osvDb,
    JSON.stringify({
      vulns: [
        {
          id: "GHSA-lodash-crit",
          summary: "Prototype pollution",
          database_specific: { severity: "CRITICAL" },
          affected: [{ package: { ecosystem: "npm", name: "lodash" }, versions: ["4.17.20"] }],
        },
      ],
    }),
  );

  try {
    const opa = new OpaPolicyEngine();
    const direct = await opa.evaluateBundle(
      bundleDir,
      {
        workspaceDir: ws,
        packages: [{ name: "lodash", ecosystem: "npm", version: "4.17.20", license: "MIT" }],
        vulnerabilities: [
          {
            id: "GHSA-lodash-crit",
            packageName: "lodash",
            ecosystem: "npm",
            severity: "CRITICAL",
            installedVersion: "4.17.20",
          },
        ],
        lockfile: { checked: false, drifted: false, issuesCount: 0 },
      },
      { useCli: false },
    );
    assert.equal(direct.engine, "builtin-rego");
    assert.equal(direct.violations.length, 2);

    const evaluator = new PolicyEvaluator();
    const report = await evaluator.evaluate(ws, {
      opaBundlePath: bundleDir,
      osvOptions: { offlineDbPath: osvDb, airGapped: true },
    });
    assert.equal(report.passed, false);
    assert.ok(report.opaEngine);
    assert.ok(report.violations.some((v) => String(v.rule).startsWith("OPA:")));
  } finally {
    fs.rmSync(ws, { recursive: true, force: true });
  }
});
