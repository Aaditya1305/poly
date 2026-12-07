import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { detectContexts } from "../src/detector/index.js";
import {
  engineRegistry,
  extractDirectDependencies,
  fetchOciManifestDigest,
  fetchRegistryMetadata,
  mutateAnsibleRequirementsYaml,
  mutateChartYaml,
  mutateComposeYaml,
  mutateDockerfile,
  mutateGodotManifest,
  mutateTerraformHcl,
  mutateUnityManifestJson,
  parseOciImageRef,
  parsePackageSpec,
  parseTerraformLockHcl,
} from "../src/index.js";
import {
  clearOutdatedRegistryCache,
  fetchLatestVersion,
  scanOutdatedDependencies,
} from "../src/outdated/checker.js";

test("Phase 8 Adapters - PURL & CLI resolution across Docker/OCI, Terraform/OpenTofu, Helm, Ansible, OpenUPM & Godot", () => {
  const specs = [
    parsePackageSpec("oci:ghcr.io/ritualdev-lab/agent@1.2.0"),
    parsePackageSpec("tf:hashicorp/aws@5.75.0"),
    parsePackageSpec("helm:bitnami/redis@20.2.1"),
    parsePackageSpec("ansible:community.general@9.5.0"),
    parsePackageSpec("openupm:com.cysharp.unitask@2.5.10"),
    parsePackageSpec("godot:gut@9.3.0"),
  ];

  assert.deepEqual(
    specs.map((s) => s.ecosystem),
    ["docker", "terraform", "helm", "ansible", "openupm", "godot"],
  );

  assert.deepEqual(engineRegistry.createEngine("docker").resolveAddArgs(specs[0]), {
    command: "docker",
    args: ["pull", "ghcr.io/ritualdev-lab/agent:1.2.0"],
  });
  assert.deepEqual(
    engineRegistry.createEngine("opentofu", { preferredCli: "tofu" }).resolveInstallArgs(),
    {
      command: "tofu",
      args: ["init"],
    },
  );
  assert.deepEqual(engineRegistry.createEngine("helm").resolveInstallArgs(), {
    command: "helm",
    args: ["dependency", "build"],
  });
  assert.deepEqual(engineRegistry.createEngine("ansible").resolveAddArgs(specs[3]), {
    command: "ansible-galaxy",
    args: ["collection", "install", "community.general:9.5.0"],
  });
  assert.deepEqual(engineRegistry.createEngine("openupm").resolveAddArgs(specs[4]), {
    command: "openupm",
    args: ["add", "com.cysharp.unitask@2.5.10"],
  });
  assert.deepEqual(engineRegistry.createEngine("godot").resolveInstallArgs(), {
    command: "godot",
    args: ["--headless", "--import"],
  });
});

test("Phase 8 Mutators - Dockerfile, Compose, Terraform HCL, Helm Chart, Ansible, OpenUPM & Godot", () => {
  // 1. OCI parser + Dockerfile + compose.yaml
  const ref = parseOciImageRef("nginx:1.27.3@sha256:abcdef1234567890");
  assert.equal(ref.registry, "registry-1.docker.io");
  assert.equal(ref.repository, "library/nginx");
  assert.equal(ref.tag, "1.27.3");
  assert.equal(ref.digest, "sha256:abcdef1234567890");

  const dockerfile = "FROM node:20-alpine AS builder\nRUN npm ci\n";
  const dfUpdated = mutateDockerfile(dockerfile, "add", parsePackageSpec("docker:node@22-alpine"));
  assert.match(dfUpdated, /^FROM node:22-alpine AS builder/m);

  const compose = "services:\n  web:\n    image: nginx:1.25.0\n";
  const compUpdated = mutateComposeYaml(compose, "add", parsePackageSpec("docker:nginx@1.27.3"));
  assert.match(compUpdated, /image: nginx:1\.27\.3/);
  const compAdded = mutateComposeYaml(compUpdated, "add", parsePackageSpec("oci:redis@7.4.0"));
  assert.match(compAdded, /image: redis:7\.4\.0/);

  // 2. Terraform HCL + .terraform.lock.hcl parser
  const mainTf = "terraform {\n  required_providers {\n  }\n}\n";
  const tfProvider = mutateTerraformHcl(
    mainTf,
    "add",
    parsePackageSpec("terraform:hashicorp/aws@5.75.0"),
  );
  assert.match(tfProvider, /source\s*=\s*"hashicorp\/aws"/);
  assert.match(tfProvider, /version\s*=\s*"~> 5\.75\.0"/);

  const tfModule = mutateTerraformHcl(
    tfProvider,
    "add",
    parsePackageSpec("terraform:terraform-aws-modules/vpc/aws@5.16.0"),
  );
  assert.match(tfModule, /module "vpc" \{/);
  assert.match(tfModule, /source\s*=\s*"terraform-aws-modules\/vpc\/aws"/);

  const lockHcl =
    'provider "registry.terraform.io/hashicorp/aws" {\n  version     = "5.75.0"\n  constraints = "~> 5.75.0"\n}\n';
  assert.deepEqual(parseTerraformLockHcl(lockHcl), [
    { source: "registry.terraform.io/hashicorp/aws", version: "5.75.0", constraints: "~> 5.75.0" },
  ]);

  // 3. Helm Chart.yaml
  const chartYaml = "apiVersion: v2\nname: web\nversion: 0.1.0\n";
  const chartAdded = mutateChartYaml(
    chartYaml,
    "add",
    parsePackageSpec("helm:@bitnami/redis@20.2.1"),
  );
  assert.match(chartAdded, /- name: redis/);
  assert.match(chartAdded, /repository: "https:\/\/charts\.bitnami\.com\/bitnami"/);

  // 4. Ansible requirements.yml
  const reqYml = "collections:\n";
  const reqAdded = mutateAnsibleRequirementsYaml(
    reqYml,
    "add",
    parsePackageSpec("ansible:community.general@9.5.0"),
  );
  assert.match(reqAdded, /- name: community\.general/);
  assert.match(reqAdded, /version: ">=9\.5\.0"/);

  // 5. Unity Packages/manifest.json + OpenUPM scopedRegistries
  const unityManifest = JSON.stringify(
    { dependencies: { "com.unity.textmeshpro": "3.0.9" } },
    null,
    2,
  );
  const unityAdded = mutateUnityManifestJson(
    unityManifest,
    "add",
    parsePackageSpec("openupm:com.cysharp.unitask@2.5.10"),
  );
  const parsedUnity = JSON.parse(unityAdded) as {
    dependencies: Record<string, string>;
    scopedRegistries: Array<{ url: string; scopes: string[] }>;
  };
  assert.equal(parsedUnity.dependencies["com.cysharp.unitask"], "2.5.10");
  assert.ok(
    parsedUnity.scopedRegistries.some(
      (r) => r.url === "https://package.openupm.com" && r.scopes.includes("com.cysharp"),
    ),
  );

  // 6. Godot project.godot + plugin.cfg
  const projectGodot = 'config_version=5\n[application]\nconfig/name="Demo"\n';
  const godotAdded = mutateGodotManifest(
    projectGodot,
    "add",
    parsePackageSpec("godot:gut@9.3.0"),
    "project.godot",
  );
  assert.match(godotAdded, /enabled=PackedStringArray\("res:\/\/addons\/gut\/plugin\.cfg"\)/);
  const godotRemoved = mutateGodotManifest(
    godotAdded,
    "remove",
    parsePackageSpec("godot:gut"),
    "project.godot",
  );
  assert.ok(!godotRemoved.includes("addons/gut/plugin.cfg"));
});

test("Phase 8 Detection & Direct Dependency Extraction across Containers, IaC & Game Dev", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "poly-phase8-detect-"));
  try {
    fs.writeFileSync(path.join(dir, "Dockerfile"), "FROM nginx:1.25.0\n");
    fs.writeFileSync(
      path.join(dir, "main.tf"),
      'terraform {\n  required_providers {\n    aws = {\n      source = "hashicorp/aws"\n      version = "~> 5.70.0"\n    }\n  }\n}\n',
    );
    fs.writeFileSync(
      path.join(dir, "Chart.yaml"),
      'apiVersion: v2\nname: demo\nversion: 0.1.0\ndependencies:\n  - name: redis\n    version: "19.0.0"\n',
    );
    fs.writeFileSync(
      path.join(dir, "requirements.yml"),
      'collections:\n  - name: community.general\n    version: ">=9.0.0"\n',
    );
    fs.mkdirSync(path.join(dir, "Packages"), { recursive: true });
    fs.writeFileSync(
      path.join(dir, "Packages", "manifest.json"),
      JSON.stringify({ dependencies: { "com.cysharp.unitask": "2.5.0" } }),
    );
    fs.mkdirSync(path.join(dir, "addons", "gut"), { recursive: true });
    fs.writeFileSync(
      path.join(dir, "addons", "gut", "plugin.cfg"),
      '[plugin]\nname="GUT"\nversion="9.2.0"\n',
    );
    fs.writeFileSync(
      path.join(dir, "project.godot"),
      '[editor_plugins]\nenabled=PackedStringArray("res://addons/gut/plugin.cfg")\n',
    );

    const detected = detectContexts(dir).map((c) => c.ecosystem);
    for (const eco of ["docker", "terraform", "helm", "ansible", "openupm", "godot"]) {
      assert.ok(detected.includes(eco), `Expected ${eco} in detected ecosystems`);
    }

    assert.deepEqual(extractDirectDependencies(path.join(dir, "Dockerfile"), "docker"), [
      "docker:library/nginx@1.25.0",
    ]);
    assert.deepEqual(extractDirectDependencies(path.join(dir, "main.tf"), "terraform"), [
      "terraform:hashicorp/aws@5.70.0",
    ]);
    assert.deepEqual(extractDirectDependencies(path.join(dir, "Chart.yaml"), "helm"), [
      "helm:redis@19.0.0",
    ]);
    assert.deepEqual(extractDirectDependencies(path.join(dir, "requirements.yml"), "ansible"), [
      "ansible:community.general@9.0.0",
    ]);
    assert.deepEqual(
      extractDirectDependencies(path.join(dir, "Packages", "manifest.json"), "openupm"),
      ["openupm:com.cysharp.unitask@2.5.0"],
    );
    assert.deepEqual(extractDirectDependencies(path.join(dir, "project.godot"), "godot"), [
      "godot:gut@9.2.0",
    ]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("Phase 8 Registry Lookups, OCI Manifest Digest & Outdated Checks (mocked offline fetch)", async () => {
  const originalFetch = globalThis.fetch;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "poly-phase8-outdated-"));
  clearOutdatedRegistryCache();

  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;

    if (
      url.includes("registry-1.docker.io/v2/library/nginx/manifests/") &&
      init?.method === "HEAD"
    ) {
      return new Response(null, {
        status: 200,
        headers: { "docker-content-digest": "sha256:9999deadbeef" },
      });
    }
    if (url.includes("hub.docker.com/v2/repositories/library/nginx/tags")) {
      return new Response(
        JSON.stringify({ results: [{ name: "latest" }, { name: "1.25.0" }, { name: "1.27.3" }] }),
        { status: 200 },
      );
    }
    if (url.includes("registry.opentofu.org/v1/providers/hashicorp/aws/versions")) {
      return new Response(
        JSON.stringify({ versions: [{ version: "5.70.0" }, { version: "5.81.0" }] }),
        { status: 200 },
      );
    }
    if (url.includes("artifacthub.io/api/v1/packages/")) {
      return new Response(
        JSON.stringify({ packages: [{ name: "redis", version: "20.4.0", license: "Apache-2.0" }] }),
        { status: 200 },
      );
    }
    if (
      url.includes(
        "galaxy.ansible.com/api/v3/plugin/ansible/content/published/collections/index/community/general/",
      )
    ) {
      return new Response(JSON.stringify({ highest_version: { version: "10.1.0" } }), {
        status: 200,
      });
    }
    if (url.includes("package.openupm.com/com.cysharp.unitask")) {
      return new Response(
        JSON.stringify({
          "dist-tags": { latest: "2.5.10" },
          versions: { "2.5.10": { license: "MIT" } },
        }),
        { status: 200 },
      );
    }
    if (url.includes("godotengine.org/asset-library/api/asset")) {
      return new Response(
        JSON.stringify({ result: [{ title: "GUT - Godot Unit Test", version_string: "9.3.1" }] }),
        { status: 200 },
      );
    }
    return new Response("Not Found", { status: 404 });
  }) as typeof fetch;

  try {
    assert.equal(await fetchOciManifestDigest("nginx:1.27.3"), "sha256:9999deadbeef");
    assert.equal(await fetchLatestVersion("library/nginx", "docker"), "1.27.3");
    assert.equal(await fetchLatestVersion("hashicorp/aws", "terraform"), "5.81.0");
    assert.equal(await fetchLatestVersion("redis", "helm"), "20.4.0");
    assert.equal(await fetchLatestVersion("community.general", "ansible"), "10.1.0");
    assert.equal(await fetchLatestVersion("com.cysharp.unitask", "openupm"), "2.5.10");
    assert.equal(await fetchLatestVersion("gut", "godot"), "9.3.1");

    const helmMeta = await fetchRegistryMetadata("helm", "redis");
    assert.equal(helmMeta?.latestVersion, "20.4.0");
    assert.equal(helmMeta?.versions["20.4.0"]?.license, "Apache-2.0");

    const upmMeta = await fetchRegistryMetadata("openupm", "com.cysharp.unitask");
    assert.equal(upmMeta?.latestVersion, "2.5.10");

    fs.mkdirSync(path.join(dir, "infra"), { recursive: true });
    fs.writeFileSync(
      path.join(dir, "infra", "main.tf"),
      'terraform {\n  required_providers {\n    aws = {\n      source = "hashicorp/aws"\n      version = "~> 5.70.0"\n    }\n  }\n}\n',
    );
    fs.mkdirSync(path.join(dir, "charts"), { recursive: true });
    fs.writeFileSync(
      path.join(dir, "charts", "Chart.yaml"),
      'name: app\ndependencies:\n  - name: redis\n    version: "19.0.0"\n',
    );

    const report = await scanOutdatedDependencies(dir);
    assert.ok(
      report.packages.some(
        (p) => p.ecosystem === "terraform" && p.name === "hashicorp/aws" && p.latest === "5.81.0",
      ),
    );
    assert.ok(
      report.packages.some(
        (p) => p.ecosystem === "helm" && p.name === "redis" && p.latest === "20.4.0",
      ),
    );
  } finally {
    globalThis.fetch = originalFetch;
    clearOutdatedRegistryCache();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
