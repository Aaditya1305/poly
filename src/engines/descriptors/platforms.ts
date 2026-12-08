import type { EngineGroupLoader } from "../registry.js";
import type { LazyEngineDescriptor } from "./languages.js";

const loadPhase6Group: EngineGroupLoader = async () =>
  Array.from((await import("../phase6.js")).PHASE6_ADAPTERS);

const loadPhase8Group: EngineGroupLoader = async () =>
  Array.from((await import("../phase8.js")).PHASE8_ADAPTERS);

const loadPhase9Group: EngineGroupLoader = async () =>
  Array.from((await import("../phase9.js")).PHASE9_ADAPTERS);

const loadPhase10Group: EngineGroupLoader = async () =>
  Array.from((await import("../phase10.js")).PHASE10_ADAPTERS);

export const PLATFORM_DESCRIPTORS: LazyEngineDescriptor[] = [
  // Editors, MCP, Scientific & Mobile Frameworks
  {
    groupKey: "phase6",
    loader: loadPhase6Group,
    meta: {
      id: "vscode",
      ecosystem: "vscode",
      aliases: ["vs-code", "vsc"],
      purlTypes: ["vscode"],
      manifests: [".vscode/extensions.json"],
      lockfiles: [],
      sbomPurlType: "vscode",
      defaultCli: "code",
      supportedClis: ["code", "code-insiders"],
      injectRegistryEnv: (e, env) => {
        env.VSCODE_GALLERY_SERVICE_URL = e.url;
      },
    },
  },
  {
    groupKey: "phase6",
    loader: loadPhase6Group,
    meta: {
      id: "openvsx",
      ecosystem: "openvsx",
      aliases: ["ovsx", "open-vsx", "codium"],
      purlTypes: ["openvsx"],
      manifests: [".vscode/extensions.json"],
      lockfiles: [],
      sbomPurlType: "openvsx",
      defaultCli: "ovsx",
      supportedClis: ["ovsx", "codium"],
      injectRegistryEnv: (e, env) => {
        env.OVSX_REGISTRY_URL = e.url;
      },
    },
  },
  {
    groupKey: "phase6",
    loader: loadPhase6Group,
    meta: {
      id: "mcp",
      ecosystem: "mcp",
      aliases: ["mcpshelf", "mcp-registry", "modelcontextprotocol"],
      purlTypes: ["mcp"],
      manifests: ["server.json", ".mcp.json", "mcp_config.json"],
      lockfiles: [],
      sbomPurlType: "mcp",
      defaultCli: "mcpshelf",
      supportedClis: ["mcpshelf", "npx"],
      injectRegistryEnv: (e, env) => {
        env.MCP_REGISTRY_URL = e.url;
      },
    },
  },
  {
    groupKey: "phase6",
    loader: loadPhase6Group,
    meta: {
      id: "bioconductor",
      ecosystem: "bioconductor",
      aliases: ["bioc", "biocmanager"],
      purlTypes: ["bioconductor", "bioc"],
      manifests: ["DESCRIPTION", "renv.lock"],
      lockfiles: ["renv.lock"],
      osvEcosystem: "Bioconductor",
      sbomPurlType: "bioconductor",
      defaultCli: "Rscript",
      supportedClis: ["Rscript"],
      injectRegistryEnv: (e, env) => {
        env.BIOCONDUCTOR_ONLINE_VIGNETTES = "FALSE";
        env.R_BIOCONDUCTOR_MIRROR = e.url;
      },
    },
  },
  {
    groupKey: "phase6",
    loader: loadPhase6Group,
    meta: {
      id: "stackage",
      ecosystem: "stackage",
      aliases: ["lts", "stackage-snapshot"],
      purlTypes: ["stackage"],
      manifests: ["stack.yaml"],
      lockfiles: ["stack.yaml.lock"],
      osvEcosystem: "Hackage",
      sbomPurlType: "hackage",
      defaultCli: "stack",
      supportedClis: ["stack"],
    },
  },
  {
    groupKey: "phase6",
    loader: loadPhase6Group,
    meta: {
      id: "expo",
      ecosystem: "expo",
      aliases: ["eas", "react-native-expo"],
      purlTypes: ["expo"],
      manifests: ["app.json", "app.config.json", "app.config.ts", "app.config.js"],
      lockfiles: ["eas.json"],
      osvEcosystem: "npm",
      sbomPurlType: "npm",
      defaultCli: "npx",
      supportedClis: ["npx", "expo", "eas"],
    },
  },
  // Containers, IaC & Game Engines
  {
    groupKey: "phase8",
    loader: loadPhase8Group,
    meta: {
      id: "docker",
      ecosystem: "docker",
      aliases: ["oci", "container", "podman"],
      purlTypes: ["docker", "oci"],
      manifests: ["Dockerfile", "compose.yaml", "compose.yml", "docker-compose.yml"],
      lockfiles: [],
      sbomPurlType: "oci",
      defaultCli: "docker",
      supportedClis: ["docker", "podman"],
    },
  },
  {
    groupKey: "phase8",
    loader: loadPhase8Group,
    meta: {
      id: "terraform",
      ecosystem: "terraform",
      aliases: ["tf", "opentofu", "tofu"],
      purlTypes: ["terraform", "opentofu"],
      manifests: ["main.tf", "*.tf"],
      lockfiles: [".terraform.lock.hcl"],
      sbomPurlType: "terraform",
      defaultCli: "terraform",
      supportedClis: ["terraform", "tofu"],
    },
  },
  {
    groupKey: "phase8",
    loader: loadPhase8Group,
    meta: {
      id: "helm",
      ecosystem: "helm",
      aliases: ["artifacthub", "chart"],
      purlTypes: ["helm"],
      manifests: ["Chart.yaml"],
      lockfiles: ["Chart.lock"],
      sbomPurlType: "helm",
      defaultCli: "helm",
      supportedClis: ["helm"],
    },
  },
  {
    groupKey: "phase8",
    loader: loadPhase8Group,
    meta: {
      id: "ansible",
      ecosystem: "ansible",
      aliases: ["galaxy", "ansible-galaxy"],
      purlTypes: ["ansible"],
      manifests: ["requirements.yml", "galaxy.yml"],
      lockfiles: [],
      sbomPurlType: "ansible",
      defaultCli: "ansible-galaxy",
      supportedClis: ["ansible-galaxy"],
    },
  },
  {
    groupKey: "phase8",
    loader: loadPhase8Group,
    meta: {
      id: "openupm",
      ecosystem: "openupm",
      aliases: ["unity", "upm"],
      purlTypes: ["openupm", "upm"],
      manifests: ["Packages/manifest.json"],
      lockfiles: ["Packages/packages-lock.json"],
      osvEcosystem: "npm",
      sbomPurlType: "openupm",
      defaultCli: "openupm",
      supportedClis: ["openupm", "npx"],
    },
  },
  {
    groupKey: "phase8",
    loader: loadPhase8Group,
    meta: {
      id: "godot",
      ecosystem: "godot",
      aliases: ["gdscript", "godot-assetlib"],
      purlTypes: ["godot"],
      manifests: ["project.godot", "plugin.cfg"],
      lockfiles: [],
      sbomPurlType: "godot",
      defaultCli: "godot",
      supportedClis: ["godot"],
    },
  },
  // Reproducible & Declarative Builds
  {
    groupKey: "phase9",
    loader: loadPhase9Group,
    meta: {
      id: "bcr",
      ecosystem: "bcr",
      aliases: ["bazel", "bzlmod"],
      purlTypes: ["bcr", "bazel"],
      manifests: ["MODULE.bazel"],
      lockfiles: ["MODULE.bazel.lock"],
      sbomPurlType: "bazel",
      defaultCli: "bazel",
      supportedClis: ["bazel", "bazelisk"],
      injectRegistryEnv: (e, env) => {
        env.BAZEL_REGISTRY = e.url;
      },
      injectRegistryFlags: (e, args) => {
        if (!args.some((a) => a.startsWith("--registry="))) {
          args.push(`--registry=${e.url}`);
        }
      },
    },
  },
  {
    groupKey: "phase9",
    loader: loadPhase9Group,
    meta: {
      id: "nix",
      ecosystem: "nix",
      aliases: ["nixpkgs", "flakes"],
      purlTypes: ["nix", "nixpkgs"],
      manifests: ["flake.nix", "shell.nix"],
      lockfiles: ["flake.lock"],
      sbomPurlType: "nix",
      defaultCli: "nix",
      supportedClis: ["nix"],
    },
  },
  {
    groupKey: "phase9",
    loader: loadPhase9Group,
    meta: {
      id: "guix",
      ecosystem: "guix",
      aliases: ["gnu-guix"],
      purlTypes: ["guix"],
      manifests: ["manifest.scm", "channels.scm"],
      lockfiles: [],
      sbomPurlType: "guix",
      defaultCli: "guix",
      supportedClis: ["guix"],
    },
  },
  // OS & System Package Managers
  {
    groupKey: "phase10",
    loader: loadPhase10Group,
    meta: {
      id: "homebrew",
      ecosystem: "homebrew",
      aliases: ["brew", "cask"],
      purlTypes: ["homebrew", "brew"],
      manifests: ["Brewfile"],
      lockfiles: ["Brewfile.lock.json"],
      sbomPurlType: "brew",
      defaultCli: "brew",
      supportedClis: ["brew"],
      injectRegistryEnv: (e, env) => {
        env.HOMEBREW_BOTTLE_DOMAIN = e.url;
      },
    },
  },
  {
    groupKey: "phase10",
    loader: loadPhase10Group,
    meta: {
      id: "macports",
      ecosystem: "macports",
      aliases: ["port", "ports"],
      purlTypes: ["macports"],
      manifests: ["Portfile"],
      lockfiles: [],
      sbomPurlType: "macports",
      defaultCli: "port",
      supportedClis: ["port"],
    },
  },
  {
    groupKey: "phase10",
    loader: loadPhase10Group,
    meta: {
      id: "scoop",
      ecosystem: "scoop",
      aliases: ["scoopfile"],
      purlTypes: ["scoop"],
      manifests: ["scoopfile.json"],
      lockfiles: [],
      sbomPurlType: "scoop",
      defaultCli: "scoop",
      supportedClis: ["scoop"],
    },
  },
  {
    groupKey: "phase10",
    loader: loadPhase10Group,
    meta: {
      id: "winget",
      ecosystem: "winget",
      aliases: ["windows-package-manager"],
      purlTypes: ["winget"],
      manifests: ["packages.winget", "winget.yaml", "configuration.dsc.yaml"],
      lockfiles: [],
      sbomPurlType: "winget",
      defaultCli: "winget",
      supportedClis: ["winget"],
    },
  },
  {
    groupKey: "phase10",
    loader: loadPhase10Group,
    meta: {
      id: "chocolatey",
      ecosystem: "chocolatey",
      aliases: ["choco"],
      purlTypes: ["chocolatey", "choco"],
      manifests: ["packages.config", "chocolatey.config"],
      lockfiles: [],
      sbomPurlType: "chocolatey",
      defaultCli: "choco",
      supportedClis: ["choco"],
    },
  },
  {
    groupKey: "phase10",
    loader: loadPhase10Group,
    meta: {
      id: "apt",
      ecosystem: "apt",
      aliases: ["apt-get", "deb", "debian", "ubuntu"],
      purlTypes: ["apt", "deb"],
      manifests: ["Aptfile", "apt-packages.txt"],
      lockfiles: [],
      osvEcosystem: "Debian",
      sbomPurlType: "deb",
      defaultCli: "apt-get",
      supportedClis: ["apt-get", "apt"],
    },
  },
  {
    groupKey: "phase10",
    loader: loadPhase10Group,
    meta: {
      id: "dnf",
      ecosystem: "dnf",
      aliases: ["yum", "rpm", "fedora", "rhel"],
      purlTypes: ["dnf", "rpm"],
      manifests: ["rpms.in.yaml", "dnf-packages.txt"],
      lockfiles: ["rpms.lock.yaml"],
      osvEcosystem: "Red Hat",
      sbomPurlType: "rpm",
      defaultCli: "dnf",
      supportedClis: ["dnf", "yum"],
    },
  },
  {
    groupKey: "phase10",
    loader: loadPhase10Group,
    meta: {
      id: "pacman",
      ecosystem: "pacman",
      aliases: ["aur", "arch", "yay", "paru"],
      purlTypes: ["pacman", "alpm", "aur"],
      manifests: ["PKGBUILD", "aur-packages.txt"],
      lockfiles: [".SRCINFO"],
      osvEcosystem: "Arch Linux",
      sbomPurlType: "alpm",
      defaultCli: "pacman",
      supportedClis: ["pacman", "yay", "paru"],
    },
  },
  {
    groupKey: "phase10",
    loader: loadPhase10Group,
    meta: {
      id: "apk",
      ecosystem: "apk",
      aliases: ["alpine"],
      purlTypes: ["apk"],
      manifests: ["APKBUILD", "apk-packages.txt"],
      lockfiles: [],
      osvEcosystem: "Alpine",
      sbomPurlType: "apk",
      defaultCli: "apk",
      supportedClis: ["apk"],
    },
  },
];
