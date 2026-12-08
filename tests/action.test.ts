import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { POLY_VERSION } from "../src/version.js";

describe("GitHub Marketplace action.yml metadata", () => {
  const actionPath = path.resolve("action.yml");

  it("exists at repository root with valid Marketplace metadata and branding", () => {
    assert.equal(fs.existsSync(actionPath), true, "action.yml must exist at repo root");
    const raw = fs.readFileSync(actionPath, "utf-8");

    assert.match(raw, /^name:\s*"Poly Dependency Orchestrator"/m);
    assert.match(raw, /^description:\s*".+"/m);
    assert.match(raw, /^author:\s*"RitualDev Lab"/m);
    assert.match(raw, /^branding:/m);
    assert.match(raw, /^\s+icon:\s*"layers"/m);
    assert.match(raw, /^\s+color:\s*"blue"/m);
    assert.match(raw, /^\s+using:\s*"composite"/m);
  });

  it("defines expected CI inputs, outputs, and npm fallback", () => {
    const raw = fs.readFileSync(actionPath, "utf-8");

    for (const inputName of [
      "command:",
      "working-directory:",
      "fail-on:",
      "format:",
      "output-file:",
      "frozen:",
      "args:",
      "version:",
    ]) {
      assert.equal(raw.includes(inputName), true, `Expected input ${inputName}`);
    }

    assert.equal(raw.includes("exit-code:"), true);
    assert.equal(raw.includes("@ritualdev-lab/poly@"), true);
    assert.equal(raw.includes("GITHUB_STEP_SUMMARY"), true);
  });
});

describe("Release version & manifest consistency", () => {
  it("keeps package.json, server.json, Python SDK, and POLY_VERSION synchronized", () => {
    const pkg = JSON.parse(fs.readFileSync(path.resolve("package.json"), "utf-8")) as {
      version: string;
      files: string[];
    };
    const server = JSON.parse(fs.readFileSync(path.resolve("server.json"), "utf-8")) as {
      version: string;
      packages: Array<{
        version: string;
        runtimeHint?: string;
        packageArguments?: Array<{ type: string; value: string }>;
      }>;
    };
    const pyproject = fs.readFileSync(path.resolve("sdks/python/pyproject.toml"), "utf-8");
    const pyInit = fs.readFileSync(path.resolve("sdks/python/poly_build/__init__.py"), "utf-8");
    const pyCli = fs.readFileSync(path.resolve("sdks/python/poly_build/cli.py"), "utf-8");

    assert.equal(pkg.version, POLY_VERSION);
    assert.ok(pkg.files.includes("LICENSE"), "package.json files must include LICENSE");
    assert.equal(server.version, POLY_VERSION);
    assert.equal(server.packages[0]?.version, POLY_VERSION);
    assert.equal(server.packages[0]?.runtimeHint, "npx");
    assert.equal(server.packages[0]?.packageArguments?.[0]?.value, "mcp");
    assert.ok(pyproject.includes(`version = "${POLY_VERSION}"`));
    assert.ok(pyInit.includes(`__version__ = "${POLY_VERSION}"`));
    assert.ok(pyCli.includes(`VERSION = "${POLY_VERSION}"`));
  });
});
