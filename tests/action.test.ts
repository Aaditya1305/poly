import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";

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
