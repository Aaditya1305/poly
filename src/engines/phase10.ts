import type { EngineContext } from "../types.js";
import { defineDeclarativeAdapter, type EngineAdapter } from "./declarative.js";
import { applyManifestTransform } from "./mutators/file-helpers.js";
import {
  mutateApkManifest,
  mutateAptfile,
  mutateBrewfile,
  mutateChocolateyConfig,
  mutateDnfPackages,
  mutatePacmanManifest,
  mutatePortfile,
  mutateScoopfileJson,
  mutateWingetManifest,
} from "./mutators/phase10.js";

function cleanVer(version?: string): string | undefined {
  return version?.replace(/^[~^>=<\s]+/, "").trim() || undefined;
}

function getDnfCli(ctx?: EngineContext): string {
  return ctx?.preferredCli === "yum" ? "yum" : "dnf";
}

function getPacmanCli(ctx?: EngineContext): string {
  if (
    ctx?.preferredCli === "yay" ||
    ctx?.preferredCli === "paru" ||
    ctx?.preferredCli === "pacman"
  ) {
    return ctx.preferredCli;
  }
  return "pacman";
}

/** macOS / Cross-platform — Homebrew (`Brewfile`, formulae & casks) */
export const homebrewAdapter: EngineAdapter = defineDeclarativeAdapter({
  id: "homebrew",
  ecosystem: "homebrew",
  aliases: ["brew", "cask"],
  purlTypes: ["homebrew", "brew"],
  manifests: ["Brewfile"],
  lockfiles: ["Brewfile.lock.json"],
  sbomPurlType: "brew",
  supportedClis: ["brew"],
  commands: {
    command: "brew",
    mutateAdd: (pkg, cwd, ctx) =>
      applyManifestTransform(cwd, [ctx?.manifest ?? "", "Brewfile"], (content) =>
        mutateBrewfile(content, "add", pkg),
      ),
    mutateRemove: (pkg, cwd, ctx) =>
      applyManifestTransform(cwd, [ctx?.manifest ?? "", "Brewfile"], (content) =>
        mutateBrewfile(content, "remove", pkg),
      ),
    add: (pkg) =>
      pkg.isDev || pkg.namespace?.replace(/^@/, "") === "cask"
        ? ["install", "--cask", pkg.name]
        : ["install", pkg.name],
    remove: (pkg) => ["uninstall", pkg.name],
    install: () => ["bundle", "install", "--file=Brewfile"],
    update: (pkg) => (pkg?.name ? ["upgrade", pkg.name] : ["upgrade"]),
  },
  injectRegistryEnv: (endpoint, env) => {
    env.HOMEBREW_BOTTLE_DOMAIN = endpoint.url;
  },
});

/** macOS — MacPorts (`Portfile`, `ports.macports.org`) */
export const macportsAdapter: EngineAdapter = defineDeclarativeAdapter({
  id: "macports",
  ecosystem: "macports",
  aliases: ["port", "ports"],
  purlTypes: ["macports"],
  manifests: ["Portfile"],
  lockfiles: [],
  sbomPurlType: "macports",
  supportedClis: ["port"],
  commands: {
    command: "port",
    mutateAdd: (pkg, cwd, ctx) =>
      applyManifestTransform(cwd, [ctx?.manifest ?? "", "Portfile"], (content) =>
        mutatePortfile(content, "add", pkg),
      ),
    mutateRemove: (pkg, cwd, ctx) =>
      applyManifestTransform(cwd, [ctx?.manifest ?? "", "Portfile"], (content) =>
        mutatePortfile(content, "remove", pkg),
      ),
    add: (pkg) => ["install", pkg.name],
    remove: (pkg) => ["uninstall", pkg.name],
    install: () => ["install", "depends:all"],
    update: (pkg) => (pkg?.name ? ["upgrade", pkg.name] : ["selfupdate"]),
  },
});

/** Windows — Scoop (`scoopfile.json` & buckets) */
export const scoopAdapter: EngineAdapter = defineDeclarativeAdapter({
  id: "scoop",
  ecosystem: "scoop",
  aliases: ["scoopfile"],
  purlTypes: ["scoop"],
  manifests: ["scoopfile.json"],
  lockfiles: [],
  sbomPurlType: "scoop",
  supportedClis: ["scoop"],
  commands: {
    command: "scoop",
    mutateAdd: (pkg, cwd, ctx) =>
      applyManifestTransform(cwd, [ctx?.manifest ?? "", "scoopfile.json"], (content) =>
        mutateScoopfileJson(content, "add", pkg),
      ),
    mutateRemove: (pkg, cwd, ctx) =>
      applyManifestTransform(cwd, [ctx?.manifest ?? "", "scoopfile.json"], (content) =>
        mutateScoopfileJson(content, "remove", pkg),
      ),
    add: (pkg) => {
      const ver = cleanVer(pkg.version);
      return ["install", ver ? `${pkg.name}@${ver}` : pkg.name];
    },
    remove: (pkg) => ["uninstall", pkg.name],
    install: () => ["import", "scoopfile.json"],
    update: (pkg) => (pkg?.name ? ["update", pkg.name] : ["update", "*"]),
  },
});

/** Windows — Winget (`packages.winget`, `winget.yaml`) */
export const wingetAdapter: EngineAdapter = defineDeclarativeAdapter({
  id: "winget",
  ecosystem: "winget",
  aliases: ["windows-package-manager"],
  purlTypes: ["winget"],
  manifests: ["packages.winget", "winget.yaml", "configuration.dsc.yaml"],
  lockfiles: [],
  sbomPurlType: "winget",
  supportedClis: ["winget"],
  commands: {
    command: "winget",
    mutateAdd: (pkg, cwd, ctx) =>
      applyManifestTransform(
        cwd,
        [ctx?.manifest ?? "", "packages.winget", "winget.yaml"],
        (content) => mutateWingetManifest(content, "add", pkg),
      ),
    mutateRemove: (pkg, cwd, ctx) =>
      applyManifestTransform(
        cwd,
        [ctx?.manifest ?? "", "packages.winget", "winget.yaml"],
        (content) => mutateWingetManifest(content, "remove", pkg),
      ),
    add: (pkg) => {
      const ver = cleanVer(pkg.version);
      const args = ["install", "--id", pkg.name, "--exact", "--accept-package-agreements"];
      if (ver) args.push("--version", ver);
      return args;
    },
    remove: (pkg) => ["uninstall", "--id", pkg.name, "--exact"],
    install: (ctx) => ["import", "-i", ctx?.manifest ?? "packages.winget"],
    update: (pkg) => (pkg?.name ? ["upgrade", "--id", pkg.name, "--exact"] : ["upgrade", "--all"]),
  },
});

/** Windows — Chocolatey (`packages.config`, `community.chocolatey.org`) */
export const chocolateyAdapter: EngineAdapter = defineDeclarativeAdapter({
  id: "chocolatey",
  ecosystem: "chocolatey",
  aliases: ["choco"],
  purlTypes: ["chocolatey", "choco"],
  manifests: ["packages.config", "chocolatey.config"],
  lockfiles: [],
  sbomPurlType: "chocolatey",
  supportedClis: ["choco"],
  commands: {
    command: "choco",
    mutateAdd: (pkg, cwd, ctx) =>
      applyManifestTransform(
        cwd,
        [ctx?.manifest ?? "", "packages.config", "chocolatey.config"],
        (content) => mutateChocolateyConfig(content, "add", pkg),
      ),
    mutateRemove: (pkg, cwd, ctx) =>
      applyManifestTransform(
        cwd,
        [ctx?.manifest ?? "", "packages.config", "chocolatey.config"],
        (content) => mutateChocolateyConfig(content, "remove", pkg),
      ),
    add: (pkg) => {
      const ver = cleanVer(pkg.version);
      const args = ["install", pkg.name, "-y"];
      if (ver) args.push("--version", ver);
      return args;
    },
    remove: (pkg) => ["uninstall", pkg.name, "-y"],
    install: (ctx) => ["install", ctx?.manifest ?? "packages.config", "-y"],
    update: (pkg) => (pkg?.name ? ["upgrade", pkg.name, "-y"] : ["upgrade", "all", "-y"]),
  },
});

/** Linux (Debian/Ubuntu) — APT (`Aptfile`, OSV `Debian`) */
export const aptAdapter: EngineAdapter = defineDeclarativeAdapter({
  id: "apt",
  ecosystem: "apt",
  aliases: ["apt-get", "deb", "debian", "ubuntu"],
  purlTypes: ["apt", "deb"],
  manifests: ["Aptfile", "apt-packages.txt"],
  lockfiles: [],
  osvEcosystem: "Debian",
  sbomPurlType: "deb",
  supportedClis: ["apt-get", "apt"],
  commands: {
    command: (ctx) => ctx?.preferredCli ?? "apt-get",
    mutateAdd: (pkg, cwd, ctx) =>
      applyManifestTransform(cwd, [ctx?.manifest ?? "", "Aptfile", "apt-packages.txt"], (content) =>
        mutateAptfile(content, "add", pkg),
      ),
    mutateRemove: (pkg, cwd, ctx) =>
      applyManifestTransform(cwd, [ctx?.manifest ?? "", "Aptfile", "apt-packages.txt"], (content) =>
        mutateAptfile(content, "remove", pkg),
      ),
    add: (pkg) => {
      const ver = cleanVer(pkg.version);
      return ["install", "-y", ver ? `${pkg.name}=${ver}` : pkg.name];
    },
    remove: (pkg) => ["remove", "-y", pkg.name],
    install: () => ["update"],
    update: () => ["upgrade", "-y"],
  },
});

/** Linux (Fedora/RHEL) — DNF / YUM (`rpms.in.yaml`, `dnf-packages.txt`) */
export const dnfAdapter: EngineAdapter = defineDeclarativeAdapter({
  id: "dnf",
  ecosystem: "dnf",
  aliases: ["yum", "rpm", "fedora", "rhel"],
  purlTypes: ["dnf", "rpm"],
  manifests: ["rpms.in.yaml", "dnf-packages.txt"],
  lockfiles: ["rpms.lock.yaml"],
  osvEcosystem: "Red Hat",
  sbomPurlType: "rpm",
  supportedClis: ["dnf", "yum"],
  commands: {
    command: getDnfCli,
    mutateAdd: (pkg, cwd, ctx) =>
      applyManifestTransform(
        cwd,
        [ctx?.manifest ?? "", "rpms.in.yaml", "dnf-packages.txt"],
        (content, full) => mutateDnfPackages(content, "add", pkg, full),
      ),
    mutateRemove: (pkg, cwd, ctx) =>
      applyManifestTransform(
        cwd,
        [ctx?.manifest ?? "", "rpms.in.yaml", "dnf-packages.txt"],
        (content, full) => mutateDnfPackages(content, "remove", pkg, full),
      ),
    add: (pkg) => {
      const ver = cleanVer(pkg.version);
      return ["install", "-y", ver ? `${pkg.name}-${ver}` : pkg.name];
    },
    remove: (pkg) => ["remove", "-y", pkg.name],
    install: () => ["makecache"],
    update: (pkg) => (pkg?.name ? ["upgrade", "-y", pkg.name] : ["upgrade", "-y"]),
  },
});

/** Linux (Arch) — Pacman / AUR (`PKGBUILD`, `aur-packages.txt`, `aur.archlinux.org`) */
export const pacmanAdapter: EngineAdapter = defineDeclarativeAdapter({
  id: "pacman",
  ecosystem: "pacman",
  aliases: ["aur", "arch", "yay", "paru"],
  purlTypes: ["pacman", "alpm", "aur"],
  manifests: ["PKGBUILD", "aur-packages.txt"],
  lockfiles: [".SRCINFO"],
  osvEcosystem: "Arch Linux",
  sbomPurlType: "alpm",
  supportedClis: ["pacman", "yay", "paru"],
  commands: {
    command: getPacmanCli,
    mutateAdd: (pkg, cwd, ctx) =>
      applyManifestTransform(
        cwd,
        [ctx?.manifest ?? "", "PKGBUILD", "aur-packages.txt"],
        (content, full) => mutatePacmanManifest(content, "add", pkg, full),
      ),
    mutateRemove: (pkg, cwd, ctx) =>
      applyManifestTransform(
        cwd,
        [ctx?.manifest ?? "", "PKGBUILD", "aur-packages.txt"],
        (content, full) => mutatePacmanManifest(content, "remove", pkg, full),
      ),
    add: (pkg) => ["-S", "--noconfirm", pkg.name],
    remove: (pkg) => ["-Rns", "--noconfirm", pkg.name],
    install: () => ["-Sy"],
    update: () => ["-Syu", "--noconfirm"],
  },
});

/** Linux (Alpine) — APK (`APKBUILD`, `apk-packages.txt`, OSV `Alpine`) */
export const apkAdapter: EngineAdapter = defineDeclarativeAdapter({
  id: "apk",
  ecosystem: "apk",
  aliases: ["alpine"],
  purlTypes: ["apk"],
  manifests: ["APKBUILD", "apk-packages.txt"],
  lockfiles: [],
  osvEcosystem: "Alpine",
  sbomPurlType: "apk",
  supportedClis: ["apk"],
  commands: {
    command: "apk",
    mutateAdd: (pkg, cwd, ctx) =>
      applyManifestTransform(
        cwd,
        [ctx?.manifest ?? "", "APKBUILD", "apk-packages.txt"],
        (content, full) => mutateApkManifest(content, "add", pkg, full),
      ),
    mutateRemove: (pkg, cwd, ctx) =>
      applyManifestTransform(
        cwd,
        [ctx?.manifest ?? "", "APKBUILD", "apk-packages.txt"],
        (content, full) => mutateApkManifest(content, "remove", pkg, full),
      ),
    add: (pkg) => {
      const ver = cleanVer(pkg.version);
      return ["add", "--no-cache", ver ? `${pkg.name}=${ver}` : pkg.name];
    },
    remove: (pkg) => ["del", pkg.name],
    install: () => ["update"],
    update: () => ["upgrade", "--no-cache"],
  },
});

export const PHASE10_ADAPTERS: readonly EngineAdapter[] = [
  homebrewAdapter,
  macportsAdapter,
  scoopAdapter,
  wingetAdapter,
  chocolateyAdapter,
  aptAdapter,
  dnfAdapter,
  pacmanAdapter,
  apkAdapter,
];
