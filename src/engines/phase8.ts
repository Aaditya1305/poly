import fs from "node:fs";
import path from "node:path";
import type { EngineContext } from "../types.js";
import { defineDeclarativeAdapter, type EngineAdapter } from "./declarative.js";
import { applyManifestTransform } from "./mutators/file-helpers.js";
import {
  mutateAnsibleRequirementsYaml,
  mutateChartYaml,
  mutateComposeYaml,
  mutateDockerfile,
  mutateGodotManifest,
  mutateTerraformHcl,
  mutateUnityManifestJson,
} from "./mutators/phase8.js";

function getTerraformCli(ctx?: EngineContext): string {
  if (ctx?.preferredCli === "tofu" || ctx?.preferredCli === "terraform") {
    return ctx.preferredCli;
  }
  if (ctx?.cwd && fs.existsSync(path.join(ctx.cwd, "tofu.tf"))) {
    return "tofu";
  }
  return "terraform";
}

function getDockerCli(ctx?: EngineContext): string {
  return ctx?.preferredCli === "podman" ? "podman" : "docker";
}

/** Containers — Docker / OCI (`Dockerfile`, `compose.yaml`, `docker-compose.yml`) */
export const dockerAdapter: EngineAdapter = defineDeclarativeAdapter({
  id: "docker",
  ecosystem: "docker",
  aliases: ["oci", "container", "podman"],
  purlTypes: ["docker", "oci"],
  manifests: ["Dockerfile", "compose.yaml", "compose.yml", "docker-compose.yml"],
  lockfiles: [],
  sbomPurlType: "oci",
  supportedClis: ["docker", "podman"],
  commands: {
    command: getDockerCli,
    mutateAdd: (pkg, cwd, ctx) =>
      applyManifestTransform(
        cwd,
        [ctx?.manifest ?? "", "Dockerfile", "compose.yaml", "compose.yml", "docker-compose.yml"],
        (content, full) =>
          full.endsWith("Dockerfile")
            ? mutateDockerfile(content, "add", pkg)
            : mutateComposeYaml(content, "add", pkg),
      ),
    mutateRemove: (pkg, cwd, ctx) =>
      applyManifestTransform(
        cwd,
        [ctx?.manifest ?? "", "Dockerfile", "compose.yaml", "compose.yml", "docker-compose.yml"],
        (content, full) =>
          full.endsWith("Dockerfile")
            ? mutateDockerfile(content, "remove", pkg)
            : mutateComposeYaml(content, "remove", pkg),
      ),
    add: (pkg) => {
      const base = pkg.namespace ? `${pkg.namespace.replace(/^@/, "")}/${pkg.name}` : pkg.name;
      const ref = pkg.version ? `${base}:${pkg.version}` : base;
      return ["pull", ref];
    },
    remove: (pkg) => {
      const base = pkg.namespace ? `${pkg.namespace.replace(/^@/, "")}/${pkg.name}` : pkg.name;
      const ref = pkg.version ? `${base}:${pkg.version}` : base;
      return ["rmi", ref];
    },
    install: (ctx) =>
      ctx?.manifest && ctx.manifest !== "Dockerfile" ? ["compose", "pull"] : ["build", "."],
    update: (pkg) => {
      if (!pkg?.name) return ["compose", "pull"];
      const base = pkg.namespace ? `${pkg.namespace.replace(/^@/, "")}/${pkg.name}` : pkg.name;
      return ["pull", pkg.version ? `${base}:${pkg.version}` : base];
    },
  },
  resolveScriptCommand: (script) => ["docker", ["compose", script]],
  injectRegistryEnv: (endpoint, env) => {
    env.DOCKER_HOST = endpoint.url;
  },
});

/** Cloud IaC — Terraform / OpenTofu (`main.tf`, `*.tf`, `.terraform.lock.hcl`) */
export const terraformAdapter: EngineAdapter = defineDeclarativeAdapter({
  id: "terraform",
  ecosystem: "terraform",
  aliases: ["tf", "opentofu", "tofu"],
  purlTypes: ["terraform", "opentofu"],
  manifests: ["main.tf", "*.tf"],
  lockfiles: [".terraform.lock.hcl"],
  sbomPurlType: "terraform",
  supportedClis: ["terraform", "tofu"],
  commands: {
    command: getTerraformCli,
    mutateAdd: (pkg, cwd, ctx) =>
      applyManifestTransform(cwd, [ctx?.manifest ?? "", "main.tf", "*.tf"], (content) =>
        mutateTerraformHcl(content, "add", pkg),
      ),
    mutateRemove: (pkg, cwd, ctx) =>
      applyManifestTransform(cwd, [ctx?.manifest ?? "", "main.tf", "*.tf"], (content) =>
        mutateTerraformHcl(content, "remove", pkg),
      ),
    add: () => ["init", "-upgrade"],
    remove: () => ["init"],
    install: () => ["init"],
    update: () => ["init", "-upgrade"],
  },
  resolveScriptCommand: (script, ctx) => [getTerraformCli(ctx), [script]],
  injectRegistryEnv: (endpoint, env) => {
    env.TF_PLUGIN_CACHE_DIR = endpoint.url;
  },
});

/** Kubernetes / Cloud Native — Helm & Artifact Hub (`Chart.yaml`, `Chart.lock`) */
export const helmAdapter: EngineAdapter = defineDeclarativeAdapter({
  id: "helm",
  ecosystem: "helm",
  aliases: ["artifacthub", "chart"],
  purlTypes: ["helm"],
  manifests: ["Chart.yaml"],
  lockfiles: ["Chart.lock"],
  sbomPurlType: "helm",
  supportedClis: ["helm"],
  commands: {
    command: "helm",
    mutateAdd: (pkg, cwd, ctx) =>
      applyManifestTransform(cwd, [ctx?.manifest ?? "", "Chart.yaml"], (content) =>
        mutateChartYaml(content, "add", pkg),
      ),
    mutateRemove: (pkg, cwd, ctx) =>
      applyManifestTransform(cwd, [ctx?.manifest ?? "", "Chart.yaml"], (content) =>
        mutateChartYaml(content, "remove", pkg),
      ),
    add: (pkg) =>
      pkg.namespace
        ? ["repo", "add", pkg.name, pkg.namespace]
        : ["pull", pkg.name, ...(pkg.version ? ["--version", pkg.version] : [])],
    remove: (pkg) => ["repo", "remove", pkg.name],
    install: () => ["dependency", "build"],
    update: () => ["dependency", "update"],
  },
  resolveScriptCommand: (script) => ["helm", [script]],
});

/** Configuration Management — Ansible Galaxy (`requirements.yml`) */
export const ansibleAdapter: EngineAdapter = defineDeclarativeAdapter({
  id: "ansible",
  ecosystem: "ansible",
  aliases: ["galaxy", "ansible-galaxy"],
  purlTypes: ["ansible"],
  manifests: ["requirements.yml", "galaxy.yml"],
  lockfiles: [],
  sbomPurlType: "ansible",
  supportedClis: ["ansible-galaxy"],
  commands: {
    command: "ansible-galaxy",
    mutateAdd: (pkg, cwd, ctx) =>
      applyManifestTransform(cwd, [ctx?.manifest ?? "", "requirements.yml"], (content) =>
        mutateAnsibleRequirementsYaml(content, "add", pkg),
      ),
    mutateRemove: (pkg, cwd, ctx) =>
      applyManifestTransform(cwd, [ctx?.manifest ?? "", "requirements.yml"], (content) =>
        mutateAnsibleRequirementsYaml(content, "remove", pkg),
      ),
    add: (pkg) => {
      const target = pkg.namespace ? `${pkg.namespace.replace(/^@/, "")}.${pkg.name}` : pkg.name;
      const spec = pkg.version ? `${target}:${pkg.version}` : target;
      return ["collection", "install", spec];
    },
    remove: () => ["collection", "list"],
    install: () => ["install", "-r", "requirements.yml"],
    update: () => ["install", "-r", "requirements.yml", "--force"],
  },
  resolveScriptCommand: (script) => ["ansible-playbook", [script]],
  injectRegistryEnv: (endpoint, env) => {
    env.ANSIBLE_GALAXY_SERVER_LIST = endpoint.url;
  },
});

/** Game Engine — Unity OpenUPM (`Packages/manifest.json` + `package.openupm.com`) */
export const openupmAdapter: EngineAdapter = defineDeclarativeAdapter({
  id: "openupm",
  ecosystem: "openupm",
  aliases: ["unity", "upm"],
  purlTypes: ["openupm", "upm"],
  manifests: ["Packages/manifest.json"],
  lockfiles: ["Packages/packages-lock.json"],
  osvEcosystem: "npm",
  sbomPurlType: "openupm",
  supportedClis: ["openupm", "npx"],
  commands: {
    command: (ctx) => ctx?.preferredCli ?? "openupm",
    mutateAdd: (pkg, cwd, ctx) =>
      applyManifestTransform(cwd, [ctx?.manifest ?? "", "Packages/manifest.json"], (content) =>
        mutateUnityManifestJson(content, "add", pkg),
      ),
    mutateRemove: (pkg, cwd, ctx) =>
      applyManifestTransform(cwd, [ctx?.manifest ?? "", "Packages/manifest.json"], (content) =>
        mutateUnityManifestJson(content, "remove", pkg),
      ),
    add: (pkg) => ["add", pkg.version ? `${pkg.name}@${pkg.version}` : pkg.name],
    remove: (pkg) => ["remove", pkg.name],
    install: () => ["add"],
    update: (pkg) => (pkg?.name ? ["add", `${pkg.name}@latest`] : ["search", ""]),
  },
  injectRegistryEnv: (endpoint, env) => {
    env.OPENUPM_REGISTRY = endpoint.url;
  },
});

/** Game Engine — Godot Asset Library (`project.godot` & `plugin.cfg`) */
export const godotAdapter: EngineAdapter = defineDeclarativeAdapter({
  id: "godot",
  ecosystem: "godot",
  aliases: ["gdscript", "godot-assetlib"],
  purlTypes: ["godot"],
  manifests: ["project.godot", "plugin.cfg"],
  lockfiles: [],
  sbomPurlType: "godot",
  supportedClis: ["godot"],
  commands: {
    command: "godot",
    mutateAdd: (pkg, cwd, ctx) =>
      applyManifestTransform(
        cwd,
        [ctx?.manifest ?? "", "project.godot", `addons/${pkg.name}/plugin.cfg`, "plugin.cfg"],
        (content, full) => mutateGodotManifest(content, "add", pkg, full),
      ),
    mutateRemove: (pkg, cwd, ctx) =>
      applyManifestTransform(
        cwd,
        [ctx?.manifest ?? "", "project.godot", `addons/${pkg.name}/plugin.cfg`, "plugin.cfg"],
        (content, full) => mutateGodotManifest(content, "remove", pkg, full),
      ),
    add: () => ["--headless", "--import"],
    remove: () => ["--headless", "--quit"],
    install: () => ["--headless", "--import"],
    update: () => ["--headless", "--import"],
  },
  resolveScriptCommand: (script) => ["godot", ["--headless", "--script", script]],
});

export const PHASE8_ADAPTERS: readonly EngineAdapter[] = [
  dockerAdapter,
  terraformAdapter,
  helmAdapter,
  ansibleAdapter,
  openupmAdapter,
  godotAdapter,
];
