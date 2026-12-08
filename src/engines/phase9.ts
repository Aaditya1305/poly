import { defineDeclarativeAdapter, type EngineAdapter } from "./declarative.js";
import { applyManifestTransform } from "./mutators/file-helpers.js";
import { splitOwnerRepo } from "./mutators/phase7.js";
import { mutateBazelModule, mutateFlakeNix, mutateGuixManifest } from "./mutators/phase9.js";

/** Reproducible Builds — Bazel Central Registry (`MODULE.bazel`, `MODULE.bazel.lock`) */
export const bcrAdapter: EngineAdapter = defineDeclarativeAdapter({
  id: "bcr",
  ecosystem: "bcr",
  aliases: ["bazel", "bzlmod"],
  purlTypes: ["bcr", "bazel"],
  manifests: ["MODULE.bazel"],
  lockfiles: ["MODULE.bazel.lock"],
  sbomPurlType: "bazel",
  supportedClis: ["bazel", "bazelisk"],
  commands: {
    command: (ctx) => ctx?.preferredCli ?? "bazel",
    mutateAdd: (pkg, cwd, ctx) =>
      applyManifestTransform(cwd, [ctx?.manifest ?? "", "MODULE.bazel"], (content) =>
        mutateBazelModule(content, "add", pkg),
      ),
    mutateRemove: (pkg, cwd, ctx) =>
      applyManifestTransform(cwd, [ctx?.manifest ?? "", "MODULE.bazel"], (content) =>
        mutateBazelModule(content, "remove", pkg),
      ),
    add: () => ["mod", "tidy"],
    remove: () => ["mod", "tidy"],
    install: () => ["fetch", "//..."],
    update: () => ["mod", "tidy"],
  },
  resolveScriptCommand: (script) => ["bazel", ["run", script]],
  injectRegistryEnv: (endpoint, env) => {
    env.BAZEL_REGISTRY = endpoint.url;
  },
  injectRegistryFlags: (endpoint, args) => {
    if (!args.some((a) => a.startsWith("--registry="))) {
      args.push(`--registry=${endpoint.url}`);
    }
  },
});

/** Reproducible Builds — Nixpkgs / Flakes (`flake.nix`, `flake.lock`) */
export const nixAdapter: EngineAdapter = defineDeclarativeAdapter({
  id: "nix",
  ecosystem: "nix",
  aliases: ["nixpkgs", "flakes"],
  purlTypes: ["nix", "nixpkgs"],
  manifests: ["flake.nix", "shell.nix"],
  lockfiles: ["flake.lock"],
  sbomPurlType: "nix",
  supportedClis: ["nix"],
  commands: {
    command: "nix",
    mutateAdd: (pkg, cwd, ctx) =>
      applyManifestTransform(cwd, [ctx?.manifest ?? "", "flake.nix"], (content, full) =>
        full.endsWith("flake.nix") ? mutateFlakeNix(content, "add", pkg) : content,
      ),
    mutateRemove: (pkg, cwd, ctx) =>
      applyManifestTransform(cwd, [ctx?.manifest ?? "", "flake.nix"], (content, full) =>
        full.endsWith("flake.nix") ? mutateFlakeNix(content, "remove", pkg) : content,
      ),
    add: (pkg) => ["flake", "lock", "--update-input", splitOwnerRepo(pkg).repo],
    remove: () => ["flake", "check"],
    install: () => ["develop", "--command", "true"],
    update: (pkg) =>
      pkg?.name ? ["flake", "update", splitOwnerRepo(pkg).repo] : ["flake", "update"],
  },
  resolveScriptCommand: (script) => ["nix", ["run", `.#${script}`]],
});

/** Reproducible Builds — GNU Guix (`manifest.scm`, `channels.scm`) */
export const guixAdapter: EngineAdapter = defineDeclarativeAdapter({
  id: "guix",
  ecosystem: "guix",
  aliases: ["gnu-guix"],
  purlTypes: ["guix"],
  manifests: ["manifest.scm", "channels.scm"],
  lockfiles: [],
  sbomPurlType: "guix",
  supportedClis: ["guix"],
  commands: {
    command: "guix",
    mutateAdd: (pkg, cwd, ctx) =>
      applyManifestTransform(
        cwd,
        [ctx?.manifest ?? "", "manifest.scm", "channels.scm"],
        (content, full) => mutateGuixManifest(content, "add", pkg, full),
      ),
    mutateRemove: (pkg, cwd, ctx) =>
      applyManifestTransform(
        cwd,
        [ctx?.manifest ?? "", "manifest.scm", "channels.scm"],
        (content, full) => mutateGuixManifest(content, "remove", pkg, full),
      ),
    add: (_pkg, ctx) =>
      ctx?.manifest === "channels.scm"
        ? ["pull", "-C", "channels.scm"]
        : ["shell", "-m", "manifest.scm", "--", "true"],
    remove: () => ["gc"],
    install: (ctx) =>
      ctx?.manifest === "channels.scm"
        ? ["pull", "-C", "channels.scm"]
        : ["shell", "-m", "manifest.scm", "--", "true"],
    update: () => ["pull"],
  },
  resolveScriptCommand: (script) => ["guix", ["shell", "-m", "manifest.scm", "--", script]],
});

export const PHASE9_ADAPTERS: readonly EngineAdapter[] = [bcrAdapter, nixAdapter, guixAdapter];
