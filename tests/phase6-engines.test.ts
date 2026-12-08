import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { detectContexts } from "../src/detector/index.js";
import { mutateGradleBuild, mutatePomXml } from "../src/engines/mutators/jvm.js";
import {
  engineRegistry,
  ensureGradleRepository,
  ensurePomRepository,
  extractDirectDependencies,
  fetchRegistryMetadata,
  inferJvmRepositoryKind,
  inspectExpoCompatibility,
  mutateBioconductorDescription,
  mutateExpoAppConfig,
  mutateMcpManifest,
  mutateStackYaml,
  mutateVscodeExtensionsJson,
  parsePackageSpec,
} from "../src/index.js";
import {
  clearOutdatedRegistryCache,
  fetchLatestVersion,
  scanOutdatedDependencies,
} from "../src/outdated/checker.js";

test("Phase 6 Adapters - PURL & shorthand resolution for vscode, openvsx, mcp, bioc, stackage & expo", () => {
  const specs = [
    parsePackageSpec("vscode:ms-python.python@2024.18.0"),
    parsePackageSpec("openvsx:redhat.java@1.36.0"),
    parsePackageSpec("mcp:io.github.RitualDev-Lab/agentshield@0.2.3"),
    parsePackageSpec("bioc:DESeq2@1.44.0"),
    parsePackageSpec("stackage:lts-23.10"),
    parsePackageSpec("expo:expo-camera@16.0.0"),
  ];

  assert.deepEqual(
    specs.map((s) => s.ecosystem),
    ["vscode", "openvsx", "mcp", "bioconductor", "stackage", "expo"],
  );

  const vscode = engineRegistry.createEngine("vscode");
  assert.deepEqual(vscode.resolveAddArgs(specs[0]), {
    command: "code",
    args: ["--install-extension", "ms-python.python@2024.18.0"],
  });

  const openvsx = engineRegistry.createEngine("openvsx");
  assert.deepEqual(openvsx.resolveAddArgs(specs[1]), {
    command: "ovsx",
    args: ["get", "redhat.java@1.36.0"],
  });

  const mcp = engineRegistry.createEngine("mcp");
  assert.deepEqual(mcp.resolveAddArgs(specs[2]), {
    command: "mcpshelf",
    args: ["install", "io.github.RitualDev-Lab/agentshield"],
  });

  const bioc = engineRegistry.createEngine("bioconductor");
  assert.deepEqual(bioc.resolveAddArgs(specs[3]), {
    command: "Rscript",
    args: ["-e", "BiocManager::install('DESeq2', version = '1.44.0', update = FALSE, ask = FALSE)"],
  });

  const stackage = engineRegistry.createEngine("stackage");
  assert.deepEqual(stackage.resolveInstallArgs(), {
    command: "stack",
    args: ["build", "--only-dependencies"],
  });

  const expo = engineRegistry.createEngine("expo");
  assert.deepEqual(expo.resolveAddArgs(specs[5]), {
    command: "npx",
    args: ["expo", "install", "expo-camera@16.0.0"],
  });
});

test("Phase 6 Mutators - VS Code/OpenVSX, MCP configs, Bioconductor, Stackage & Expo plugins", () => {
  // 1. .vscode/extensions.json
  const extInit = JSON.stringify({ recommendations: ["esbenp.prettier-vscode"] }, null, 2);
  const extAdded = mutateVscodeExtensionsJson(
    extInit,
    "add",
    parsePackageSpec("vscode:ms-python/python"),
  );
  assert.match(extAdded, /"ms-python\.python"/);
  const extDeduped = mutateVscodeExtensionsJson(
    extAdded,
    "add",
    parsePackageSpec("openvsx:ms-python.python"),
  );
  assert.equal(extDeduped, extAdded);
  const extRemoved = mutateVscodeExtensionsJson(
    extAdded,
    "remove",
    parsePackageSpec("vscode:ms-python.python"),
  );
  assert.ok(!extRemoved.includes("ms-python.python"));

  // 2. .mcp.json & server.json
  const mcpJson = JSON.stringify({ mcpServers: {} }, null, 2);
  const mcpAdded = mutateMcpManifest(
    mcpJson,
    "add",
    parsePackageSpec("mcp:@ritualdev-lab/agentshield@0.2.3"),
    ".mcp.json",
  );
  assert.match(mcpAdded, /"@ritualdev-lab\/agentshield@0\.2\.3"/);
  const mcpRemoved = mutateMcpManifest(
    mcpAdded,
    "remove",
    parsePackageSpec("mcp:agentshield"),
    ".mcp.json",
  );
  assert.ok(!mcpRemoved.includes("agentshield"));

  const serverJson = JSON.stringify({ name: "demo", packages: [] }, null, 2);
  const serverAdded = mutateMcpManifest(
    serverJson,
    "add",
    parsePackageSpec("mcp:io.github.RitualDev-Lab/mcpshelf@1.3.1"),
    "server.json",
  );
  assert.match(serverAdded, /"identifier": "io\.github\.RitualDev-Lab\/mcpshelf"/);
  assert.match(serverAdded, /"version": "1\.3\.1"/);

  // 3. Bioconductor DESCRIPTION
  const rDesc = "Package: mybio\nVersion: 0.1.0\nImports:\n    ggplot2\n";
  const rBioc = mutateBioconductorDescription(rDesc, "add", parsePackageSpec("bioc:DESeq2@1.44.0"));
  assert.match(rBioc, /DESeq2 \(>= 1\.44\.0\)/);
  assert.match(rBioc, /^biocViews:\s*Software/m);

  // 4. Stackage stack.yaml (resolver snapshot + extra-deps)
  const stackYaml = "resolver: lts-22.43\npackages:\n  - .\nextra-deps:\n  - async-2.2.5\n";
  const stackSnap = mutateStackYaml(stackYaml, "add", parsePackageSpec("stackage:lts-23.10"));
  assert.match(stackSnap, /^resolver:\s*lts-23\.10$/m);
  const stackDep = mutateStackYaml(stackSnap, "add", parsePackageSpec("stackage:aeson@2.2.3.0"));
  assert.match(stackDep, /- aeson-2\.2\.3\.0/);
  const stackRemoved = mutateStackYaml(stackDep, "remove", parsePackageSpec("stackage:async"));
  assert.ok(!stackRemoved.includes("async-2.2.5"));

  // 5. Expo app.json
  const appJson = JSON.stringify(
    { expo: { name: "app", sdkVersion: "52.0.0", plugins: [] } },
    null,
    2,
  );
  const appAdded = mutateExpoAppConfig(appJson, "add", parsePackageSpec("expo:expo-camera"));
  assert.match(appAdded, /"expo-camera"/);
  const appRemoved = mutateExpoAppConfig(appAdded, "remove", parsePackageSpec("expo:expo-camera"));
  assert.ok(!appRemoved.includes("expo-camera"));
});

test("Phase 6 JVM Extensions - Google Maven & JitPack repository detection and injection", () => {
  assert.equal(
    inferJvmRepositoryKind({ groupId: "androidx.core", artifactId: "core-ktx" }),
    "google",
  );
  assert.equal(
    inferJvmRepositoryKind({ groupId: "com.github.PhilJay", artifactId: "MPAndroidChart" }),
    "jitpack",
  );
  assert.equal(inferJvmRepositoryKind({ groupId: "com.google.guava", artifactId: "guava" }), null);

  // Gradle Kotlin DSL + Groovy DSL auto-injection
  const gradleKts = "repositories {\n    mavenCentral()\n}\n\ndependencies {\n}\n";
  const withAndroidX = mutateGradleBuild(
    gradleKts,
    "add",
    parsePackageSpec("gradle:androidx.core:core-ktx@1.13.1"),
    true,
  );
  assert.match(withAndroidX, /google\(\)/);
  assert.match(withAndroidX, /implementation\("androidx\.core:core-ktx:1\.13\.1"\)/);

  const gradleGroovy = "repositories {\n    mavenCentral()\n}\n\ndependencies {\n}\n";
  const withJitPack = mutateGradleBuild(
    gradleGroovy,
    "add",
    parsePackageSpec("gradle:com.github.PhilJay:MPAndroidChart@v3.1.0"),
    false,
  );
  assert.match(withJitPack, /maven \{ url 'https:\/\/jitpack\.io' \}/);
  assert.match(withJitPack, /implementation 'com\.github\.PhilJay:MPAndroidChart:v3\.1\.0'/);

  // Explicit pom.xml repository helpers + auto-injection
  const pom = "<project>\n  <dependencies>\n  </dependencies>\n</project>\n";
  const pomAndroid = mutatePomXml(
    pom,
    "add",
    parsePackageSpec("maven:androidx.core:core-ktx@1.13.1"),
  );
  assert.match(pomAndroid, /https:\/\/dl\.google\.com\/dl\/android\/maven2/);
  const pomBoth = ensurePomRepository(pomAndroid, "jitpack");
  assert.match(pomBoth, /https:\/\/jitpack\.io/);
  assert.match(
    ensureGradleRepository("repositories {\n    mavenCentral()\n}\n", "jitpack", true),
    /maven\("https:\/\/jitpack\.io"\)/,
  );
});

test("Phase 6 Expo Compatibility & Dependency Extraction", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "poly-phase6-expo-"));
  try {
    fs.writeFileSync(
      path.join(dir, "package.json"),
      JSON.stringify({
        name: "my-expo-app",
        dependencies: {
          expo: "~52.0.10",
          "react-native": "0.74.5",
          "expo-camera": "~16.0.5",
        },
      }),
    );
    fs.writeFileSync(
      path.join(dir, "app.json"),
      JSON.stringify({
        expo: {
          name: "my-expo-app",
          sdkVersion: "52.0.0",
          plugins: ["expo-router"],
        },
      }),
    );

    const report = inspectExpoCompatibility(dir);
    assert.equal(report.sdkMajor, 52);
    assert.equal(report.expectedReactNative, "0.76");
    assert.equal(report.compatible, false);
    assert.ok(report.issues.some((i) => i.package === "react-native" && i.severity === "error"));
    assert.ok(report.issues.some((i) => i.package === "expo-camera" && i.severity === "warning"));

    const contexts = detectContexts(dir);
    assert.ok(contexts.some((c) => c.ecosystem === "expo" && c.manifestFile === "app.json"));
    const deps = extractDirectDependencies(path.join(dir, "app.json"), "expo");
    assert.deepEqual(deps, ["expo:expo-router@latest", "expo:expo@52.0.0"]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("Phase 6 Detection & Direct Dependency Extraction across new manifests", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "poly-phase6-detect-"));
  try {
    fs.mkdirSync(path.join(dir, ".vscode"), { recursive: true });
    fs.writeFileSync(
      path.join(dir, ".vscode", "extensions.json"),
      JSON.stringify({ recommendations: ["biomejs.biome@2.3.1", "dbaeumer.vscode-eslint"] }),
    );
    fs.writeFileSync(
      path.join(dir, ".mcp.json"),
      JSON.stringify({
        mcpServers: {
          agentshield: { command: "npx", args: ["-y", "@ritualdev-lab/agentshield@0.2.3"] },
        },
      }),
    );
    fs.writeFileSync(
      path.join(dir, "stack.yaml"),
      "resolver: lts-22.43\nextra-deps:\n  - aeson-2.2.1.0\n",
    );

    const contexts = detectContexts(dir);
    assert.ok(contexts.some((c) => c.ecosystem === "vscode"));
    assert.ok(contexts.some((c) => c.ecosystem === "mcp" && c.manifestFile === ".mcp.json"));
    assert.ok(contexts.some((c) => c.ecosystem === "stackage" && c.manifestFile === "stack.yaml"));

    assert.deepEqual(
      extractDirectDependencies(path.join(dir, ".vscode", "extensions.json"), "vscode"),
      ["vscode:biomejs.biome@2.3.1", "vscode:dbaeumer.vscode-eslint@latest"],
    );
    assert.deepEqual(extractDirectDependencies(path.join(dir, ".mcp.json"), "mcp"), [
      "mcp:@ritualdev-lab/agentshield@0.2.3",
    ]);
    assert.deepEqual(extractDirectDependencies(path.join(dir, "stack.yaml"), "stackage"), [
      "stackage:aeson@2.2.1.0",
      "stackage:lts-22.43@lts-22.43",
    ]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("Phase 6 Outdated & Registry Lookups (mocked offline fetch) across all new registries + Google Maven + JitPack", async () => {
  const originalFetch = globalThis.fetch;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "poly-phase6-outdated-"));
  clearOutdatedRegistryCache();

  globalThis.fetch = (async (input: string | URL | Request) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const parsed = new URL(url);

    if (parsed.hostname === "marketplace.visualstudio.com") {
      return new Response(
        JSON.stringify({
          results: [
            {
              extensions: [
                { versions: [{ version: "2.4.0", lastUpdated: "2026-12-01T00:00:00Z" }] },
              ],
            },
          ],
        }),
        { status: 200 },
      );
    }
    if (parsed.hostname === "open-vsx.org" && parsed.pathname.startsWith("/api/")) {
      return new Response(
        JSON.stringify({
          version: "1.38.0",
          license: "EPL-2.0",
          timestamp: "2026-12-01T00:00:00Z",
        }),
        { status: 200 },
      );
    }
    if (parsed.hostname === "registry.modelcontextprotocol.io") {
      return new Response(
        JSON.stringify({
          servers: [{ server: { name: "io.github.RitualDev-Lab/agentshield", version: "0.3.0" } }],
        }),
        { status: 200 },
      );
    }
    if (
      parsed.hostname === "bioconductor.org" &&
      parsed.pathname.startsWith("/packages/json/release/bioc/")
    ) {
      return new Response(JSON.stringify({ Version: "1.46.0", License: "LGPL (>= 3)" }), {
        status: 200,
      });
    }
    if (parsed.hostname === "www.stackage.org" && parsed.pathname === "/download/snapshots.json") {
      return new Response(JSON.stringify({ lts: "lts-23.10", nightly: "nightly-2026-12-07" }), {
        status: 200,
      });
    }
    if (
      parsed.hostname === "dl.google.com" &&
      parsed.pathname === "/dl/android/maven2/androidx/core/core-ktx/maven-metadata.xml"
    ) {
      return new Response(
        "<metadata><versioning><release>1.15.0</release></versioning></metadata>",
        {
          status: 200,
        },
      );
    }
    if (
      parsed.hostname === "jitpack.io" &&
      parsed.pathname === "/api/builds/com.github.PhilJay/MPAndroidChart/latestOk"
    ) {
      return new Response(JSON.stringify({ version: "v3.1.0" }), { status: 200 });
    }
    if (parsed.hostname === "registry.npmjs.org" && parsed.pathname.startsWith("/expo")) {
      return new Response(
        JSON.stringify({ version: "53.0.2", "dist-tags": { latest: "53.0.2" } }),
        {
          status: 200,
        },
      );
    }
    return new Response("Not Found", { status: 404 });
  }) as typeof fetch;

  try {
    assert.equal(await fetchLatestVersion("biomejs.biome", "vscode"), "2.4.0");
    assert.equal(await fetchLatestVersion("redhat.java", "openvsx"), "1.38.0");
    assert.equal(await fetchLatestVersion("io.github.RitualDev-Lab/agentshield", "mcp"), "0.3.0");
    assert.equal(await fetchLatestVersion("DESeq2", "bioconductor"), "1.46.0");
    assert.equal(await fetchLatestVersion("lts-22.43", "stackage"), "lts-23.10");
    assert.equal(await fetchLatestVersion("androidx.core:core-ktx", "gradle"), "1.15.0");
    assert.equal(await fetchLatestVersion("com.github.PhilJay:MPAndroidChart", "gradle"), "v3.1.0");
    assert.equal(await fetchLatestVersion("expo", "expo"), "53.0.2");

    const openVsxMeta = await fetchRegistryMetadata("openvsx", "redhat.java");
    assert.equal(openVsxMeta?.latestVersion, "1.38.0");
    assert.equal(openVsxMeta?.versions["1.38.0"]?.license, "EPL-2.0");

    fs.mkdirSync(path.join(dir, ".vscode"), { recursive: true });
    fs.writeFileSync(
      path.join(dir, ".vscode", "extensions.json"),
      JSON.stringify({ recommendations: ["biomejs.biome@2.3.1"] }),
    );
    fs.mkdirSync(path.join(dir, "haskell-app"), { recursive: true });
    fs.writeFileSync(path.join(dir, "haskell-app", "stack.yaml"), "resolver: lts-22.43\n");

    const report = await scanOutdatedDependencies(dir);
    assert.ok(
      report.packages.some(
        (p) => p.ecosystem === "vscode" && p.name === "biomejs.biome" && p.latest === "2.4.0",
      ),
    );
    assert.ok(
      report.packages.some(
        (p) => p.ecosystem === "stackage" && p.name === "lts-22.43" && p.latest === "lts-23.10",
      ),
    );
  } finally {
    globalThis.fetch = originalFetch;
    clearOutdatedRegistryCache();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
