import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import zlib from "node:zlib";
import { LocalDiskAdapter } from "../src/cache/adapter.js";
import { computeCacheKey, computeMemberSourceHash, computeTaskCacheKey } from "../src/cache/key.js";
import { PolyCacheManager, TASK_META_FILENAME } from "../src/cache/manager.js";
import { RemoteCloudAdapter } from "../src/cache/remote.js";
import type { PolyCloudClient } from "../src/cloud/client.js";
import { WorkspaceRunner } from "../src/workspace/runner.js";

test("Cache Key Generation", async (t) => {
  await t.test("computes deterministic cache key including platform and arch", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "poly-cache-key-"));
    const key1 = computeCacheKey(tmpDir);
    const key2 = computeCacheKey(tmpDir);

    assert.equal(key1, key2);
    assert.match(key1, new RegExp(`^poly-cache-v1-${process.platform}-${process.arch}-`));
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  await t.test("changes cache key when poly.lock content changes", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "poly-cache-key-diff-"));
    const polyLockPath = path.join(tmpDir, "poly.lock");

    fs.writeFileSync(polyLockPath, "version = 1\n");
    const key1 = computeCacheKey(tmpDir);

    fs.writeFileSync(polyLockPath, "version = 2\n");
    const key2 = computeCacheKey(tmpDir);

    assert.notEqual(key1, key2);
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });
});

test("LocalDiskAdapter & CacheManager Save / Restore", async (t) => {
  await t.test("saves and restores directories with full file integrity", async () => {
    const cacheStorageDir = fs.mkdtempSync(path.join(os.tmpdir(), "poly-adapter-cache-"));
    const workspaceDir = fs.mkdtempSync(path.join(os.tmpdir(), "poly-adapter-ws-"));

    const adapter = new LocalDiskAdapter(cacheStorageDir);
    const manager = new PolyCacheManager(adapter);

    // Create mock node_modules and .venv
    const nodeModules = path.join(workspaceDir, "node_modules", "mypkg");
    fs.mkdirSync(nodeModules, { recursive: true });
    fs.writeFileSync(path.join(nodeModules, "index.js"), "console.log('test');");

    const venv = path.join(workspaceDir, ".venv", "lib");
    fs.mkdirSync(venv, { recursive: true });
    fs.writeFileSync(path.join(venv, "py.typed"), "");

    // Save to cache
    const testKey = "test-cache-key-v1";
    const saveResult = await manager.save(workspaceDir, { key: testKey });
    assert.equal(saveResult.hit, true);
    assert.equal(saveResult.key, testKey);
    assert.ok(saveResult.sizeBytes && saveResult.sizeBytes > 0);

    // Check adapter key existence
    const exists = await adapter.hasKey(testKey);
    assert.equal(exists, true);

    // Wipe local workspace node_modules and .venv
    fs.rmSync(path.join(workspaceDir, "node_modules"), { recursive: true, force: true });
    fs.rmSync(path.join(workspaceDir, ".venv"), { recursive: true, force: true });
    assert.equal(fs.existsSync(nodeModules), false);

    // Restore from cache
    const restoreResult = await manager.restore(workspaceDir, { key: testKey });
    assert.equal(restoreResult.hit, true);
    assert.equal(fs.existsSync(path.join(nodeModules, "index.js")), true);
    assert.equal(
      fs.readFileSync(path.join(nodeModules, "index.js"), "utf-8"),
      "console.log('test');",
    );
    assert.equal(fs.existsSync(path.join(venv, "py.typed")), true);

    // Test clean
    const cleanResult = await manager.clean();
    assert.equal(cleanResult.removedKeys, 1);
    assert.ok(cleanResult.freedBytes > 0);
    assert.equal(await adapter.hasKey(testKey), false);

    // Cleanup
    fs.rmSync(cacheStorageDir, { recursive: true, force: true });
    fs.rmSync(workspaceDir, { recursive: true, force: true });
  });

  await t.test("returns cache miss when key does not exist", async () => {
    const cacheStorageDir = fs.mkdtempSync(path.join(os.tmpdir(), "poly-cache-miss-"));
    const workspaceDir = fs.mkdtempSync(path.join(os.tmpdir(), "poly-ws-miss-"));

    const adapter = new LocalDiskAdapter(cacheStorageDir);
    const manager = new PolyCacheManager(adapter);

    const result = await manager.restore(workspaceDir, { key: "non-existent-key" });
    assert.equal(result.hit, false);

    fs.rmSync(cacheStorageDir, { recursive: true, force: true });
    fs.rmSync(workspaceDir, { recursive: true, force: true });
  });
});

test("RemoteCloudAdapter.restore - Path Traversal Guards", async (t) => {
  function makeMockAdapter(entries: Array<{ path: string; data: string; mode?: number }>) {
    const payload = zlib.gzipSync(Buffer.from(JSON.stringify(entries), "utf8"));
    const mockClient = {
      download: async () => payload,
      hasKey: async () => true,
      upload: async () => true,
      purge: async () => ({ deletedCount: 0, freedBytes: 0 }),
    } as unknown as PolyCloudClient;
    return new RemoteCloudAdapter(mockClient);
  }

  await t.test(
    "rejects parent directory traversal (..), absolute paths, and prefix escapes",
    async () => {
      const parentDir = fs.mkdtempSync(path.join(os.tmpdir(), "poly-remote-sec-"));
      const targetDir = path.join(parentDir, "ws");
      const siblingDir = path.join(parentDir, "ws-evil");
      fs.mkdirSync(targetDir, { recursive: true });
      fs.mkdirSync(siblingDir, { recursive: true });

      const cases = [
        "../escaped.txt",
        "nested/../../escaped.txt",
        "../ws-evil/prefix-escape.txt",
        "/etc/poly-abs-escape.txt",
        "C:\\poly-win-escape.txt",
        ".",
      ];

      try {
        for (const maliciousPath of cases) {
          const adapter = makeMockAdapter([
            { path: "node_modules/good/index.js", data: Buffer.from("ok").toString("base64") },
            { path: maliciousPath, data: Buffer.from("pwned").toString("base64") },
          ]);

          const res = await adapter.restore("bad-key", targetDir);
          assert.equal(res.hit, false, `Expected restore to reject path '${maliciousPath}'`);
          assert.equal(
            fs.existsSync(path.join(targetDir, "node_modules/good/index.js")),
            false,
            "Atomic validation should prevent partial writes when any entry is unsafe",
          );
        }

        assert.equal(fs.existsSync(path.join(parentDir, "escaped.txt")), false);
        assert.equal(fs.existsSync(path.join(siblingDir, "prefix-escape.txt")), false);
      } finally {
        fs.rmSync(parentDir, { recursive: true, force: true });
      }
    },
  );

  await t.test("allows valid nested relative paths inside targetBaseDir", async () => {
    const targetDir = fs.mkdtempSync(path.join(os.tmpdir(), "poly-remote-valid-"));
    try {
      const adapter = makeMockAdapter([
        {
          path: "node_modules/@types/node/index.d.ts",
          data: Buffer.from("// ok").toString("base64"),
        },
      ]);
      const res = await adapter.restore("good-key", targetDir);
      assert.equal(res.hit, true);
      assert.equal(
        fs.readFileSync(
          path.join(targetDir, "node_modules", "@types", "node", "index.d.ts"),
          "utf8",
        ),
        "// ok",
      );
    } finally {
      fs.rmSync(targetDir, { recursive: true, force: true });
    }
  });
});

test("Incremental Polyglot Task-Output Caching in WorkspaceRunner", async (t) => {
  await t.test("keys tasks by source hashes, poly.lock, and upstream graph", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "poly-task-key-"));
    try {
      const sharedDir = path.join(tmpDir, "packages", "shared");
      const webDir = path.join(tmpDir, "apps", "web");
      fs.mkdirSync(path.join(sharedDir, "src"), { recursive: true });
      fs.mkdirSync(path.join(sharedDir, "dist"), { recursive: true });
      fs.mkdirSync(path.join(webDir, "src"), { recursive: true });

      fs.writeFileSync(path.join(tmpDir, "poly.lock"), "lock=v1\n");
      fs.writeFileSync(path.join(sharedDir, "src", "index.ts"), "export const v = 1;\n");
      fs.writeFileSync(path.join(webDir, "src", "app.ts"), "export const app = true;\n");

      const depGraph = new Map<string, Set<string>>([
        ["packages/shared", new Set()],
        ["apps/web", new Set(["packages/shared"])],
      ]);

      const buildHashes = () =>
        new Map<string, string>([
          ["packages/shared", computeMemberSourceHash(sharedDir)],
          ["apps/web", computeMemberSourceHash(webDir)],
        ]);

      const webKey1 = computeTaskCacheKey({
        workspaceDir: tmpDir,
        memberRelativeDir: "apps/web",
        memberAbsoluteDir: webDir,
        ecosystem: "npm",
        taskName: "build",
        command: "npm run build",
        depGraph,
        memberHashes: buildHashes(),
      });

      // Output dir changes must not invalidate source hash or task cache key
      fs.writeFileSync(path.join(sharedDir, "dist", "bundle.js"), "ignored output");
      const webKeyAfterDist = computeTaskCacheKey({
        workspaceDir: tmpDir,
        memberRelativeDir: "apps/web",
        memberAbsoluteDir: webDir,
        ecosystem: "npm",
        taskName: "build",
        command: "npm run build",
        depGraph,
        memberHashes: buildHashes(),
      });
      assert.equal(webKeyAfterDist, webKey1);

      // Upstream source change must invalidate downstream web cache key
      fs.writeFileSync(path.join(sharedDir, "src", "index.ts"), "export const v = 2;\n");
      const webKeyAfterUpstream = computeTaskCacheKey({
        workspaceDir: tmpDir,
        memberRelativeDir: "apps/web",
        memberAbsoluteDir: webDir,
        ecosystem: "npm",
        taskName: "build",
        command: "npm run build",
        depGraph,
        memberHashes: buildHashes(),
      });
      assert.notEqual(webKeyAfterUpstream, webKey1);

      // poly.lock change must also invalidate task key
      fs.writeFileSync(path.join(tmpDir, "poly.lock"), "lock=v2\n");
      const webKeyAfterLock = computeTaskCacheKey({
        workspaceDir: tmpDir,
        memberRelativeDir: "apps/web",
        memberAbsoluteDir: webDir,
        ecosystem: "npm",
        taskName: "build",
        command: "npm run build",
        depGraph,
        memberHashes: buildHashes(),
      });
      assert.notEqual(webKeyAfterLock, webKeyAfterUpstream);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  await t.test(
    "replays build artifacts locally and invalidates downstream on upstream change",
    async () => {
      const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "poly-task-run-"));
      const cacheDir = fs.mkdtempSync(path.join(os.tmpdir(), "poly-task-cache-"));
      try {
        const sharedDir = path.join(tmpDir, "packages", "shared");
        const webDir = path.join(tmpDir, "apps", "web");
        const sidecarDir = path.join(tmpDir, "apps", "sidecar");
        const spyFile = path.join(tmpDir, "exec-count.log");

        fs.mkdirSync(path.join(sharedDir, "src"), { recursive: true });
        fs.mkdirSync(path.join(webDir, "src"), { recursive: true });
        fs.mkdirSync(path.join(sidecarDir, "src"), { recursive: true });

        fs.writeFileSync(
          path.join(tmpDir, "poly.toml"),
          `[workspace]\nmembers = ["packages/*", "apps/*"]\n`,
        );
        fs.writeFileSync(path.join(tmpDir, "poly.lock"), "version = 1\n");

        const makeBuildScript = (label: string, outText: string) =>
          `const fs = require("node:fs"); const path = require("node:path"); fs.mkdirSync("dist", { recursive: true }); fs.writeFileSync(path.join("dist", "out.txt"), ${JSON.stringify(outText)}); fs.appendFileSync(${JSON.stringify(spyFile)}, ${JSON.stringify(`${label}\n`)}); console.log("built " + ${JSON.stringify(label)});`;

        fs.writeFileSync(
          path.join(sharedDir, "package.json"),
          JSON.stringify({ name: "@ws/shared", scripts: { build: "node build.cjs" } }),
        );
        fs.writeFileSync(
          path.join(sharedDir, "build.cjs"),
          makeBuildScript("shared", "shared-art"),
        );
        fs.writeFileSync(path.join(sharedDir, "src", "lib.ts"), "export const s = 1;");

        fs.writeFileSync(
          path.join(webDir, "package.json"),
          JSON.stringify({
            name: "@ws/web",
            dependencies: { "@ws/shared": "workspace:*" },
            scripts: { build: "node build.cjs" },
          }),
        );
        fs.writeFileSync(path.join(webDir, "build.cjs"), makeBuildScript("web", "web-art"));
        fs.writeFileSync(path.join(webDir, "src", "main.ts"), "export const w = 1;");

        fs.writeFileSync(
          path.join(sidecarDir, "package.json"),
          JSON.stringify({ name: "@ws/sidecar", scripts: { build: "node build.cjs" } }),
        );
        fs.writeFileSync(
          path.join(sidecarDir, "build.cjs"),
          makeBuildScript("sidecar", "sidecar-art"),
        );
        fs.writeFileSync(path.join(sidecarDir, "src", "worker.ts"), "export const k = 1;");

        const runner = new WorkspaceRunner();
        const adapter = new LocalDiskAdapter(cacheDir);

        // 1st run: cold cache misses -> executes all 3 members
        const run1 = await runner.runTask(tmpDir, "build", { cacheAdapter: adapter, silent: true });
        assert.equal(run1.length, 3);
        assert.ok(run1.every((r) => r.exitCode === 0 && r.cached === false));
        assert.equal(fs.readFileSync(path.join(webDir, "dist", "out.txt"), "utf-8"), "web-art");
        assert.equal(fs.existsSync(path.join(webDir, TASK_META_FILENAME)), false);
        const countAfterRun1 = fs.readFileSync(spyFile, "utf-8").trim().split("\n").length;
        assert.equal(countAfterRun1, 3);

        // Delete generated dist folders and re-run with no changes -> 100% cache hit & restored files
        fs.rmSync(path.join(sharedDir, "dist"), { recursive: true, force: true });
        fs.rmSync(path.join(webDir, "dist"), { recursive: true, force: true });
        fs.rmSync(path.join(sidecarDir, "dist"), { recursive: true, force: true });

        const run2 = await runner.runTask(tmpDir, "build", { cacheAdapter: adapter, silent: true });
        assert.equal(run2.length, 3);
        assert.ok(run2.every((r) => r.exitCode === 0 && r.cached === true));
        assert.equal(fs.readFileSync(path.join(webDir, "dist", "out.txt"), "utf-8"), "web-art");
        assert.equal(
          fs.readFileSync(path.join(sidecarDir, "dist", "out.txt"), "utf-8"),
          "sidecar-art",
        );
        assert.equal(fs.existsSync(path.join(webDir, TASK_META_FILENAME)), false);
        assert.equal(fs.readFileSync(spyFile, "utf-8").trim().split("\n").length, 3);

        // Modify upstream @ws/shared -> shared + downstream @ws/web re-run; unrelated sidecar hits cache
        fs.writeFileSync(path.join(sharedDir, "src", "lib.ts"), "export const s = 2;");
        const run3 = await runner.runTask(tmpDir, "build", { cacheAdapter: adapter, silent: true });
        const byMember = new Map(run3.map((r) => [r.member, r]));
        assert.equal(byMember.get("packages/shared")?.cached, false);
        assert.equal(byMember.get("apps/web")?.cached, false);
        assert.equal(byMember.get("apps/sidecar")?.cached, true);
        assert.equal(fs.readFileSync(spyFile, "utf-8").trim().split("\n").length, 5);

        // --no-cache forces live execution
        const run4 = await runner.runTask(tmpDir, "build", {
          cacheAdapter: adapter,
          cache: false,
          silent: true,
        });
        assert.ok(run4.every((r) => r.cached === false));
        assert.equal(fs.readFileSync(spyFile, "utf-8").trim().split("\n").length, 8);
      } finally {
        fs.rmSync(tmpDir, { recursive: true, force: true });
        fs.rmSync(cacheDir, { recursive: true, force: true });
      }
    },
  );

  await t.test("saves and replays task outputs through RemoteCloudAdapter", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "poly-task-remote-"));
    try {
      const store = new Map<string, Buffer>();
      const mockClient = {
        hasKey: async (key: string) => store.has(key),
        upload: async (key: string, buf: Buffer) => {
          store.set(key, buf);
          return true;
        },
        download: async (key: string) => store.get(key) ?? null,
        purge: async () => ({ deletedCount: 0, freedBytes: 0 }),
      } as unknown as PolyCloudClient;

      const remoteAdapter = new RemoteCloudAdapter(mockClient);
      const cacheManager = new PolyCacheManager(remoteAdapter);
      const memberDir = path.join(tmpDir, "apps", "api");
      fs.mkdirSync(path.join(memberDir, "build"), { recursive: true });
      fs.writeFileSync(path.join(memberDir, "build", "artifact.whl"), "wheel-bytes");

      const saveRes = await cacheManager.saveTaskOutputs({
        key: "poly-task-v1-remote-demo",
        memberDir,
        memberLabel: "apps/api",
        taskName: "build",
        command: "python -m build",
        exitCode: 0,
        stdout: "Successfully built wheel",
        stderr: "",
        durationMs: 42,
      });
      assert.equal(saveRes.hit, true);
      assert.equal(saveRes.storageBackend, "remote");
      assert.ok(store.has("poly-task-v1-remote-demo"));
      assert.equal(fs.existsSync(path.join(memberDir, TASK_META_FILENAME)), false);

      fs.rmSync(path.join(memberDir, "build"), { recursive: true, force: true });
      const restoreRes = await cacheManager.restoreTaskOutputs({
        key: "poly-task-v1-remote-demo",
        memberDir,
      });
      assert.equal(restoreRes.hit, true);
      assert.equal(restoreRes.result.storageBackend, "remote");
      assert.equal(restoreRes.meta?.stdout, "Successfully built wheel");
      assert.equal(
        fs.readFileSync(path.join(memberDir, "build", "artifact.whl"), "utf-8"),
        "wheel-bytes",
      );
      assert.equal(fs.existsSync(path.join(memberDir, TASK_META_FILENAME)), false);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
