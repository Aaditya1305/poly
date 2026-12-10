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
  mutateClojureDepsEdn,
  mutateDubManifest,
  mutateElmJson,
  mutateFpmToml,
  mutateHaxelibJson,
  mutateLeinProjectClj,
  mutateNimbleFile,
  mutateOpamFile,
  mutateShardYml,
  mutateSpagoYaml,
  mutateZigZon,
  parsePackageSpec,
  parseZigZonDependencies,
  parseZigZonFingerprint,
} from "../src/index.js";
import {
  clearOutdatedRegistryCache,
  fetchLatestVersion,
  scanOutdatedDependencies,
} from "../src/outdated/checker.js";

test("Gleam resolves native commands and reads registry dependencies from its manifest", () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "poly-gleam-"));
  try {
    const manifest = path.join(directory, "gleam.toml");
    fs.writeFileSync(
      manifest,
      [
        'name = "demo"',
        "[dependencies]",
        'gleam_stdlib = ">= 1.0.0 and < 2.0.0" # keep the Hex requirement',
        'local = { path = "../local" }',
        'remote = { git = "https://example.test/demo", ref = "012abc" }',
        "[dev_dependencies]",
        '"gleeunit" = ">= 1.2.0"',
        "[dev-dependencies]",
        "fixture_extra = '> 2.0.0'",
        "[documentation]",
        'site = "ignored"',
      ].join("\n"),
    );
    fs.writeFileSync(path.join(directory, "manifest.toml"), "# resolved packages");

    const spec = parsePackageSpec("gleam:gleam_stdlib@1.0.0");
    assert.equal(spec.ecosystem, "gleam");
    const engine = engineRegistry.createEngine("gleam");
    assert.deepEqual(engine.resolveAddArgs(spec), {
      command: "gleam",
      args: ["add", "gleam_stdlib@1.0.0"],
    });
    assert.deepEqual(engine.resolveInstallArgs(), {
      command: "gleam",
      args: ["deps", "download"],
    });
    assert.deepEqual(engine.resolveUpdateArgs(spec), {
      command: "gleam",
      args: ["deps", "update", "gleam_stdlib"],
    });
    const contexts = detectContexts(directory);
    assert.ok(
      contexts.some(
        (context) =>
          context.ecosystem === "gleam" &&
          context.manifestFile === "gleam.toml" &&
          context.lockfile === "manifest.toml",
      ),
    );
    assert.deepEqual(extractDirectDependencies(manifest, "gleam"), [
      "gleam:fixture_extra@> 2.0.0",
      "gleam:gleam_stdlib@>= 1.0.0 and < 2.0.0",
      "gleam:gleeunit@>= 1.2.0",
    ]);
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test("Phase 7 Adapters - PURL & CLI resolution across Nim, OCaml, D, Crystal, Haxe, Fortran, Zig, Clojure, Elm & PureScript", () => {
  const specs = [
    parsePackageSpec("nim:jester@0.6.0"),
    parsePackageSpec("ocaml:cmdliner@1.3.0"),
    parsePackageSpec("d:vibe-d@0.9.8"),
    parsePackageSpec("crystal:kemalcr/kemal@1.5.0"),
    parsePackageSpec("haxe:tink_core@2.0.2"),
    parsePackageSpec("fortran:stdlib@0.5.0"),
    parsePackageSpec("zig:mitchellh/libxev@0.1.0"),
    parsePackageSpec("clojars:metosin/reitit@0.7.2"),
    parsePackageSpec("elm:elm/json@1.1.3"),
    parsePackageSpec("spago:aff@7.1.0"),
  ];

  assert.deepEqual(
    specs.map((s) => s.ecosystem),
    ["nimble", "opam", "dub", "shards", "haxelib", "fpm", "zig", "clojars", "elm", "pursuit"],
  );

  assert.deepEqual(engineRegistry.createEngine("nimble").resolveAddArgs(specs[0]), {
    command: "nimble",
    args: ["install", "-y", "jester@0.6.0"],
  });
  assert.deepEqual(engineRegistry.createEngine("opam").resolveAddArgs(specs[1]), {
    command: "opam",
    args: ["install", "-y", "cmdliner.1.3.0"],
  });
  assert.deepEqual(engineRegistry.createEngine("dub").resolveAddArgs(specs[2]), {
    command: "dub",
    args: ["add", "vibe-d@0.9.8"],
  });
  assert.deepEqual(engineRegistry.createEngine("shards").resolveUpdateArgs(specs[3]), {
    command: "shards",
    args: ["update", "kemal"],
  });
  assert.deepEqual(engineRegistry.createEngine("haxelib").resolveAddArgs(specs[4]), {
    command: "haxelib",
    args: ["install", "tink_core", "2.0.2", "--always"],
  });
  assert.deepEqual(engineRegistry.createEngine("fpm").resolveInstallArgs(), {
    command: "fpm",
    args: ["build"],
  });
  assert.deepEqual(engineRegistry.createEngine("zig").resolveAddArgs(specs[6]), {
    command: "zig",
    args: [
      "fetch",
      "--save=libxev",
      "https://github.com/mitchellh/libxev/archive/refs/tags/0.1.0.tar.gz",
    ],
  });
  assert.deepEqual(engineRegistry.createEngine("clojars").resolveAddArgs(specs[7]), {
    command: "clojure",
    args: ["-P", "-Sdeps", '{:deps {metosin/reitit {:mvn/version "0.7.2"}}}'],
  });
  assert.deepEqual(engineRegistry.createEngine("elm").resolveAddArgs(specs[8]), {
    command: "elm",
    args: ["install", "elm/json"],
  });
  assert.deepEqual(engineRegistry.createEngine("pursuit").resolveAddArgs(specs[9]), {
    command: "spago",
    args: ["install", "aff"],
  });
});

test("Phase 7 Structured Mutators - Zig ZON AST + fingerprint, Clojure deps.edn/project.clj, Elm & Spago", () => {
  // 1. Zig build.zig.zon AST & fingerprint tracking
  const zon = [
    "// Zig manifest comment",
    ".{",
    "    .name = .demo,",
    '    .version = "0.1.0",',
    "    .fingerprint = 0xdeadbeef12345678,",
    '    .minimum_zig_version = "0.14.0",',
    "    .dependencies = .{",
    "        .zap = .{",
    '            .url = "https://github.com/zigzap/zap/archive/refs/tags/v0.9.0.tar.gz",',
    '            .hash = "1220abcd",',
    "        },",
    "    },",
    "};",
    "",
  ].join("\n");

  const meta = parseZigZonFingerprint(zon);
  assert.equal(meta.name, "demo");
  assert.equal(meta.fingerprint, "0xdeadbeef12345678");
  assert.equal(meta.minimumZigVersion, "0.14.0");

  const zonAdded = mutateZigZon(zon, "add", parsePackageSpec("zig:mitchellh/libxev@0.2.0"));
  assert.match(zonAdded, /\.fingerprint = 0xdeadbeef12345678/);
  assert.match(zonAdded, /\/\/ Zig manifest comment/);
  assert.match(zonAdded, /\.libxev = \.\{/);

  const zonUpdated = mutateZigZon(zonAdded, "add", parsePackageSpec("zig:zap@v0.9.5"));
  assert.match(zonUpdated, /v0\.9\.5\.tar\.gz/);

  const parsedZonDeps = parseZigZonDependencies(zonUpdated);
  assert.equal(parsedZonDeps.length, 2);
  assert.equal(parsedZonDeps[0]?.name, "zap");
  assert.equal(parsedZonDeps[1]?.name, "libxev");

  const zonRemoved = mutateZigZon(zonUpdated, "remove", parsePackageSpec("zig:zap"));
  assert.ok(!zonRemoved.includes(".zap ="));
  assert.ok(zonRemoved.includes(".libxev ="));

  // 2. Clojars deps.edn + Leiningen project.clj
  const depsEdn =
    '{\n :paths ["src"]\n :deps {org.clojure/clojure {:mvn/version "1.11.3"}\n       }\n}\n';
  const ednAdded = mutateClojureDepsEdn(
    depsEdn,
    "add",
    parsePackageSpec("clojars:metosin/reitit@0.7.2"),
  );
  assert.match(ednAdded, /metosin\/reitit \{:mvn\/version "0.7\.2"\}/);
  const ednUpdated = mutateClojureDepsEdn(
    ednAdded,
    "add",
    parsePackageSpec("clojars:metosin/reitit@0.7.10"),
  );
  assert.match(ednUpdated, /metosin\/reitit \{:mvn\/version "0\.7\.10"\}/);
  const ednRemoved = mutateClojureDepsEdn(
    ednUpdated,
    "remove",
    parsePackageSpec("clojars:metosin/reitit"),
  );
  assert.ok(!ednRemoved.includes("metosin/reitit"));

  const projectClj =
    '(defproject demo "0.1.0"\n  :dependencies [[org.clojure/clojure "1.11.3"]\n  ])\n';
  const leinAdded = mutateLeinProjectClj(
    projectClj,
    "add",
    parsePackageSpec("clojars:ring/ring-core@1.12.2"),
  );
  assert.match(leinAdded, /\[ring\/ring-core "1\.12\.2"\]/);
  const leinRemoved = mutateLeinProjectClj(
    leinAdded,
    "remove",
    parsePackageSpec("clojars:ring/ring-core"),
  );
  assert.ok(!leinRemoved.includes("ring/ring-core"));

  // 3. Elm exact version map
  const elmJson = JSON.stringify(
    {
      type: "application",
      "elm-version": "0.19.1",
      dependencies: {
        direct: { "elm/core": "1.0.5" },
        indirect: { "elm/json": "1.1.3" },
      },
      "test-dependencies": { direct: {}, indirect: {} },
    },
    null,
    4,
  );
  const elmAdded = mutateElmJson(elmJson, "add", parsePackageSpec("elm:elm/http@2.0.0"));
  assert.match(elmAdded, /"elm\/http": "2\.0\.0"/);
  const elmPromoted = mutateElmJson(elmAdded, "add", parsePackageSpec("elm:elm/json@1.1.3"));
  const elmParsed = JSON.parse(elmPromoted) as {
    dependencies: { direct: Record<string, string>; indirect: Record<string, string> };
  };
  assert.equal(elmParsed.dependencies.direct["elm/json"], "1.1.3");
  assert.equal(elmParsed.dependencies.indirect["elm/json"], undefined);

  // 4. PureScript spago.yaml
  const spagoYaml = "package:\n  name: app\n  dependencies:\n    - prelude\n";
  const spagoAdded = mutateSpagoYaml(spagoYaml, "add", parsePackageSpec("pursuit:aff@7.1.0"));
  assert.match(spagoAdded, /- aff: ">=7\.1\.0"/);
  const spagoRemoved = mutateSpagoYaml(spagoAdded, "remove", parsePackageSpec("pursuit:aff"));
  assert.ok(!spagoRemoved.includes("aff"));
});

test("Phase 7 Standard Manifest Mutators & Glob Resolution (nimble, opam, dub, shards, haxelib, fpm)", () => {
  const nimble = 'version = "0.1.0"\nrequires "nim >= 2.0.0"\n';
  const nimbleAdded = mutateNimbleFile(nimble, "add", parsePackageSpec("nimble:jester@0.6.0"));
  assert.match(nimbleAdded, /requires "jester >= 0\.6\.0"/);
  assert.ok(
    !mutateNimbleFile(nimbleAdded, "remove", parsePackageSpec("nimble:jester")).includes("jester"),
  );

  const opam = 'opam-version: "2.0"\ndepends: [\n  "ocaml" {>= "5.1.0"}\n]\n';
  const opamAdded = mutateOpamFile(opam, "add", parsePackageSpec("opam:cmdliner@1.3.0"));
  assert.match(opamAdded, /"cmdliner" \{>= "1\.3\.0"\}/);
  assert.ok(
    !mutateOpamFile(opamAdded, "remove", parsePackageSpec("opam:cmdliner")).includes("cmdliner"),
  );

  const dubJson = JSON.stringify({ name: "app", dependencies: {} }, null, 2);
  const dubJsonAdded = mutateDubManifest(
    dubJson,
    "add",
    parsePackageSpec("dub:vibe-d@0.9.8"),
    "dub.json",
  );
  assert.match(dubJsonAdded, /"vibe-d": "~>0\.9\.8"/);

  const dubSdl = 'name "app"\n';
  const dubSdlAdded = mutateDubManifest(
    dubSdl,
    "add",
    parsePackageSpec("dub:vibe-d@0.9.8"),
    "dub.sdl",
  );
  assert.match(dubSdlAdded, /dependency "vibe-d" version="~>0\.9\.8"/);

  const shardYml = "name: app\nversion: 0.1.0\ndependencies:\n";
  const shardAdded = mutateShardYml(
    shardYml,
    "add",
    parsePackageSpec("shards:kemalcr/kemal@1.5.0"),
  );
  assert.match(shardAdded, /github: kemalcr\/kemal/);
  assert.match(shardAdded, /version: ~> 1\.5\.0/);

  const haxelibJson = JSON.stringify({ name: "app", dependencies: {} }, null, 2);
  const haxelibAdded = mutateHaxelibJson(
    haxelibJson,
    "add",
    parsePackageSpec("haxelib:tink_core@2.0.2"),
  );
  assert.match(haxelibAdded, /"tink_core": "2\.0\.2"/);

  const fpmToml = 'name = "app"\n[dependencies]\n';
  const fpmAdded = mutateFpmToml(fpmToml, "add", parsePackageSpec("fpm:stdlib@0.5.0"));
  assert.match(fpmAdded, /stdlib = "0\.5\.0"/);
});

test("Phase 7 Detection & Direct Dependency Extraction across all 10 ecosystems", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "poly-phase7-detect-"));
  try {
    fs.writeFileSync(path.join(dir, "app.nimble"), 'requires "jester >= 0.6.0"\n');
    fs.writeFileSync(path.join(dir, "app.opam"), 'depends: [\n  "cmdliner" {>= "1.3.0"}\n]\n');
    fs.writeFileSync(
      path.join(dir, "dub.json"),
      JSON.stringify({ dependencies: { "vibe-d": "~>0.9.8" } }),
    );
    fs.writeFileSync(
      path.join(dir, "shard.yml"),
      "name: app\ndependencies:\n  kemal:\n    github: kemalcr/kemal\n    version: ~> 1.5.0\n",
    );
    fs.writeFileSync(
      path.join(dir, "haxelib.json"),
      JSON.stringify({ dependencies: { tink_core: "2.0.2" } }),
    );
    fs.writeFileSync(path.join(dir, "fpm.toml"), '[dependencies]\nstdlib = "0.5.0"\n');
    fs.writeFileSync(
      path.join(dir, "build.zig.zon"),
      '.{\n  .fingerprint = 0x1234,\n  .dependencies = .{\n    .zap = .{ .url = "https://github.com/zigzap/zap/archive/refs/tags/v0.9.0.tar.gz", .hash = "1220" },\n  },\n};\n',
    );
    fs.writeFileSync(path.join(dir, "deps.edn"), '{:deps {metosin/reitit {:mvn/version "0.7.2"}}}');
    fs.writeFileSync(
      path.join(dir, "elm.json"),
      JSON.stringify({ dependencies: { direct: { "elm/json": "1.1.3" } } }),
    );
    fs.writeFileSync(
      path.join(dir, "spago.yaml"),
      'package:\n  dependencies:\n    - aff: ">=7.1.0"\n',
    );

    const detected = detectContexts(dir).map((c) => c.ecosystem);
    for (const eco of [
      "nimble",
      "opam",
      "dub",
      "shards",
      "haxelib",
      "fpm",
      "zig",
      "clojars",
      "elm",
      "pursuit",
    ]) {
      assert.ok(detected.includes(eco), `Expected ${eco} in detected ecosystems`);
    }

    assert.deepEqual(extractDirectDependencies(path.join(dir, "app.nimble"), "nimble"), [
      "nimble:jester@0.6.0",
    ]);
    assert.deepEqual(extractDirectDependencies(path.join(dir, "app.opam"), "opam"), [
      "opam:cmdliner@1.3.0",
    ]);
    assert.deepEqual(extractDirectDependencies(path.join(dir, "dub.json"), "dub"), [
      "dub:vibe-d@0.9.8",
    ]);
    assert.deepEqual(extractDirectDependencies(path.join(dir, "shard.yml"), "shards"), [
      "shards:kemal@1.5.0",
    ]);
    assert.deepEqual(extractDirectDependencies(path.join(dir, "haxelib.json"), "haxelib"), [
      "haxelib:tink_core@2.0.2",
    ]);
    assert.deepEqual(extractDirectDependencies(path.join(dir, "fpm.toml"), "fpm"), [
      "fpm:stdlib@0.5.0",
    ]);
    assert.deepEqual(extractDirectDependencies(path.join(dir, "build.zig.zon"), "zig"), [
      "zig:zap@0.9.0",
    ]);
    assert.deepEqual(extractDirectDependencies(path.join(dir, "deps.edn"), "clojars"), [
      "clojars:metosin/reitit@0.7.2",
    ]);
    assert.deepEqual(extractDirectDependencies(path.join(dir, "elm.json"), "elm"), [
      "elm:elm/json@1.1.3",
    ]);
    assert.deepEqual(extractDirectDependencies(path.join(dir, "spago.yaml"), "pursuit"), [
      "pursuit:aff@7.1.0",
    ]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("Phase 7 Registry Lookups & Outdated Checks (mocked offline fetch) across all 10 ecosystems", async () => {
  const originalFetch = globalThis.fetch;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "poly-phase7-outdated-"));
  clearOutdatedRegistryCache();

  globalThis.fetch = (async (input: string | URL | Request) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;

    if (url.includes("nimble.directory")) {
      return new Response(JSON.stringify({ version: "0.7.0" }), { status: 200 });
    }
    if (url.includes("opam.ocaml.org/packages/cmdliner/")) {
      return new Response(
        '<a href="cmdliner.1.3.0/">cmdliner.1.3.0</a><a href="cmdliner.1.4.0/">cmdliner.1.4.0</a>',
        { status: 200 },
      );
    }
    if (url.includes("code.dlang.org/api/packages/vibe-d/latest")) {
      return new Response('"0.10.0"', { status: 200 });
    }
    if (url.includes("shardbox.org/api/shards/kemal")) {
      return new Response(JSON.stringify({ latest_release: { version: "1.6.0" } }), {
        status: 200,
      });
    }
    if (url.includes("lib.haxe.org/p/tink_core/")) {
      return new Response('<span class="version">2.1.1</span>', { status: 200 });
    }
    if (url.includes("fpm.fortran-lang.org/packages/stdlib.json")) {
      return new Response(JSON.stringify({ version: "0.7.0" }), { status: 200 });
    }
    if (url.includes("zigistry.dev/api/packages/zap")) {
      return new Response(JSON.stringify({ latest_version: "0.9.5" }), { status: 200 });
    }
    if (url.includes("clojars.org/api/artifacts/metosin/reitit")) {
      return new Response(
        JSON.stringify({ latest_release: "0.8.0", licenses: [{ name: "EPL-2.0" }] }),
        { status: 200 },
      );
    }
    if (url.includes("package.elm-lang.org/packages/elm/json/releases.json")) {
      return new Response(JSON.stringify({ "1.0.0": 1530000000, "1.2.0": 1700000000 }), {
        status: 200,
      });
    }
    if (url.includes("pursuit.purescript.org/packages/purescript-aff/available-versions")) {
      return new Response(
        JSON.stringify([
          ["7.0.0", ""],
          ["7.2.0", ""],
        ]),
        { status: 200 },
      );
    }
    return new Response("Not Found", { status: 404 });
  }) as typeof fetch;

  try {
    assert.equal(await fetchLatestVersion("jester", "nimble"), "0.7.0");
    assert.equal(await fetchLatestVersion("cmdliner", "opam"), "1.4.0");
    assert.equal(await fetchLatestVersion("vibe-d", "dub"), "0.10.0");
    assert.equal(await fetchLatestVersion("kemal", "shards"), "1.6.0");
    assert.equal(await fetchLatestVersion("tink_core", "haxelib"), "2.1.1");
    assert.equal(await fetchLatestVersion("stdlib", "fpm"), "0.7.0");
    assert.equal(await fetchLatestVersion("zap", "zig"), "0.9.5");
    assert.equal(await fetchLatestVersion("metosin/reitit", "clojars"), "0.8.0");
    assert.equal(await fetchLatestVersion("elm/json", "elm"), "1.2.0");
    assert.equal(await fetchLatestVersion("aff", "pursuit"), "7.2.0");

    const clojarsMeta = await fetchRegistryMetadata("clojars", "metosin/reitit");
    assert.equal(clojarsMeta?.latestVersion, "0.8.0");
    assert.equal(clojarsMeta?.versions["0.8.0"]?.license, "EPL-2.0");

    fs.mkdirSync(path.join(dir, "zig-svc"), { recursive: true });
    fs.writeFileSync(
      path.join(dir, "zig-svc", "build.zig.zon"),
      '.{\n  .fingerprint = 0x1,\n  .dependencies = .{\n    .zap = .{ .url = "https://github.com/zigzap/zap/archive/refs/tags/v0.9.0.tar.gz", .hash = "1" },\n  },\n};\n',
    );
    fs.mkdirSync(path.join(dir, "elm-app"), { recursive: true });
    fs.writeFileSync(
      path.join(dir, "elm-app", "elm.json"),
      JSON.stringify({ dependencies: { direct: { "elm/json": "1.1.3" } } }),
    );

    const report = await scanOutdatedDependencies(dir);
    assert.ok(
      report.packages.some(
        (p) => p.ecosystem === "zig" && p.name === "zap" && p.latest === "0.9.5",
      ),
    );
    assert.ok(
      report.packages.some(
        (p) => p.ecosystem === "elm" && p.name === "elm/json" && p.latest === "1.2.0",
      ),
    );
  } finally {
    globalThis.fetch = originalFetch;
    clearOutdatedRegistryCache();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
