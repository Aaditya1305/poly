import { defineDeclarativeAdapter, type EngineAdapter } from "./declarative.js";
import { applyManifestTransform } from "./mutators/file-helpers.js";
import {
  formatBioconductorInstallScript,
  mutateBioconductorDescription,
  mutateExpoAppConfig,
  mutateMcpManifest,
  mutateStackYaml,
  mutateVscodeExtensionsJson,
  normalizeExtensionId,
  normalizeMcpServerName,
} from "./mutators/phase6.js";

function cleanVer(version?: string): string | undefined {
  return version?.replace(/^[~^>=<\s]+/, "").trim() || undefined;
}

/** VS Code Marketplace — `.vscode/extensions.json` & `code` CLI */
export const vscodeAdapter: EngineAdapter = defineDeclarativeAdapter({
  id: "vscode",
  ecosystem: "vscode",
  aliases: ["vs-code", "vsc"],
  purlTypes: ["vscode"],
  manifests: [".vscode/extensions.json"],
  lockfiles: [],
  sbomPurlType: "vscode",
  supportedClis: ["code", "code-insiders"],
  commands: {
    command: (ctx) => ctx?.preferredCli ?? "code",
    mutateAdd: (pkg, cwd, ctx) =>
      applyManifestTransform(cwd, [ctx?.manifest ?? "", ".vscode/extensions.json"], (content) =>
        mutateVscodeExtensionsJson(content, "add", pkg),
      ),
    mutateRemove: (pkg, cwd, ctx) =>
      applyManifestTransform(cwd, [ctx?.manifest ?? "", ".vscode/extensions.json"], (content) =>
        mutateVscodeExtensionsJson(content, "remove", pkg),
      ),
    add: (pkg) => {
      const extId = normalizeExtensionId(pkg);
      const ver = cleanVer(pkg.version);
      return ["--install-extension", ver ? `${extId}@${ver}` : extId];
    },
    remove: (pkg) => ["--uninstall-extension", normalizeExtensionId(pkg)],
    install: () => ["--list-extensions", "--show-versions"],
    update: () => ["--update-extensions"],
  },
  injectRegistryEnv: (endpoint, env) => {
    env.VSCODE_GALLERY_SERVICE_URL = endpoint.url;
  },
});

/** Open VSX Registry — `.vscode/extensions.json` & `ovsx` / `codium` CLI */
export const openvsxAdapter: EngineAdapter = defineDeclarativeAdapter({
  id: "openvsx",
  ecosystem: "openvsx",
  aliases: ["ovsx", "open-vsx", "codium"],
  purlTypes: ["openvsx"],
  manifests: [".vscode/extensions.json"],
  lockfiles: [],
  sbomPurlType: "openvsx",
  supportedClis: ["ovsx", "codium"],
  commands: {
    command: (ctx) => ctx?.preferredCli ?? "ovsx",
    mutateAdd: (pkg, cwd, ctx) =>
      applyManifestTransform(cwd, [ctx?.manifest ?? "", ".vscode/extensions.json"], (content) =>
        mutateVscodeExtensionsJson(content, "add", pkg),
      ),
    mutateRemove: (pkg, cwd, ctx) =>
      applyManifestTransform(cwd, [ctx?.manifest ?? "", ".vscode/extensions.json"], (content) =>
        mutateVscodeExtensionsJson(content, "remove", pkg),
      ),
    add: (pkg, ctx) => {
      const extId = normalizeExtensionId(pkg);
      const ver = cleanVer(pkg.version);
      if (ctx?.preferredCli === "codium") {
        return ["--install-extension", ver ? `${extId}@${ver}` : extId];
      }
      return ["get", ver ? `${extId}@${ver}` : extId];
    },
    remove: (pkg) => ["--uninstall-extension", normalizeExtensionId(pkg)],
    install: (ctx) =>
      ctx?.preferredCli === "codium" ? ["--list-extensions", "--show-versions"] : ["--version"],
    update: (_pkg, ctx) =>
      ctx?.preferredCli === "codium" ? ["--update-extensions"] : ["--version"],
  },
  injectRegistryEnv: (endpoint, env) => {
    env.OVSX_REGISTRY_URL = endpoint.url;
  },
});

/** Official MCP Registry / MCPShelf — `server.json`, `.mcp.json`, `mcp_config.json` */
export const mcpAdapter: EngineAdapter = defineDeclarativeAdapter({
  id: "mcp",
  ecosystem: "mcp",
  aliases: ["mcpshelf", "mcp-registry", "modelcontextprotocol"],
  purlTypes: ["mcp"],
  manifests: ["server.json", ".mcp.json", "mcp_config.json"],
  lockfiles: [],
  sbomPurlType: "mcp",
  supportedClis: ["mcpshelf", "npx"],
  commands: {
    command: (ctx) => ctx?.preferredCli ?? "mcpshelf",
    mutateAdd: (pkg, cwd, ctx) =>
      applyManifestTransform(
        cwd,
        [ctx?.manifest ?? "", "server.json", ".mcp.json", "mcp_config.json"],
        (content, fullPath) => mutateMcpManifest(content, "add", pkg, fullPath),
      ),
    mutateRemove: (pkg, cwd, ctx) =>
      applyManifestTransform(
        cwd,
        [ctx?.manifest ?? "", "server.json", ".mcp.json", "mcp_config.json"],
        (content, fullPath) => mutateMcpManifest(content, "remove", pkg, fullPath),
      ),
    add: (pkg) => ["install", normalizeMcpServerName(pkg)],
    remove: (pkg) => ["remove", pkg.name],
    install: () => ["sync"],
    update: () => ["update"],
  },
  injectRegistryEnv: (endpoint, env) => {
    env.MCP_REGISTRY_URL = endpoint.url;
  },
});

/** Bioconductor (R/BiocManager) — `DESCRIPTION` & `renv.lock` */
export const bioconductorAdapter: EngineAdapter = defineDeclarativeAdapter({
  id: "bioconductor",
  ecosystem: "bioconductor",
  aliases: ["bioc", "biocmanager"],
  purlTypes: ["bioconductor", "bioc"],
  manifests: ["DESCRIPTION", "renv.lock"],
  lockfiles: ["renv.lock"],
  osvEcosystem: "Bioconductor",
  sbomPurlType: "bioconductor",
  supportedClis: ["Rscript"],
  commands: {
    command: "Rscript",
    mutateAdd: (pkg, cwd, ctx) =>
      applyManifestTransform(cwd, [ctx?.manifest ?? "", "DESCRIPTION"], (content, full) =>
        full.endsWith("DESCRIPTION") ? mutateBioconductorDescription(content, "add", pkg) : content,
      ),
    mutateRemove: (pkg, cwd, ctx) =>
      applyManifestTransform(cwd, [ctx?.manifest ?? "", "DESCRIPTION"], (content, full) =>
        full.endsWith("DESCRIPTION")
          ? mutateBioconductorDescription(content, "remove", pkg)
          : content,
      ),
    add: (pkg) => ["-e", formatBioconductorInstallScript(pkg, "add")],
    remove: (pkg) => ["-e", formatBioconductorInstallScript(pkg, "remove")],
    install: () => ["-e", "BiocManager::install(ask = FALSE)"],
    update: () => ["-e", "BiocManager::install(ask = FALSE, update = TRUE)"],
  },
  injectRegistryEnv: (endpoint, env) => {
    env.BIOCONDUCTOR_ONLINE_VIGNETTES = "FALSE";
    env.R_BIOCONDUCTOR_MIRROR = endpoint.url;
  },
});

/** Stackage — Haskell `stack.yaml` LTS / Nightly Snapshot & `extra-deps` Resolver */
export const stackageAdapter: EngineAdapter = defineDeclarativeAdapter({
  id: "stackage",
  ecosystem: "stackage",
  aliases: ["lts", "stackage-snapshot"],
  purlTypes: ["stackage"],
  manifests: ["stack.yaml"],
  lockfiles: ["stack.yaml.lock"],
  osvEcosystem: "Hackage",
  sbomPurlType: "hackage",
  supportedClis: ["stack"],
  commands: {
    command: "stack",
    mutateAdd: (pkg, cwd, ctx) =>
      applyManifestTransform(cwd, [ctx?.manifest ?? "", "stack.yaml"], (content) =>
        mutateStackYaml(content, "add", pkg),
      ),
    mutateRemove: (pkg, cwd, ctx) =>
      applyManifestTransform(cwd, [ctx?.manifest ?? "", "stack.yaml"], (content) =>
        mutateStackYaml(content, "remove", pkg),
      ),
    add: (pkg) => {
      const ver = cleanVer(pkg.version);
      return ["install", ver ? `${pkg.name}-${ver}` : pkg.name];
    },
    remove: () => ["clean"],
    install: () => ["build", "--only-dependencies"],
    update: () => ["update"],
  },
  resolveScriptCommand: (script) => ["stack", [script]],
});

/** Expo / React Native — `app.json`, `app.config.*`, SDK Compatibility & Config Plugins */
export const expoAdapter: EngineAdapter = defineDeclarativeAdapter({
  id: "expo",
  ecosystem: "expo",
  aliases: ["eas", "react-native-expo"],
  purlTypes: ["expo"],
  manifests: ["app.json", "app.config.json", "app.config.ts", "app.config.js"],
  lockfiles: ["eas.json"],
  osvEcosystem: "npm",
  sbomPurlType: "npm",
  supportedClis: ["npx", "expo", "eas"],
  commands: {
    command: (ctx) => ctx?.preferredCli ?? "npx",
    mutateAdd: (pkg, cwd, ctx) =>
      applyManifestTransform(cwd, [ctx?.manifest ?? "", "app.json", "app.config.json"], (content) =>
        mutateExpoAppConfig(content, "add", pkg),
      ),
    mutateRemove: (pkg, cwd, ctx) =>
      applyManifestTransform(cwd, [ctx?.manifest ?? "", "app.json", "app.config.json"], (content) =>
        mutateExpoAppConfig(content, "remove", pkg),
      ),
    add: (pkg, ctx) => {
      const base = pkg.namespace ? `${pkg.namespace}/${pkg.name}` : pkg.name;
      const spec = pkg.version ? `${base}@${pkg.version}` : base;
      return ctx?.preferredCli === "expo" ? ["install", spec] : ["expo", "install", spec];
    },
    remove: (pkg, ctx) =>
      ctx?.preferredCli === "expo" ? ["uninstall", pkg.name] : ["expo", "uninstall", pkg.name],
    install: (ctx) =>
      ctx?.preferredCli === "expo" ? ["install", "--check"] : ["expo", "install", "--check"],
    update: (_pkg, ctx) =>
      ctx?.preferredCli === "expo" ? ["install", "--fix"] : ["expo", "install", "--fix"],
  },
  resolveScriptCommand: (script) => ["npx", ["expo", script]],
});

export const PHASE6_ADAPTERS: readonly EngineAdapter[] = [
  vscodeAdapter,
  openvsxAdapter,
  mcpAdapter,
  bioconductorAdapter,
  stackageAdapter,
  expoAdapter,
];
