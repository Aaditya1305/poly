import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { detectContexts } from "../src/detector/index.js";
import {
  engineRegistry,
  extractDirectDependencies,
  fetchRegistryMetadata,
  mutateBazelModule,
  mutateFlakeNix,
  mutateGuixManifest,
  parseFlakeLock,
  parsePackageSpec,
} from "../src/index.js";
import {
  clearOutdatedRegistryCache,
  fetchLatestVersion,
  scanOutdatedDependencies,
} from "../src/outdated/checker.js";

test("Phase 9 Adapters - PURL & CLI resolution for BCR (Bazel), Nix Flakes & GNU Guix", () => {
  const bcrPkg = parsePackageSpec("bcr:rules_go@0.50.1");
  const nixPkg = parsePackageSpec("nix:NixOS/nixpkgs@nixos-24.11");
  const guixPkg = parsePackageSpec("guix:python@3.11.9");

  assert.equal(bcrPkg.ecosystem, "bcr");
  assert.equal(nixPkg.ecosystem, "nix");
  assert.equal(guixPkg.ecosystem, "guix");
  assert.equal(parsePackageSpec("bazel:abseil-cpp@20240722.0").ecosystem, "bcr");

  assert.deepEqual(engineRegistry.createEngine("bcr").resolveInstallArgs(), {
    command: "bazel",
    args: ["fetch", "//..."],
  });
  assert.deepEqual(engineRegistry.createEngine("nix").resolveAddArgs(nixPkg), {
    command: "nix",
    args: ["flake", "lock", "--update-input", "nixpkgs"],
  });
  assert.deepEqual(
    engineRegistry.createEngine("guix", { manifest: "channels.scm" }).resolveInstallArgs(),
    {
      command: "guix",
      args: ["pull", "-C", "channels.scm"],
    },
  );
  assert.deepEqual(
    engineRegistry.createEngine("guix", { manifest: "manifest.scm" }).resolveInstallArgs(),
    {
      command: "guix",
      args: ["shell", "-m", "manifest.scm", "--", "true"],
    },
  );
});

test("Phase 9 Mutators - MODULE.bazel Starlark, flake.nix/flake.lock & Guix manifest/channels.scm", () => {
  // 1. MODULE.bazel Starlark
  const moduleBazel =
    'module(name = "demo", version = "0.1.0")\nbazel_dep(name = "rules_cc", version = "0.0.10")\n';
  const modAdded = mutateBazelModule(moduleBazel, "add", parsePackageSpec("bcr:rules_go@0.50.1"));
  assert.match(modAdded, /bazel_dep\(name = "rules_go", version = "0\.50\.1"\)/);
  const modUpdated = mutateBazelModule(modAdded, "add", parsePackageSpec("bcr:rules_go@0.51.0"));
  assert.match(modUpdated, /bazel_dep\(name = "rules_go", version = "0\.51\.0"\)/);
  const modRemoved = mutateBazelModule(modUpdated, "remove", parsePackageSpec("bcr:rules_go"));
  assert.ok(!modRemoved.includes("rules_go"));

  // 2. flake.nix + flake.lock JSON graph parser
  const flakeNix = [
    "{",
    '  description = "Demo flake";',
    "  inputs = {",
    '    nixpkgs.url = "github:NixOS/nixpkgs/nixos-unstable";',
    "  };",
    "  outputs = { self, nixpkgs }: { };",
    "}",
    "",
  ].join("\n");
  const flakeAdded = mutateFlakeNix(flakeNix, "add", parsePackageSpec("nix:numtide/flake-utils"));
  assert.match(flakeAdded, /flake-utils\.url = "github:numtide\/flake-utils";/);
  const flakeRemoved = mutateFlakeNix(flakeAdded, "remove", parsePackageSpec("nix:flake-utils"));
  assert.ok(!flakeRemoved.includes("flake-utils"));

  const flakeLock = JSON.stringify({
    nodes: {
      nixpkgs: {
        locked: {
          type: "github",
          owner: "NixOS",
          repo: "nixpkgs",
          rev: "abc123def4567890",
          lastModified: 1733500000,
          narHash: "sha256-xyz",
        },
      },
      root: {
        inputs: { nixpkgs: "nixpkgs" },
      },
    },
  });
  const lockNodes = parseFlakeLock(flakeLock);
  assert.equal(lockNodes.length, 1);
  assert.equal(lockNodes[0]?.name, "nixpkgs");
  assert.equal(lockNodes[0]?.rev, "abc123def4567890");

  // 3. Guix manifest.scm & channels.scm
  const manifestScm = '(specifications->manifest\n  (list\n    "git"\n  ))\n';
  const guixAdded = mutateGuixManifest(
    manifestScm,
    "add",
    parsePackageSpec("guix:ripgrep@14.1.0"),
    "manifest.scm",
  );
  assert.match(guixAdded, /"ripgrep@14\.1\.0"/);
  const guixRemoved = mutateGuixManifest(
    guixAdded,
    "remove",
    parsePackageSpec("guix:ripgrep"),
    "manifest.scm",
  );
  assert.ok(!guixRemoved.includes("ripgrep"));

  const channelsScm =
    '(list\n  (channel\n    (name \'guix)\n    (url "https://git.savannah.gnu.org/git/guix.git")))\n';
  const chAdded = mutateGuixManifest(
    channelsScm,
    "add",
    parsePackageSpec("guix:nonguix@master"),
    "channels.scm",
  );
  assert.match(chAdded, /\(name 'nonguix\)/);
});

test("Phase 9 Detection & Direct Dependency Extraction across BCR, Nix & Guix", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "poly-phase9-detect-"));
  try {
    fs.writeFileSync(
      path.join(dir, "MODULE.bazel"),
      'bazel_dep(name = "rules_go", version = "0.50.1")\n',
    );
    fs.writeFileSync(
      path.join(dir, "flake.nix"),
      '{ inputs.nixpkgs.url = "github:NixOS/nixpkgs/nixos-unstable"; outputs = { ... }: {}; }\n',
    );
    fs.writeFileSync(
      path.join(dir, "flake.lock"),
      JSON.stringify({
        nodes: {
          nixpkgs: {
            locked: { type: "github", owner: "NixOS", repo: "nixpkgs", rev: "abcdef123456" },
          },
          root: { inputs: { nixpkgs: "nixpkgs" } },
        },
      }),
    );
    fs.writeFileSync(
      path.join(dir, "manifest.scm"),
      '(specifications->manifest (list "ripgrep@14.1.0"))\n',
    );

    const detected = detectContexts(dir).map((c) => c.ecosystem);
    assert.ok(detected.includes("bcr"));
    assert.ok(detected.includes("nix"));
    assert.ok(detected.includes("guix"));

    assert.deepEqual(extractDirectDependencies(path.join(dir, "MODULE.bazel"), "bcr"), [
      "bcr:rules_go@0.50.1",
    ]);
    assert.deepEqual(extractDirectDependencies(path.join(dir, "flake.nix"), "nix"), [
      "nix:NixOS/nixpkgs@abcdef123456",
    ]);
    assert.deepEqual(extractDirectDependencies(path.join(dir, "manifest.scm"), "guix"), [
      "guix:ripgrep@14.1.0",
    ]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("Phase 9 Registry Lookups & Outdated Checks (mocked offline fetch)", async () => {
  const originalFetch = globalThis.fetch;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "poly-phase9-outdated-"));
  clearOutdatedRegistryCache();

  globalThis.fetch = (async (input: string | URL | Request) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;

    if (url.includes("bcr.bazel.build/modules/rules_go/metadata.json")) {
      return new Response(
        JSON.stringify({
          versions: ["0.50.1", "0.51.0", "0.52.0-rc1"],
          yanked_versions: { "0.52.0-rc1": "Release candidate yanked" },
        }),
        { status: 200 },
      );
    }
    if (url.includes("api.github.com/repos/NixOS/nixpkgs/commits/HEAD")) {
      return new Response(JSON.stringify({ sha: "9999888877776666" }), { status: 200 });
    }
    if (url.includes("packages.guix.gnu.org/packages/ripgrep.json")) {
      return new Response(JSON.stringify({ version: "14.1.1" }), { status: 200 });
    }
    return new Response("Not Found", { status: 404 });
  }) as typeof fetch;

  try {
    assert.equal(await fetchLatestVersion("rules_go", "bcr"), "0.51.0");
    assert.equal(await fetchLatestVersion("NixOS/nixpkgs", "nix"), "999988887777");
    assert.equal(await fetchLatestVersion("ripgrep", "guix"), "14.1.1");

    const bcrMeta = await fetchRegistryMetadata("bcr", "rules_go");
    assert.equal(bcrMeta?.latestVersion, "0.51.0");
    assert.equal(bcrMeta?.versions["0.52.0-rc1"], undefined);

    fs.writeFileSync(
      path.join(dir, "MODULE.bazel"),
      'bazel_dep(name = "rules_go", version = "0.50.1")\n',
    );
    fs.mkdirSync(path.join(dir, "guix-env"), { recursive: true });
    fs.writeFileSync(
      path.join(dir, "guix-env", "manifest.scm"),
      '(specifications->manifest (list "ripgrep@14.1.0"))\n',
    );

    const report = await scanOutdatedDependencies(dir);
    assert.ok(
      report.packages.some(
        (p) => p.ecosystem === "bcr" && p.name === "rules_go" && p.latest === "0.51.0",
      ),
    );
    assert.ok(
      report.packages.some(
        (p) => p.ecosystem === "guix" && p.name === "ripgrep" && p.latest === "14.1.1",
      ),
    );
  } finally {
    globalThis.fetch = originalFetch;
    clearOutdatedRegistryCache();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
