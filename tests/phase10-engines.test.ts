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
  mutateApkManifest,
  mutateAptfile,
  mutateBrewfile,
  mutateChocolateyConfig,
  mutateDnfPackages,
  mutatePacmanManifest,
  mutatePortfile,
  mutateScoopfileJson,
  mutateWingetManifest,
  parsePackageSpec,
} from "../src/index.js";
import {
  clearOutdatedRegistryCache,
  fetchLatestVersion,
  scanOutdatedDependencies,
} from "../src/outdated/checker.js";

test("Phase 10 Adapters - PURL, OSV mapping & CLI resolution across macOS, Windows & Linux PMs", () => {
  const specs = [
    parsePackageSpec("brew:ripgrep@14.1.1"),
    parsePackageSpec("macports:git@2.47.0"),
    parsePackageSpec("scoop:jq@1.7.1"),
    parsePackageSpec("winget:Git.Git@2.47.1"),
    parsePackageSpec("choco:nodejs-lts@22.11.0"),
    parsePackageSpec("apt:curl@8.5.0"),
    parsePackageSpec("dnf:nginx@1.26.2"),
    parsePackageSpec("aur:paru-bin@2.0.4"),
    parsePackageSpec("apk:bash@5.2.37"),
  ];

  assert.deepEqual(
    specs.map((s) => s.ecosystem),
    ["homebrew", "macports", "scoop", "winget", "chocolatey", "apt", "dnf", "pacman", "apk"],
  );

  // OSV ecosystem mappings
  assert.equal(engineRegistry.getOsvEcosystem("apt"), "Debian");
  assert.equal(engineRegistry.getOsvEcosystem("apk"), "Alpine");
  assert.equal(engineRegistry.getOsvEcosystem("dnf"), "Red Hat");
  assert.equal(engineRegistry.getOsvEcosystem("pacman"), "Arch Linux");

  assert.deepEqual(engineRegistry.createEngine("homebrew").resolveAddArgs(specs[0]), {
    command: "brew",
    args: ["install", "ripgrep"],
  });
  assert.deepEqual(engineRegistry.createEngine("macports").resolveAddArgs(specs[1]), {
    command: "port",
    args: ["install", "git"],
  });
  assert.deepEqual(engineRegistry.createEngine("scoop").resolveAddArgs(specs[2]), {
    command: "scoop",
    args: ["install", "jq@1.7.1"],
  });
  assert.deepEqual(engineRegistry.createEngine("winget").resolveAddArgs(specs[3]), {
    command: "winget",
    args: [
      "install",
      "--id",
      "Git.Git",
      "--exact",
      "--accept-package-agreements",
      "--version",
      "2.47.1",
    ],
  });
  assert.deepEqual(engineRegistry.createEngine("chocolatey").resolveAddArgs(specs[4]), {
    command: "choco",
    args: ["install", "nodejs-lts", "-y", "--version", "22.11.0"],
  });
  assert.deepEqual(engineRegistry.createEngine("apt").resolveAddArgs(specs[5]), {
    command: "apt-get",
    args: ["install", "-y", "curl=8.5.0"],
  });
  assert.deepEqual(
    engineRegistry.createEngine("dnf", { preferredCli: "yum" }).resolveAddArgs(specs[6]),
    {
      command: "yum",
      args: ["install", "-y", "nginx-1.26.2"],
    },
  );
  assert.deepEqual(
    engineRegistry.createEngine("pacman", { preferredCli: "yay" }).resolveAddArgs(specs[7]),
    {
      command: "yay",
      args: ["-S", "--noconfirm", "paru-bin"],
    },
  );
  assert.deepEqual(engineRegistry.createEngine("apk").resolveAddArgs(specs[8]), {
    command: "apk",
    args: ["add", "--no-cache", "bash=5.2.37"],
  });
});

test("Phase 10 Mutators - Brewfile, Portfile, Scoop, Winget, Chocolatey, APT, DNF, Pacman & APK", () => {
  // Brewfile + Portfile
  const brewfile = mutateBrewfile(
    'tap "homebrew/core"\n',
    "add",
    parsePackageSpec("homebrew:ripgrep"),
  );
  assert.match(brewfile, /^brew "ripgrep"/m);
  const brewCask = mutateBrewfile(
    brewfile,
    "add",
    parsePackageSpec("brew:raycast", { isDev: true }),
  );
  assert.match(brewCask, /^cask "raycast"/m);
  assert.ok(
    !mutateBrewfile(brewCask, "remove", parsePackageSpec("brew:ripgrep")).includes("ripgrep"),
  );

  const portfile = mutatePortfile("name demo\n", "add", parsePackageSpec("macports:zlib"));
  assert.match(portfile, /depends_lib-append port:zlib/);
  assert.ok(
    !mutatePortfile(portfile, "remove", parsePackageSpec("macports:zlib")).includes("port:zlib"),
  );

  // Scoop + Winget + Chocolatey
  const scoop = mutateScoopfileJson(
    JSON.stringify({ apps: [] }, null, 2),
    "add",
    parsePackageSpec("scoop:jq@1.7.1"),
  );
  assert.match(scoop, /"Name": "jq"/);
  assert.match(scoop, /"Version": "1\.7\.1"/);

  const winget = mutateWingetManifest("", "add", parsePackageSpec("winget:Git.Git@2.47.1"));
  assert.match(winget, /PackageIdentifier: Git\.Git/);
  assert.match(winget, /Version: 2\.47\.1/);
  assert.ok(
    !mutateWingetManifest(winget, "remove", parsePackageSpec("winget:Git.Git")).includes("Git.Git"),
  );

  const choco = mutateChocolateyConfig("", "add", parsePackageSpec("choco:nodejs-lts@22.11.0"));
  assert.match(choco, /<package id="nodejs-lts" version="22\.11\.0" \/>/);
  assert.ok(
    !mutateChocolateyConfig(choco, "remove", parsePackageSpec("choco:nodejs-lts")).includes(
      "nodejs-lts",
    ),
  );

  // Linux PMs: APT, DNF, Pacman, APK
  const apt = mutateAptfile("git\n", "add", parsePackageSpec("apt:curl@8.5.0"));
  assert.match(apt, /^curl=8\.5\.0$/m);

  const dnfYaml = mutateDnfPackages(
    "packages:\n",
    "add",
    parsePackageSpec("dnf:nginx@1.26.2"),
    "rpms.in.yaml",
  );
  assert.match(dnfYaml, /- nginx-1\.26\.2/);

  const pkgbuild = mutatePacmanManifest(
    "pkgname=demo\ndepends=('git')\n",
    "add",
    parsePackageSpec("pacman:ripgrep@14.1.0"),
    "PKGBUILD",
  );
  assert.match(pkgbuild, /depends=\('git' 'ripgrep>=14\.1\.0'\)/);

  const apkbuild = mutateApkManifest(
    'pkgname=demo\ndepends="busybox"\n',
    "add",
    parsePackageSpec("apk:curl@8.9.1"),
    "APKBUILD",
  );
  assert.match(apkbuild, /depends="busybox curl=8\.9\.1"/);
});

test("Phase 10 Detection & Direct Dependency Extraction across all 9 OS PMs", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "poly-phase10-detect-"));
  try {
    fs.writeFileSync(path.join(dir, "Brewfile"), 'brew "ripgrep"\n');
    fs.writeFileSync(path.join(dir, "Portfile"), "depends_lib-append port:zlib\n");
    fs.writeFileSync(
      path.join(dir, "scoopfile.json"),
      JSON.stringify({ apps: [{ Name: "jq", Version: "1.7.1" }] }),
    );
    fs.writeFileSync(
      path.join(dir, "packages.winget"),
      "Sources:\n  - Packages:\n      - PackageIdentifier: Git.Git\n        Version: 2.47.1\n",
    );
    fs.writeFileSync(
      path.join(dir, "packages.config"),
      '<packages><package id="nodejs-lts" version="22.11.0" /></packages>\n',
    );
    fs.writeFileSync(path.join(dir, "Aptfile"), "curl=8.5.0\n");
    fs.writeFileSync(path.join(dir, "rpms.in.yaml"), "packages:\n  - nginx-1.26.2\n");
    fs.writeFileSync(path.join(dir, "PKGBUILD"), "pkgname=demo\ndepends=('ripgrep>=14.1.0')\n");
    fs.writeFileSync(path.join(dir, "APKBUILD"), 'pkgname=demo\ndepends="bash=5.2.37"\n');

    const detected = detectContexts(dir).map((c) => c.ecosystem);
    for (const eco of [
      "homebrew",
      "macports",
      "scoop",
      "winget",
      "chocolatey",
      "apt",
      "dnf",
      "pacman",
      "apk",
    ]) {
      assert.ok(detected.includes(eco), `Expected ${eco} in detected ecosystems`);
    }

    assert.deepEqual(extractDirectDependencies(path.join(dir, "Brewfile"), "homebrew"), [
      "homebrew:ripgrep@latest",
    ]);
    assert.deepEqual(extractDirectDependencies(path.join(dir, "Portfile"), "macports"), [
      "macports:zlib@latest",
    ]);
    assert.deepEqual(extractDirectDependencies(path.join(dir, "scoopfile.json"), "scoop"), [
      "scoop:jq@1.7.1",
    ]);
    assert.deepEqual(extractDirectDependencies(path.join(dir, "packages.winget"), "winget"), [
      "winget:Git.Git@2.47.1",
    ]);
    assert.deepEqual(extractDirectDependencies(path.join(dir, "packages.config"), "chocolatey"), [
      "chocolatey:nodejs-lts@22.11.0",
    ]);
    assert.deepEqual(extractDirectDependencies(path.join(dir, "Aptfile"), "apt"), [
      "apt:curl@8.5.0",
    ]);
    assert.deepEqual(extractDirectDependencies(path.join(dir, "rpms.in.yaml"), "dnf"), [
      "dnf:nginx@1.26.2",
    ]);
    assert.deepEqual(extractDirectDependencies(path.join(dir, "PKGBUILD"), "pacman"), [
      "pacman:ripgrep@14.1.0",
    ]);
    assert.deepEqual(extractDirectDependencies(path.join(dir, "APKBUILD"), "apk"), [
      "apk:bash@5.2.37",
    ]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("Phase 10 Registry Lookups & Outdated Checks (mocked offline fetch)", async () => {
  const originalFetch = globalThis.fetch;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "poly-phase10-outdated-"));
  clearOutdatedRegistryCache();

  globalThis.fetch = (async (input: string | URL | Request) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;

    if (url.includes("formulae.brew.sh/api/formula/ripgrep.json")) {
      return new Response(JSON.stringify({ versions: { stable: "14.1.1" }, license: "MIT" }), {
        status: 200,
      });
    }
    if (url.includes("ports.macports.org/api/v1/ports/zlib/")) {
      return new Response(JSON.stringify({ version: "1.3.1" }), { status: 200 });
    }
    if (url.includes("raw.githubusercontent.com/ScoopInstaller/Main/master/bucket/jq.json")) {
      return new Response(JSON.stringify({ version: "1.7.1" }), { status: 200 });
    }
    if (url.includes("repos/microsoft/winget-pkgs/contents/manifests/g/Git/Git")) {
      return new Response(
        JSON.stringify([
          { name: "2.46.0", type: "dir" },
          { name: "2.47.1", type: "dir" },
        ]),
        { status: 200 },
      );
    }
    if (url.includes("community.chocolatey.org/api/v2/FindPackagesById()")) {
      return new Response("<feed><entry><d:Version>22.12.0</d:Version></entry></feed>", {
        status: 200,
      });
    }
    if (url.includes("sources.debian.org/api/src/curl/")) {
      return new Response(JSON.stringify({ versions: [{ version: "8.11.0" }] }), { status: 200 });
    }
    if (url.includes("mdapi.fedoraproject.org/rawhide/pkg/nginx")) {
      return new Response(JSON.stringify({ version: "1.27.3" }), { status: 200 });
    }
    if (url.includes("aur.archlinux.org/rpc/v5/info")) {
      return new Response(
        JSON.stringify({ results: [{ Version: "2.0.4-1", License: ["GPL-3.0-or-later"] }] }),
        { status: 200 },
      );
    }
    if (url.includes("repology.org/api/v1/project/bash")) {
      return new Response(JSON.stringify([{ repo: "alpine_edge", version: "5.2.37" }]), {
        status: 200,
      });
    }
    return new Response("Not Found", { status: 404 });
  }) as typeof fetch;

  try {
    assert.equal(await fetchLatestVersion("ripgrep", "homebrew"), "14.1.1");
    assert.equal(await fetchLatestVersion("zlib", "macports"), "1.3.1");
    assert.equal(await fetchLatestVersion("jq", "scoop"), "1.7.1");
    assert.equal(await fetchLatestVersion("Git.Git", "winget"), "2.47.1");
    assert.equal(await fetchLatestVersion("nodejs-lts", "chocolatey"), "22.12.0");
    assert.equal(await fetchLatestVersion("curl", "apt"), "8.11.0");
    assert.equal(await fetchLatestVersion("nginx", "dnf"), "1.27.3");
    assert.equal(await fetchLatestVersion("paru-bin", "pacman"), "2.0.4-1");
    assert.equal(await fetchLatestVersion("bash", "apk"), "5.2.37");

    const brewMeta = await fetchRegistryMetadata("homebrew", "ripgrep");
    assert.equal(brewMeta?.latestVersion, "14.1.1");
    assert.equal(brewMeta?.versions["14.1.1"]?.license, "MIT");

    const aurMeta = await fetchRegistryMetadata("pacman", "paru-bin");
    assert.equal(aurMeta?.latestVersion, "2.0.4-1");

    fs.mkdirSync(path.join(dir, "debian-env"), { recursive: true });
    fs.writeFileSync(path.join(dir, "debian-env", "Aptfile"), "curl=8.5.0\n");
    fs.mkdirSync(path.join(dir, "win-env"), { recursive: true });
    fs.writeFileSync(
      path.join(dir, "win-env", "packages.config"),
      '<packages><package id="nodejs-lts" version="22.11.0" /></packages>\n',
    );

    const report = await scanOutdatedDependencies(dir);
    assert.ok(
      report.packages.some(
        (p) => p.ecosystem === "apt" && p.name === "curl" && p.latest === "8.11.0",
      ),
    );
    assert.ok(
      report.packages.some(
        (p) => p.ecosystem === "chocolatey" && p.name === "nodejs-lts" && p.latest === "22.12.0",
      ),
    );
  } finally {
    globalThis.fetch = originalFetch;
    clearOutdatedRegistryCache();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
