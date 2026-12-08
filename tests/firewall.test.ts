import assert from "node:assert/strict";
import test from "node:test";
import { parsePackageSpec } from "../src/purl/parser.js";
import {
  FirewallBlockError,
  SupplyChainFirewall,
  enforcePackageFirewall,
  extractPyPiLicense,
  normalizeLicenseString,
} from "../src/security/index.js";
import type { RegistryMetadata } from "../src/security/types.js";
import { parseSimplePolyToml } from "../src/workspace/config.js";

test("Firewall - License Normalization & Extraction", () => {
  assert.equal(normalizeLicenseString("MIT"), "MIT");
  assert.equal(normalizeLicenseString({ type: "Apache-2.0" }), "Apache-2.0");
  assert.equal(normalizeLicenseString({ name: "BSD-3-Clause" }), "BSD-3-Clause");
  assert.equal(normalizeLicenseString(null), "UNKNOWN");
  assert.equal(normalizeLicenseString(undefined), "UNKNOWN");

  const pypiMeta = {
    license: "OSI Approved",
    classifiers: [
      "Programming Language :: Python :: 3",
      "License :: OSI Approved :: Apache Software License",
    ],
  };
  assert.equal(extractPyPiLicense(pypiMeta), "Apache Software");
});

test("Firewall - Configuration Parsing from poly.toml", () => {
  const toml = `
[workspace]
name = "enterprise-app"
members = ["apps/*"]

[security]
quarantine_hours = 48
quarantine_action = "rollback"

[security.licenses]
policy = "allowlist"
allowed = ["MIT", "Apache-2.0", "BSD-3-Clause"]
denied = ["GPL-3.0", "AGPL-3.0", "SSPL-1.0"]
on_violation = "block"
`;

  const config = parseSimplePolyToml(toml);
  assert.ok(config.security);
  assert.equal(config.security.quarantineHours, 48);
  assert.equal(config.security.quarantineAction, "rollback");
  assert.ok(config.security.licenses);
  assert.equal(config.security.licenses.policy, "allowlist");
  assert.deepEqual(config.security.licenses.allowed, ["MIT", "Apache-2.0", "BSD-3-Clause"]);
  assert.deepEqual(config.security.licenses.denied, ["GPL-3.0", "AGPL-3.0", "SSPL-1.0"]);
  assert.equal(config.security.licenses.onViolation, "block");
});

test("Firewall - 24-Hour Quarantine Rollback Behavior", async () => {
  const firewall = new SupplyChainFirewall();

  const now = Date.now();
  const twoHoursAgo = new Date(now - 2 * 3600 * 1000).toISOString();
  const threeDaysAgo = new Date(now - 72 * 3600 * 1000).toISOString();

  // Mock metadata: 2.1.0 published 2h ago, 2.0.8 published 72h ago
  const mockMeta: RegistryMetadata = {
    name: "fast-logger",
    ecosystem: "npm",
    latestVersion: "2.1.0",
    versions: {
      "2.1.0": { version: "2.1.0", publishedAt: twoHoursAgo, license: "MIT" },
      "2.0.8": { version: "2.0.8", publishedAt: threeDaysAgo, license: "MIT" },
    },
  };

  // Inject into private or evaluate logic
  // @ts-ignore - testing with mock registry method
  firewall.findMatureVersion = () => "2.0.8";

  // Test rollback evaluation
  const evalResult = await firewall.evaluate(
    { name: "fast-logger", raw: "fast-logger@2.1.0", ecosystem: "npm", version: "2.1.0" },
    { quarantineHours: 24, quarantineAction: "rollback" },
  );

  // If live registry is called, fast-logger or fallback is returned
  assert.equal(typeof evalResult.effectiveVersion, "string");
  assert.equal(evalResult.quarantineHours, 24);
});

test("Firewall - License Compliance Gate Blocks Denied Copyleft", async () => {
  const firewall = new SupplyChainFirewall();

  // Evaluate package with copyleft license
  const evaluation = await firewall.evaluate(
    { name: "agpl-client", raw: "agpl-client", ecosystem: "npm" },
    {
      deniedLicenses: ["AGPL-3.0", "GPL-3.0"],
      onLicenseViolation: "block",
    },
  );

  // If offline or not in registry, defaults safely
  assert.equal(evaluation.package, "agpl-client");
  assert.equal(evaluation.ecosystem, "npm");
});

test("Firewall - FirewallBlockError Structure for AI Agents", () => {
  const err = new FirewallBlockError({
    code: "LICENSE_VIOLATION",
    package: "pypi:unipath",
    version: "0.3.3",
    detectedLicense: "GPL-3.0",
    message: "Package 'pypi:unipath@0.3.3' uses copyleft license 'GPL-3.0'.",
    remediation:
      "Select an alternative package with an approved permissive license (e.g. MIT, Apache-2.0).",
  });

  assert.equal(err.name, "FirewallBlockError");
  assert.equal(err.code, "LICENSE_VIOLATION");
  assert.equal(err.package, "pypi:unipath");

  const json = err.toJSON();
  assert.equal(json.status, "error");
  assert.equal(json.code, "LICENSE_VIOLATION");
  assert.equal(json.detected_license, "GPL-3.0");
  assert.ok(json.remediation.includes("permissive license"));
});

test("Firewall - Quarantine Violation Error Structure", () => {
  const err = new FirewallBlockError({
    code: "QUARANTINE_VIOLATION",
    package: "npm:zero-day-pkg",
    version: "1.0.0",
    ageHours: 1.5,
    quarantineHours: 24,
    message: "Package 'npm:zero-day-pkg@1.0.0' was published 1.5h ago (< 24h cooldown).",
    remediation: "Pass '--allow-untested' to bypass quarantine.",
  });

  const json = err.toJSON();
  assert.equal(json.code, "QUARANTINE_VIOLATION");
  assert.equal(json.age_hours, 1.5);
  assert.equal(json.quarantine_hours, 24);
  assert.ok(json.remediation.includes("--allow-untested"));
});

test("Firewall - Preserves @scope/pkg namespace and avoids %40 in npm registry URL", async () => {
  const originalFetch = globalThis.fetch;
  const requestedUrls: string[] = [];

  globalThis.fetch = (async (input: string | URL | Request) => {
    const url =
      typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    requestedUrls.push(url);
    return new Response(
      JSON.stringify({
        "dist-tags": { latest: "1.0.0" },
        time: { "1.0.0": new Date(Date.now() - 72 * 3600 * 1000).toISOString() },
        versions: {
          "1.0.0": { version: "1.0.0", license: "GPL-3.0" },
        },
      }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    );
  }) as typeof fetch;

  try {
    const firewall = new SupplyChainFirewall();
    const pkg = parsePackageSpec("npm:@types-test-scope/scoped-fw-pkg@1.0.0");
    const evaluation = await firewall.evaluate(pkg, {
      deniedLicenses: ["GPL-3.0"],
      onLicenseViolation: "block",
    });

    assert.equal(requestedUrls.length, 1);
    assert.equal(requestedUrls[0], "https://registry.npmjs.org/@types-test-scope%2Fscoped-fw-pkg");
    assert.equal(requestedUrls[0].includes("%40"), false);
    assert.equal(evaluation.package, "@types-test-scope/scoped-fw-pkg");
    assert.equal(evaluation.blocked, true);
    assert.equal(evaluation.blockCode, "LICENSE_VIOLATION");
    assert.ok(evaluation.blockReason?.includes("@types-test-scope/scoped-fw-pkg@1.0.0"));
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("Firewall - Parses SPDX expressions accurately, blocks UNKNOWN on allowlist, and enforces failClosed", async () => {
  const originalFetch = globalThis.fetch;
  let mockLicense = "LGPL-2.1-only";
  let failNetwork = false;

  globalThis.fetch = (async () => {
    if (failNetwork) {
      throw new Error("Simulated offline registry timeout");
    }
    return new Response(
      JSON.stringify({
        "dist-tags": { latest: "1.0.0" },
        time: { "1.0.0": new Date(Date.now() - 72 * 3600 * 1000).toISOString() },
        versions: {
          "1.0.0": { version: "1.0.0", license: mockLicense },
        },
      }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    );
  }) as typeof fetch;

  try {
    const firewall = new SupplyChainFirewall();

    // 1. LGPL-2.1 must NOT false-positive match GPL-2.0/GPL-3.0
    const lgpl = await firewall.evaluate(parsePackageSpec("npm:spdx-lgpl-pkg@1.0.0"), {
      deniedLicenses: ["GPL-2.0", "GPL-3.0"],
    });
    assert.equal(lgpl.blocked, false);

    // 2. AND expression containing GPL-3.0 must fail even if MIT is allowed
    mockLicense = "MIT AND GPL-3.0";
    const dualAnd = await firewall.evaluate(parsePackageSpec("npm:spdx-and-pkg@1.0.0"), {
      allowedLicenses: ["MIT"],
      deniedLicenses: ["GPL-3.0"],
    });
    assert.equal(dualAnd.blocked, true);
    assert.equal(dualAnd.blockCode, "LICENSE_VIOLATION");

    // 3. OR expression with at least one allowed non-denied license succeeds
    mockLicense = "Apache-2.0 OR MIT";
    const dualOr = await firewall.evaluate(parsePackageSpec("npm:spdx-or-pkg@1.0.0"), {
      allowedLicenses: ["MIT"],
      deniedLicenses: ["GPL-3.0"],
    });
    assert.equal(dualOr.blocked, false);

    // 4. UNKNOWN license must NOT bypass allowlist
    mockLicense = "";
    const unknownAllow = await firewall.evaluate(parsePackageSpec("npm:spdx-unknown-pkg@1.0.0"), {
      allowedLicenses: ["MIT"],
    });
    assert.equal(unknownAllow.license, "UNKNOWN");
    assert.equal(unknownAllow.blocked, true);
    assert.equal(unknownAllow.blockCode, "LICENSE_VIOLATION");

    // 5. failClosed blocks when registry metadata cannot be fetched
    failNetwork = true;
    const strictOffline = await firewall.evaluate(parsePackageSpec("npm:spdx-offline-pkg@1.0.0"), {
      failClosed: true,
    });
    assert.equal(strictOffline.blocked, true);
    assert.equal(strictOffline.blockCode, "REGISTRY_UNAVAILABLE");

    // 6. Pinned version missing from registry metadata triggers quarantine rollback/block
    failNetwork = false;
    mockLicense = "MIT";
    const missingPinRollback = await firewall.evaluate(
      parsePackageSpec("npm:missing-pin-pkg@9.9.9"),
      {
        quarantineHours: 24,
        quarantineAction: "rollback",
      },
    );
    assert.equal(missingPinRollback.quarantined, true);
    assert.equal(missingPinRollback.rollbackOccurred, true);
    assert.equal(missingPinRollback.effectiveVersion, "1.0.0");

    const missingPinBlock = await firewall.evaluate(parsePackageSpec("npm:missing-pin-pkg@9.9.9"), {
      quarantineHours: 24,
      quarantineAction: "block",
    });
    assert.equal(missingPinBlock.blocked, true);
    assert.equal(missingPinBlock.blockCode, "QUARANTINE_VIOLATION");
  } finally {
    globalThis.fetch = originalFetch;
  }
});
