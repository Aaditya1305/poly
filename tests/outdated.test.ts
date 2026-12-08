import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  clearOutdatedRegistryCache,
  fetchLatestVersion,
  scanOutdatedDependencies,
} from "../src/outdated/checker.js";
import { formatOutdatedReport, isColorEnabled, stripAnsi } from "../src/outdated/formatter.js";
import { cleanVersion, compareSemver, parseSemver } from "../src/outdated/semver.js";
import type { OutdatedScanReport } from "../src/outdated/types.js";
import { executeBatchUpgrade, patchManifestVersion } from "../src/outdated/upgrader.js";

test("Outdated Intelligence - Semver Parsing & Comparison", async (t) => {
  await t.test("cleanVersion strips prefixes properly", () => {
    assert.equal(cleanVersion("^1.2.3"), "1.2.3");
    assert.equal(cleanVersion("~0.4.1"), "0.4.1");
    assert.equal(cleanVersion(">=2.0.0"), "2.0.0");
    assert.equal(cleanVersion("v3.1.4"), "3.1.4");
    assert.equal(cleanVersion(""), "0.0.0");
  });

  await t.test("parseSemver decomposes numeric version parts", () => {
    assert.deepEqual(parseSemver("1.2.3"), [1, 2, 3]);
    assert.deepEqual(parseSemver("^2.10.4-beta.1"), [2, 10, 4]);
    assert.deepEqual(parseSemver("v0.5"), [0, 5, 0]);
  });

  await t.test("compareSemver identifies major diff", () => {
    const res = compareSemver("^1.4.0", "2.0.0");
    assert.equal(res.isOutdated, true);
    assert.equal(res.diff, "major");
  });

  await t.test("compareSemver identifies minor diff", () => {
    const res = compareSemver("~1.2.0", "1.5.1");
    assert.equal(res.isOutdated, true);
    assert.equal(res.diff, "minor");
  });

  await t.test("compareSemver identifies patch diff", () => {
    const res = compareSemver("1.2.3", "1.2.5");
    assert.equal(res.isOutdated, true);
    assert.equal(res.diff, "patch");
  });

  await t.test("compareSemver identifies up-to-date packages", () => {
    const res = compareSemver("1.2.3", "1.2.3");
    assert.equal(res.isOutdated, false);
    assert.equal(res.diff, "unknown");
  });
});

test("Outdated Intelligence - Manifest Patching", async (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "poly-outdated-manifest-"));

  await t.test("patches package.json dependencies and devDependencies", () => {
    const pkgPath = path.join(tmpDir, "package.json");
    fs.writeFileSync(
      pkgPath,
      JSON.stringify(
        {
          name: "test-app",
          dependencies: { zod: "^3.22.0" },
          devDependencies: { typescript: "~5.0.0" },
        },
        null,
        2,
      ),
      "utf-8",
    );

    const patchedDep = patchManifestVersion(pkgPath, "zod", "3.24.0");
    assert.equal(patchedDep, true);

    const patchedDev = patchManifestVersion(pkgPath, "typescript", "5.8.0");
    assert.equal(patchedDev, true);

    const updated = JSON.parse(fs.readFileSync(pkgPath, "utf-8"));
    assert.equal(updated.dependencies.zod, "^3.24.0");
    assert.equal(updated.devDependencies.typescript, "^5.8.0");
  });

  await t.test("patches requirements.txt", () => {
    const reqPath = path.join(tmpDir, "requirements.txt");
    fs.writeFileSync(reqPath, "fastapi==0.100.0\nuvicorn==0.20.0\n", "utf-8");

    const patched = patchManifestVersion(reqPath, "fastapi", "0.115.0");
    assert.equal(patched, true);

    const content = fs.readFileSync(reqPath, "utf-8");
    assert.ok(content.includes("fastapi==0.115.0"));
    assert.ok(content.includes("uvicorn==0.20.0"));
  });

  await t.test("patches Cargo.toml", () => {
    const cargoPath = path.join(tmpDir, "Cargo.toml");
    fs.writeFileSync(
      cargoPath,
      `[package]\nname = "rust-app"\nversion = "0.1.0"\n\n[dependencies]\ntokio = "1.30.0"\nserde = "1.0.180"\n`,
      "utf-8",
    );

    const patched = patchManifestVersion(cargoPath, "tokio", "1.42.0");
    assert.equal(patched, true);

    const content = fs.readFileSync(cargoPath, "utf-8");
    assert.ok(content.includes('tokio = "1.42.0"'));
  });

  await t.test("patches go.mod", () => {
    const goModPath = path.join(tmpDir, "go.mod");
    fs.writeFileSync(
      goModPath,
      "module example.com/app\n\ngo 1.22\n\nrequire (\n\tgithub.com/gin-gonic/gin v1.9.0\n)\n",
      "utf-8",
    );

    const patched = patchManifestVersion(goModPath, "github.com/gin-gonic/gin", "1.10.0");
    assert.equal(patched, true);

    const content = fs.readFileSync(goModPath, "utf-8");
    assert.ok(content.includes("github.com/gin-gonic/gin v1.10.0"));
  });

  // Cleanup
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test("Outdated Intelligence - Table Formatting & NO_COLOR", async (t) => {
  const sampleReport: OutdatedScanReport = {
    totalScanned: 12,
    outdatedCount: 3,
    majorCount: 1,
    minorCount: 1,
    patchCount: 1,
    durationMs: 42,
    packages: [
      {
        name: "@organization/very-long-scoped-package-name",
        ecosystem: "npm",
        current: "1.2.3",
        latest: "2.0.0-alpha.12",
        diff: "major",
        memberPath: "apps/web-frontend",
      },
      {
        name: "github.com/gin-gonic/gin",
        ecosystem: "go",
        current: "1.9.0",
        latest: "1.10.0",
        diff: "minor",
        memberPath: "services/backend-api/worker",
      },
      {
        name: "zod",
        ecosystem: "npm",
        current: "3.22.0",
        latest: "3.22.4",
        diff: "patch",
        memberPath: ".",
      },
    ],
  };

  await t.test("aligns columns dynamically without truncating long values", () => {
    const output = formatOutdatedReport(sampleReport, { color: true });
    const plainLines = stripAnsi(output).split("\n");

    const headerLine = plainLines.find((line) => line.startsWith("Package"));
    assert.ok(headerLine, "Expected header line to be present");

    const currentCol = headerLine.indexOf("Current");
    const latestCol = headerLine.indexOf("Latest");
    const typeCol = headerLine.indexOf("Type");
    const ecoCol = headerLine.indexOf("Ecosystem");
    const locCol = headerLine.indexOf("Location");

    assert.ok(currentCol > 0);
    assert.ok(latestCol > currentCol);
    assert.ok(typeCol > latestCol);
    assert.ok(ecoCol > typeCol);
    assert.ok(locCol > ecoCol);

    const row1 = plainLines.find((line) =>
      line.startsWith("@organization/very-long-scoped-package-name"),
    );
    const row2 = plainLines.find((line) => line.startsWith("github.com/gin-gonic/gin"));
    const row3 = plainLines.find((line) => line.startsWith("zod "));

    assert.ok(row1, "Long scoped package name should not be truncated");
    assert.ok(row2, "Go module path should not be truncated");
    assert.ok(row3, "Short package row should be present");

    assert.equal(row1.indexOf("1.2.3", currentCol), currentCol);
    assert.equal(row1.indexOf("2.0.0-alpha.12", latestCol), latestCol);
    assert.equal(row1.indexOf("MAJOR", typeCol), typeCol);
    assert.equal(row1.indexOf("npm", ecoCol), ecoCol);
    assert.equal(row1.indexOf("apps/web-frontend", locCol), locCol);

    assert.equal(row2.indexOf("1.9.0", currentCol), currentCol);
    assert.equal(row2.indexOf("1.10.0", latestCol), latestCol);
    assert.equal(row2.indexOf("MINOR", typeCol), typeCol);
    assert.equal(row2.indexOf("go", ecoCol), ecoCol);
    assert.equal(row2.indexOf("services/backend-api/worker", locCol), locCol);

    assert.equal(row3.indexOf("3.22.0", currentCol), currentCol);
    assert.equal(row3.indexOf("3.22.4", latestCol), latestCol);
    assert.equal(row3.indexOf("PATCH", typeCol), typeCol);
    assert.equal(row3.indexOf("npm", ecoCol), ecoCol);
    assert.equal(row3.indexOf(".", locCol), locCol);
  });

  await t.test("includes ANSI colors when color is enabled", () => {
    const output = formatOutdatedReport(sampleReport, { color: true });
    assert.ok(output.includes("\x1b[31mMAJOR\x1b[0m"));
    assert.ok(output.includes("\x1b[33mMINOR\x1b[0m"));
    assert.ok(output.includes("\x1b[32mPATCH\x1b[0m"));
  });

  await t.test("strips all ANSI escape sequences when NO_COLOR=1 is set", () => {
    const prevNoColor = process.env.NO_COLOR;
    process.env.NO_COLOR = "1";
    try {
      assert.equal(isColorEnabled(), false);
      const output = formatOutdatedReport(sampleReport);
      const ansiPattern = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`);
      assert.equal(ansiPattern.test(output), false, "Expected zero ANSI escape sequences");
      assert.ok(output.includes("@organization/very-long-scoped-package-name"));
      assert.ok(output.includes("Legend: MAJOR (Breaking) | MINOR (Features) | PATCH (Bug Fixes)"));
      assert.ok(output.includes("Summary: 1 major, 1 minor, 1 patch updates available."));
    } finally {
      if (prevNoColor === undefined) {
        Reflect.deleteProperty(process.env, "NO_COLOR");
      } else {
        process.env.NO_COLOR = prevNoColor;
      }
    }
  });
});

test("Outdated Intelligence - Unified Registry Mirror, Auth & Air-Gap Support", async (t) => {
  const wsDir = fs.mkdtempSync(path.join(os.tmpdir(), "poly-outdated-mirror-"));
  const prevFetch = globalThis.fetch;
  const prevToken = process.env.CORP_NPM_TOKEN;
  const prevAirGap = process.env.POLY_AIR_GAPPED;

  try {
    fs.writeFileSync(
      path.join(wsDir, "poly.toml"),
      `[registries.npm]\nurl = "https://npm.internal.corp/repository"\nauth_token_env = "CORP_NPM_TOKEN"\n`,
      "utf-8",
    );
    fs.writeFileSync(
      path.join(wsDir, "package.json"),
      JSON.stringify({ name: "corp-app", dependencies: { zod: "^3.22.0" } }),
      "utf-8",
    );
    process.env.CORP_NPM_TOKEN = "corp-secret-token";
    clearOutdatedRegistryCache();

    await t.test(
      "routes scanOutdatedDependencies through configured private mirror + Bearer auth",
      async () => {
        const seenRequests: Array<{ url: string; auth: string | null }> = [];
        globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
          const headers = new Headers(init?.headers);
          seenRequests.push({ url: String(input), auth: headers.get("Authorization") });
          return new Response(JSON.stringify({ version: "3.24.2" }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          });
        }) as typeof fetch;

        const report = await scanOutdatedDependencies(wsDir);
        assert.equal(report.outdatedCount, 1);
        assert.equal(report.packages[0]?.latest, "3.24.2");
        assert.equal(seenRequests.length, 1);
        assert.equal(seenRequests[0]?.url, "https://npm.internal.corp/repository/zod/latest");
        assert.equal(seenRequests[0]?.auth, "Bearer corp-secret-token");
      },
    );

    await t.test("blocks unmirrored ecosystems when POLY_AIR_GAPPED=1", async () => {
      clearOutdatedRegistryCache();
      process.env.POLY_AIR_GAPPED = "1";
      let fetchedPublicPypi = false;
      globalThis.fetch = (async () => {
        fetchedPublicPypi = true;
        return new Response(JSON.stringify({ info: { version: "9.9.9" } }), { status: 200 });
      }) as typeof fetch;

      const latest = await fetchLatestVersion("fastapi", "pypi", { workspaceDir: wsDir });
      assert.equal(latest, null);
      assert.equal(fetchedPublicPypi, false);
    });
  } finally {
    globalThis.fetch = prevFetch;
    clearOutdatedRegistryCache();
    if (prevToken === undefined) Reflect.deleteProperty(process.env, "CORP_NPM_TOKEN");
    else process.env.CORP_NPM_TOKEN = prevToken;
    if (prevAirGap === undefined) Reflect.deleteProperty(process.env, "POLY_AIR_GAPPED");
    else process.env.POLY_AIR_GAPPED = prevAirGap;
    fs.rmSync(wsDir, { recursive: true, force: true });
  }
});
