import fs from "node:fs";
import path from "node:path";
import type { Ecosystem, EngineContext } from "../types.js";
import type { BaseEngine } from "./base.js";
import type { EngineAdapter } from "./declarative.js";

export type EngineGroupLoader = () => Promise<EngineAdapter[]>;

/**
 * Lightweight descriptor registered at startup without loading heavy engine or mutator modules.
 */
function createDescriptorStub(
  meta: Omit<EngineAdapter, "createEngine">,
  groupKey: string,
  loader: EngineGroupLoader,
  registry: EngineRegistry,
): EngineAdapter {
  return {
    ...meta,
    createEngine: () => {
      throw new Error(
        `Adapter '${meta.ecosystem}' is lazy-loaded (${groupKey}). Call 'await engineRegistry.ensureLoaded("${meta.ecosystem}")' first or import via 'engines/index.js'.`,
      );
    },
    __lazyGroup: groupKey,
    __loader: loader,
    __registry: registry,
  } as EngineAdapter & {
    __lazyGroup?: string;
    __loader?: EngineGroupLoader;
    __registry?: EngineRegistry;
  };
}

interface LazyEntry {
  groupKey: string;
  loader: EngineGroupLoader;
}

/**
 * Central extensible EngineAdapter registry powering detection, PURL parsing,
 * native command dispatch, OSV compliance mapping, private registry injection,
 * and on-demand lazy loading of ecosystem engines.
 */
export class EngineRegistry {
  private adapters = new Map<string, EngineAdapter>();
  private aliasIndex = new Map<string, string>();
  private purlIndex = new Map<string, string>();
  private lazyLoaders = new Map<string, LazyEntry>();
  private loadedAdapters = new Set<string>();
  private loadedGroups = new Map<string, Promise<EngineAdapter[]>>();

  /**
   * Registers an eager or fully hydrated EngineAdapter and marks it loaded.
   */
  register(adapter: EngineAdapter): void {
    const key = adapter.ecosystem.toLowerCase();
    this.adapters.set(key, adapter);
    this.loadedAdapters.add(key);
    this.lazyLoaders.delete(key);
    this.indexMetadata(adapter);
  }

  /**
   * Registers a lightweight adapter descriptor with an async module loader.
   * Only metadata (manifests, lockfiles, aliases, OSV/SBOM mappings) is held at startup;
   * actual engine/mutator code is dynamically imported when first activated.
   */
  registerLazy(
    meta: Omit<EngineAdapter, "createEngine">,
    groupKey: string,
    loader: EngineGroupLoader,
  ): void {
    const key = meta.ecosystem.toLowerCase();
    if (this.loadedAdapters.has(key)) return;

    const stub = createDescriptorStub(meta, groupKey, loader, this);
    this.adapters.set(key, stub);
    this.lazyLoaders.set(key, { groupKey, loader });
    this.indexMetadata(stub);
  }

  private indexMetadata(adapter: EngineAdapter): void {
    const key = adapter.ecosystem.toLowerCase();
    this.aliasIndex.set(key, adapter.ecosystem);
    this.purlIndex.set(key, adapter.ecosystem);

    for (const alias of adapter.aliases ?? []) {
      this.aliasIndex.set(alias.toLowerCase(), adapter.ecosystem);
    }
    for (const purlType of adapter.purlTypes ?? []) {
      this.purlIndex.set(purlType.toLowerCase(), adapter.ecosystem);
    }
  }

  unregister(ecosystem: string): boolean {
    const key = ecosystem.toLowerCase();
    const existing = this.adapters.get(key);
    if (!existing) return false;

    this.adapters.delete(key);
    this.loadedAdapters.delete(key);
    this.lazyLoaders.delete(key);
    this.aliasIndex.delete(key);
    this.purlIndex.delete(key);

    for (const alias of existing.aliases ?? []) {
      if (this.aliasIndex.get(alias.toLowerCase()) === existing.ecosystem) {
        this.aliasIndex.delete(alias.toLowerCase());
      }
    }
    for (const purlType of existing.purlTypes ?? []) {
      if (this.purlIndex.get(purlType.toLowerCase()) === existing.ecosystem) {
        this.purlIndex.delete(purlType.toLowerCase());
      }
    }
    return true;
  }

  resolveEcosystem(token: string): Ecosystem | undefined {
    return this.aliasIndex.get(token.trim().toLowerCase());
  }

  resolvePurlType(purlType: string): Ecosystem | undefined {
    return this.purlIndex.get(purlType.trim().toLowerCase());
  }

  getAdapter(ecosystemOrAlias: string): EngineAdapter | undefined {
    const resolved = this.resolveEcosystem(ecosystemOrAlias);
    if (!resolved) return undefined;
    return this.adapters.get(resolved.toLowerCase());
  }

  getAdapters(): EngineAdapter[] {
    return Array.from(this.adapters.values());
  }

  listEcosystems(): Ecosystem[] {
    return this.getAdapters().map((a) => a.ecosystem);
  }

  isSupported(ecosystemOrAlias: string): boolean {
    return this.getAdapter(ecosystemOrAlias) !== undefined;
  }

  isAdapterLoaded(ecosystemOrAlias: string): boolean {
    const resolved = this.resolveEcosystem(ecosystemOrAlias);
    return resolved ? this.loadedAdapters.has(resolved.toLowerCase()) : false;
  }

  getLoadedEcosystems(): Ecosystem[] {
    return Array.from(this.loadedAdapters);
  }

  /**
   * Lazily imports and registers the implementation module for a single ecosystem on demand.
   */
  async ensureLoaded(ecosystemOrAlias: string): Promise<EngineAdapter> {
    const resolved = this.resolveEcosystem(ecosystemOrAlias);
    if (!resolved) {
      throw new Error(
        `Unsupported ecosystem '${ecosystemOrAlias}'. Registered ecosystems: ${this.listEcosystems().join(", ")}`,
      );
    }

    const key = resolved.toLowerCase();
    const lazy = this.lazyLoaders.get(key);
    if (lazy) {
      let groupPromise = this.loadedGroups.get(lazy.groupKey);
      if (!groupPromise) {
        groupPromise = lazy.loader();
        this.loadedGroups.set(lazy.groupKey, groupPromise);
      }
      const loaded = await groupPromise;
      for (const adapter of loaded) {
        this.register(adapter);
      }
    }

    const active = this.adapters.get(key);
    if (!active) {
      throw new Error(`Failed to activate engine adapter for '${ecosystemOrAlias}'.`);
    }
    return active;
  }

  /**
   * Preloads ONLY the adapters corresponding to manifests actually present in `dir` (and parent git root).
   */
  async loadForDirectory(dir: string): Promise<Ecosystem[]> {
    const activated: Ecosystem[] = [];
    const targetDir = path.resolve(dir);

    for (const adapter of this.getAdapters()) {
      let found = false;
      for (const pattern of adapter.manifests) {
        if (!pattern.includes("*") && !pattern.includes("?")) {
          if (fs.existsSync(path.join(targetDir, pattern))) {
            found = true;
            break;
          }
        } else {
          try {
            const entries = fs.readdirSync(targetDir);
            const escaped = pattern
              .replace(/[.+^${}()|[\]\\]/g, "\\$&")
              .replace(/\*/g, ".*")
              .replace(/\?/g, ".");
            if (entries.some((e) => new RegExp(`^${escaped}$`, "i").test(e))) {
              found = true;
              break;
            }
          } catch {
            // ignore unreadable dir
          }
        }
      }
      if (found) {
        await this.ensureLoaded(adapter.ecosystem);
        activated.push(adapter.ecosystem);
      }
    }

    return activated;
  }

  createEngine(ecosystemOrAlias: string, ctx?: EngineContext): BaseEngine {
    const adapter = this.getAdapter(ecosystemOrAlias);
    if (!adapter) {
      throw new Error(
        `Unsupported ecosystem '${ecosystemOrAlias}'. Registered ecosystems: ${this.listEcosystems().join(", ")}`,
      );
    }
    this.loadedAdapters.add(adapter.ecosystem.toLowerCase());
    return adapter.createEngine({ ...ctx, ecosystem: adapter.ecosystem });
  }

  getOsvEcosystem(ecosystem: string): string | undefined {
    return this.getAdapter(ecosystem)?.osvEcosystem;
  }

  getSbomPurlType(ecosystem: string): string {
    const adapter = this.getAdapter(ecosystem);
    return adapter?.sbomPurlType ?? adapter?.purlTypes?.[0] ?? ecosystem;
  }
}

export const engineRegistry = new EngineRegistry();

const loadCoreGroup: EngineGroupLoader = async () =>
  Array.from((await import("./core.js")).CORE_ADAPTERS);

const loadBackendMobileGroup: EngineGroupLoader = async () =>
  Array.from((await import("./backend-mobile.js")).BACKEND_MOBILE_ADAPTERS);

const loadCppJuliaGroup: EngineGroupLoader = async () =>
  Array.from((await import("./cpp-julia.js")).CPP_JULIA_ADAPTERS);

const loadTier2ManifestGroup: EngineGroupLoader = async () =>
  Array.from((await import("./tier2-manifest.js")).TIER2_MANIFEST_ADAPTERS);

const loadLongtailGroup: EngineGroupLoader = async () =>
  Array.from((await import("./longtail.js")).LONGTAIL_ADAPTERS);

const loadPhase6Group: EngineGroupLoader = async () =>
  Array.from((await import("./phase6.js")).PHASE6_ADAPTERS);

const loadPhase7Group: EngineGroupLoader = async () =>
  Array.from((await import("./phase7.js")).PHASE7_ADAPTERS);

const loadPhase8Group: EngineGroupLoader = async () =>
  Array.from((await import("./phase8.js")).PHASE8_ADAPTERS);

const loadPhase9Group: EngineGroupLoader = async () =>
  Array.from((await import("./phase9.js")).PHASE9_ADAPTERS);

const loadPhase10Group: EngineGroupLoader = async () =>
  Array.from((await import("./phase10.js")).PHASE10_ADAPTERS);

// Lightweight descriptors registered immediately (0 heavy module imports at CLI startup)
const LAZY_DESCRIPTORS: Array<{
  meta: Omit<EngineAdapter, "createEngine">;
  groupKey: string;
  loader: EngineGroupLoader;
}> = [
  // Core (Group: core)
  {
    groupKey: "core",
    loader: loadCoreGroup,
    meta: {
      id: "node",
      ecosystem: "npm",
      aliases: ["node"],
      purlTypes: ["npm"],
      manifests: ["package.json"],
      lockfiles: ["pnpm-lock.yaml", "bun.lockb", "bun.lock", "yarn.lock", "package-lock.json"],
      osvEcosystem: "npm",
      sbomPurlType: "npm",
      defaultCli: "npm",
      supportedClis: ["pnpm", "bun", "yarn", "npm", "deno"],
      resolveScriptCommand: (script) => ["npm", ["run", script]],
      injectRegistryEnv: (e, env) => {
        env.NPM_CONFIG_REGISTRY = e.url;
        env.npm_config_registry = e.url;
        if (e.caFile) env.NPM_CONFIG_CAFILE = e.caFile;
      },
      injectRegistryFlags: (e, args) => {
        if (!args.includes("--registry")) args.push("--registry", e.url);
      },
      injectSandboxFlags: (_command, args) => {
        const modified = [...args];
        if (!modified.includes("--ignore-scripts")) modified.push("--ignore-scripts");
        return modified;
      },
      resolveEphemeralCommand: (spec, trailingArgs, commandExists) => {
        const base = spec.namespace ? `${spec.namespace}/${spec.name}` : spec.name;
        const fullPkg = spec.version ? `${base}@${spec.version}` : base;
        if (commandExists("bun")) return { command: "bunx", args: [fullPkg, ...trailingArgs] };
        return { command: "npx", args: ["--yes", fullPkg, ...trailingArgs] };
      },
    },
  },
  {
    groupKey: "core",
    loader: loadCoreGroup,
    meta: {
      id: "deno",
      ecosystem: "jsr",
      aliases: ["deno"],
      purlTypes: ["jsr"],
      manifests: ["deno.json", "deno.jsonc"],
      lockfiles: ["deno.lock"],
      osvEcosystem: "npm",
      sbomPurlType: "jsr",
      defaultCli: "deno",
      supportedClis: ["deno", "pnpm", "bun", "npm", "yarn"],
      resolveScriptCommand: (script) => ["deno", ["task", script]],
      injectSandboxFlags: (command, args) => {
        if (command !== "deno") {
          const modified = [...args];
          if (!modified.includes("--ignore-scripts")) modified.push("--ignore-scripts");
          return modified;
        }
        return args;
      },
      resolveEphemeralCommand: (spec, trailingArgs, commandExists) => {
        const base = spec.namespace ? `${spec.namespace}/${spec.name}` : spec.name;
        const fullPkg = spec.version ? `${base}@${spec.version}` : base;
        if (commandExists("deno")) {
          return { command: "deno", args: ["run", `jsr:${fullPkg}`, ...trailingArgs] };
        }
        return { command: "npx", args: ["--yes", "jsr", "run", fullPkg, ...trailingArgs] };
      },
    },
  },
  {
    groupKey: "core",
    loader: loadCoreGroup,
    meta: {
      id: "python",
      ecosystem: "pypi",
      aliases: ["python", "pip", "pipenv", "uv", "poetry"],
      purlTypes: ["pypi"],
      manifests: ["pyproject.toml", "requirements.txt", "Pipfile", "setup.py"],
      lockfiles: ["uv.lock", "poetry.lock", "Pipfile.lock"],
      osvEcosystem: "PyPI",
      sbomPurlType: "pypi",
      defaultCli: "uv",
      supportedClis: ["uv", "poetry", "pipenv", "pip"],
      resolveScriptCommand: (script) => ["python", ["-m", script]],
      injectRegistryEnv: (e, env) => {
        env.UV_INDEX_URL = e.url;
        env.PIP_INDEX_URL = e.url;
        if (e.trustedHost) env.PIP_TRUSTED_HOST = e.trustedHost;
      },
      injectRegistryFlags: (e, args) => {
        if (!args.includes("--index-url")) args.push("--index-url", e.url);
      },
      injectSandboxFlags: (command, args) => {
        if (command === "pip" && !args.includes("--no-build-isolation")) {
          return [...args, "--no-build-isolation"];
        }
        return args;
      },
    },
  },
  {
    groupKey: "core",
    loader: loadCoreGroup,
    meta: {
      id: "conda",
      ecosystem: "conda",
      aliases: ["anaconda", "mamba", "micromamba"],
      purlTypes: ["conda"],
      manifests: ["environment.yml", "environment.yaml"],
      lockfiles: ["conda-lock.yml"],
      osvEcosystem: undefined,
      sbomPurlType: "conda",
      defaultCli: "conda",
      supportedClis: ["mamba", "micromamba", "conda"],
      resolveScriptCommand: (script) => [
        "conda",
        ["run", "--no-capture-output", "python", "-m", script],
      ],
      injectRegistryEnv: (e, env) => {
        env.CONDA_CHANNELS = e.url;
      },
      resolveEphemeralCommand: (spec, trailingArgs, commandExists) => {
        const runner = commandExists("mamba") ? "mamba" : commandExists("conda") ? "conda" : null;
        if (!runner) return null;
        return { command: runner, args: ["run", spec.name, ...trailingArgs] };
      },
    },
  },
  {
    groupKey: "core",
    loader: loadCoreGroup,
    meta: {
      id: "rust",
      ecosystem: "cargo",
      aliases: ["rust"],
      purlTypes: ["cargo"],
      manifests: ["Cargo.toml"],
      lockfiles: ["Cargo.lock"],
      osvEcosystem: "crates.io",
      sbomPurlType: "cargo",
      defaultCli: "rust",
      supportedClis: ["cargo"],
      resolveScriptCommand: (script) => {
        if (script === "dev" || script === "start") return ["cargo", ["run"]];
        if (script === "test") return ["cargo", ["test"]];
        return ["cargo", [script]];
      },
      injectRegistryEnv: (e, env) => {
        env.CARGO_REGISTRIES_CRATES_IO_INDEX = e.url;
      },
    },
  },
  {
    groupKey: "core",
    loader: loadCoreGroup,
    meta: {
      id: "go",
      ecosystem: "go",
      aliases: ["golang"],
      purlTypes: ["golang", "go"],
      manifests: ["go.mod"],
      lockfiles: ["go.sum"],
      osvEcosystem: "Go",
      sbomPurlType: "golang",
      defaultCli: "go",
      supportedClis: ["go"],
      resolveScriptCommand: (script) => {
        if (script === "dev" || script === "start") return ["go", ["run", "."]];
        if (script === "test") return ["go", ["test", "./..."]];
        return ["go", [script]];
      },
      injectRegistryEnv: (e, env) => {
        env.GOPROXY = e.url;
      },
      resolveEphemeralCommand: (spec, trailingArgs) => {
        const target = spec.version ? `${spec.name}@${spec.version}` : `${spec.name}@latest`;
        return { command: "go", args: ["run", target, ...trailingArgs] };
      },
    },
  },
  // Phase 2 Backend & Mobile
  {
    groupKey: "backend-mobile",
    loader: loadBackendMobileGroup,
    meta: {
      id: "dotnet",
      ecosystem: "nuget",
      aliases: ["dotnet", "csharp", "paket"],
      purlTypes: ["nuget"],
      manifests: ["*.csproj", "*.fsproj", "*.vbproj", "paket.dependencies"],
      lockfiles: ["packages.lock.json", "paket.lock"],
      osvEcosystem: "NuGet",
      sbomPurlType: "nuget",
      defaultCli: "dotnet",
      supportedClis: ["dotnet", "paket"],
    },
  },
  {
    groupKey: "backend-mobile",
    loader: loadBackendMobileGroup,
    meta: {
      id: "composer",
      ecosystem: "composer",
      aliases: ["php", "packagist", "pear"],
      purlTypes: ["composer"],
      manifests: ["composer.json", "package.xml"],
      lockfiles: ["composer.lock"],
      osvEcosystem: "Packagist",
      sbomPurlType: "composer",
      defaultCli: "composer",
      supportedClis: ["composer", "pear"],
    },
  },
  {
    groupKey: "backend-mobile",
    loader: loadBackendMobileGroup,
    meta: {
      id: "bundler",
      ecosystem: "gem",
      aliases: ["ruby", "bundler", "rubygems"],
      purlTypes: ["gem"],
      manifests: ["Gemfile", "*.gemspec"],
      lockfiles: ["Gemfile.lock"],
      osvEcosystem: "RubyGems",
      sbomPurlType: "gem",
      defaultCli: "bundle",
      supportedClis: ["bundle", "gem"],
    },
  },
  {
    groupKey: "backend-mobile",
    loader: loadBackendMobileGroup,
    meta: {
      id: "pub",
      ecosystem: "pub",
      aliases: ["dart", "flutter"],
      purlTypes: ["pub"],
      manifests: ["pubspec.yaml"],
      lockfiles: ["pubspec.lock"],
      osvEcosystem: "Pub",
      sbomPurlType: "pub",
      defaultCli: "dart",
      supportedClis: ["dart", "flutter"],
    },
  },
  // Phase 3 C/C++ & Julia
  {
    groupKey: "cpp-julia",
    loader: loadCppJuliaGroup,
    meta: {
      id: "conan",
      ecosystem: "conan",
      aliases: ["cpp", "c++"],
      purlTypes: ["conan"],
      manifests: ["conanfile.txt", "conanfile.py"],
      lockfiles: ["conan.lock"],
      osvEcosystem: "ConanCenter",
      sbomPurlType: "conan",
      defaultCli: "conan",
      supportedClis: ["conan"],
    },
  },
  {
    groupKey: "cpp-julia",
    loader: loadCppJuliaGroup,
    meta: {
      id: "vcpkg",
      ecosystem: "vcpkg",
      aliases: [],
      purlTypes: ["vcpkg"],
      manifests: ["vcpkg.json", "vcpkg-configuration.json"],
      lockfiles: ["vcpkg-configuration.json"],
      sbomPurlType: "vcpkg",
      defaultCli: "vcpkg",
      supportedClis: ["vcpkg"],
    },
  },
  {
    groupKey: "cpp-julia",
    loader: loadCppJuliaGroup,
    meta: {
      id: "meson",
      ecosystem: "meson",
      aliases: ["wrap", "wrapdb"],
      purlTypes: ["meson", "wrap"],
      manifests: ["meson.build"],
      lockfiles: [],
      sbomPurlType: "meson",
      defaultCli: "meson",
      supportedClis: ["meson"],
    },
  },
  {
    groupKey: "cpp-julia",
    loader: loadCppJuliaGroup,
    meta: {
      id: "julia",
      ecosystem: "julia",
      aliases: ["pkg.jl", "pkgjl"],
      purlTypes: ["julia"],
      manifests: ["Project.toml"],
      lockfiles: ["Manifest.toml"],
      sbomPurlType: "julia",
      defaultCli: "julia",
      supportedClis: ["julia"],
    },
  },
  // Phase 4 Tier 2 Manifest-Rewriting
  {
    groupKey: "tier2-manifest",
    loader: loadTier2ManifestGroup,
    meta: {
      id: "maven",
      ecosystem: "maven",
      aliases: ["mvn", "java", "jvm", "ivy"],
      purlTypes: ["maven"],
      manifests: ["pom.xml", "ivy.xml"],
      lockfiles: [],
      osvEcosystem: "Maven",
      sbomPurlType: "maven",
      defaultCli: "mvn",
      supportedClis: ["mvn", "ant"],
    },
  },
  {
    groupKey: "tier2-manifest",
    loader: loadTier2ManifestGroup,
    meta: {
      id: "gradle",
      ecosystem: "gradle",
      aliases: ["kts", "kotlin"],
      purlTypes: ["gradle"],
      manifests: ["build.gradle.kts", "build.gradle", "gradle/libs.versions.toml"],
      lockfiles: ["gradle.lockfile"],
      osvEcosystem: "Maven",
      sbomPurlType: "maven",
      defaultCli: "gradle",
      supportedClis: ["gradle"],
    },
  },
  {
    groupKey: "tier2-manifest",
    loader: loadTier2ManifestGroup,
    meta: {
      id: "sbt",
      ecosystem: "sbt",
      aliases: ["scala"],
      purlTypes: ["sbt"],
      manifests: ["build.sbt"],
      lockfiles: [],
      osvEcosystem: "Maven",
      sbomPurlType: "maven",
      defaultCli: "sbt",
      supportedClis: ["sbt"],
    },
  },
  {
    groupKey: "tier2-manifest",
    loader: loadTier2ManifestGroup,
    meta: {
      id: "mix",
      ecosystem: "hex",
      aliases: ["elixir", "mix"],
      purlTypes: ["hex"],
      manifests: ["mix.exs"],
      lockfiles: ["mix.lock"],
      osvEcosystem: "Hex",
      sbomPurlType: "hex",
      defaultCli: "mix",
      supportedClis: ["mix"],
    },
  },
  {
    groupKey: "tier2-manifest",
    loader: loadTier2ManifestGroup,
    meta: {
      id: "rebar3",
      ecosystem: "rebar3",
      aliases: ["erlang", "rebar"],
      purlTypes: ["rebar3"],
      manifests: ["rebar.config"],
      lockfiles: ["rebar.lock"],
      osvEcosystem: "Hex",
      sbomPurlType: "hex",
      defaultCli: "rebar3",
      supportedClis: ["rebar3"],
    },
  },
  {
    groupKey: "tier2-manifest",
    loader: loadTier2ManifestGroup,
    meta: {
      id: "swift",
      ecosystem: "swift",
      aliases: ["spm", "swiftpm"],
      purlTypes: ["swift"],
      manifests: ["Package.swift"],
      lockfiles: ["Package.resolved"],
      osvEcosystem: "SwiftURL",
      sbomPurlType: "swift",
      defaultCli: "swift",
      supportedClis: ["swift"],
    },
  },
  {
    groupKey: "tier2-manifest",
    loader: loadTier2ManifestGroup,
    meta: {
      id: "cocoapods",
      ecosystem: "cocoapods",
      aliases: ["pod", "pods"],
      purlTypes: ["cocoapods"],
      manifests: ["Podfile", "*.podspec"],
      lockfiles: ["Podfile.lock"],
      sbomPurlType: "cocoapods",
      defaultCli: "pod",
      supportedClis: ["pod"],
    },
  },
  {
    groupKey: "tier2-manifest",
    loader: loadTier2ManifestGroup,
    meta: {
      id: "carthage",
      ecosystem: "carthage",
      aliases: [],
      purlTypes: ["carthage"],
      manifests: ["Cartfile"],
      lockfiles: ["Cartfile.resolved"],
      sbomPurlType: "github",
      defaultCli: "carthage",
      supportedClis: ["carthage"],
    },
  },
  // Phase 5 Long-Tail Scripting
  {
    groupKey: "longtail",
    loader: loadLongtailGroup,
    meta: {
      id: "hackage",
      ecosystem: "hackage",
      aliases: ["haskell", "cabal", "stack"],
      purlTypes: ["hackage"],
      manifests: ["*.cabal", "package.yaml"],
      lockfiles: ["cabal.project.freeze", "stack.yaml.lock"],
      osvEcosystem: "Hackage",
      sbomPurlType: "hackage",
      defaultCli: "cabal",
      supportedClis: ["cabal", "stack"],
    },
  },
  {
    groupKey: "longtail",
    loader: loadLongtailGroup,
    meta: {
      id: "cran",
      ecosystem: "cran",
      aliases: ["r", "pak", "renv"],
      purlTypes: ["cran"],
      manifests: ["DESCRIPTION", "renv.lock"],
      lockfiles: ["renv.lock"],
      osvEcosystem: "CRAN",
      sbomPurlType: "cran",
      defaultCli: "Rscript",
      supportedClis: ["Rscript"],
    },
  },
  {
    groupKey: "longtail",
    loader: loadLongtailGroup,
    meta: {
      id: "cpan",
      ecosystem: "cpan",
      aliases: ["perl", "cpanm", "ppm"],
      purlTypes: ["cpan"],
      manifests: ["cpanfile", "Makefile.PL"],
      lockfiles: ["cpanfile.snapshot"],
      sbomPurlType: "cpan",
      defaultCli: "cpanm",
      supportedClis: ["cpanm", "cpan", "ppm"],
    },
  },
  {
    groupKey: "longtail",
    loader: loadLongtailGroup,
    meta: {
      id: "luarocks",
      ecosystem: "luarocks",
      aliases: ["lua"],
      purlTypes: ["luarocks"],
      manifests: ["*.rockspec"],
      lockfiles: [],
      sbomPurlType: "luarocks",
      defaultCli: "luarocks",
      supportedClis: ["luarocks"],
    },
  },
  // Phase 6 Registry Extensions, Editor Marketplaces, Android/Data & Expo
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
  // Phase 7 Remaining Languages & Compilers
  {
    groupKey: "phase7",
    loader: loadPhase7Group,
    meta: {
      id: "nimble",
      ecosystem: "nimble",
      aliases: ["nim"],
      purlTypes: ["nimble"],
      manifests: ["*.nimble"],
      lockfiles: ["nimble.lock"],
      sbomPurlType: "nimble",
      defaultCli: "nimble",
      supportedClis: ["nimble"],
    },
  },
  {
    groupKey: "phase7",
    loader: loadPhase7Group,
    meta: {
      id: "opam",
      ecosystem: "opam",
      aliases: ["ocaml", "dune"],
      purlTypes: ["opam"],
      manifests: ["*.opam", "dune-project"],
      lockfiles: ["*.opam.locked"],
      sbomPurlType: "opam",
      defaultCli: "opam",
      supportedClis: ["opam", "dune"],
      injectRegistryEnv: (e, env) => {
        env.OPAMREPO = e.url;
      },
    },
  },
  {
    groupKey: "phase7",
    loader: loadPhase7Group,
    meta: {
      id: "dub",
      ecosystem: "dub",
      aliases: ["d", "dlang"],
      purlTypes: ["dub"],
      manifests: ["dub.json", "dub.sdl"],
      lockfiles: ["dub.selections.json"],
      sbomPurlType: "dub",
      defaultCli: "dub",
      supportedClis: ["dub"],
      injectRegistryEnv: (e, env) => {
        env.DUB_REGISTRY = e.url;
      },
    },
  },
  {
    groupKey: "phase7",
    loader: loadPhase7Group,
    meta: {
      id: "shards",
      ecosystem: "shards",
      aliases: ["crystal", "shardbox"],
      purlTypes: ["shards"],
      manifests: ["shard.yml"],
      lockfiles: ["shard.lock"],
      sbomPurlType: "shards",
      defaultCli: "shards",
      supportedClis: ["shards"],
    },
  },
  {
    groupKey: "phase7",
    loader: loadPhase7Group,
    meta: {
      id: "haxelib",
      ecosystem: "haxelib",
      aliases: ["haxe"],
      purlTypes: ["haxelib"],
      manifests: ["haxelib.json"],
      lockfiles: [".haxelib"],
      sbomPurlType: "haxelib",
      defaultCli: "haxelib",
      supportedClis: ["haxelib"],
    },
  },
  {
    groupKey: "phase7",
    loader: loadPhase7Group,
    meta: {
      id: "fpm",
      ecosystem: "fpm",
      aliases: ["fortran"],
      purlTypes: ["fpm"],
      manifests: ["fpm.toml"],
      lockfiles: ["fpm.lock"],
      sbomPurlType: "fpm",
      defaultCli: "fpm",
      supportedClis: ["fpm"],
    },
  },
  {
    groupKey: "phase7",
    loader: loadPhase7Group,
    meta: {
      id: "zig",
      ecosystem: "zig",
      aliases: ["zon", "zigpkg"],
      purlTypes: ["zig"],
      manifests: ["build.zig.zon"],
      lockfiles: [],
      sbomPurlType: "zig",
      defaultCli: "zig",
      supportedClis: ["zig"],
    },
  },
  {
    groupKey: "phase7",
    loader: loadPhase7Group,
    meta: {
      id: "clojars",
      ecosystem: "clojars",
      aliases: ["clojure", "lein", "edn"],
      purlTypes: ["clojars"],
      manifests: ["deps.edn", "project.clj"],
      lockfiles: [],
      osvEcosystem: "Maven",
      sbomPurlType: "clojars",
      defaultCli: "clojure",
      supportedClis: ["clojure", "lein"],
    },
  },
  {
    groupKey: "phase7",
    loader: loadPhase7Group,
    meta: {
      id: "elm",
      ecosystem: "elm",
      aliases: ["elm-lang"],
      purlTypes: ["elm"],
      manifests: ["elm.json"],
      lockfiles: [],
      sbomPurlType: "elm",
      defaultCli: "elm",
      supportedClis: ["elm"],
    },
  },
  {
    groupKey: "phase7",
    loader: loadPhase7Group,
    meta: {
      id: "pursuit",
      ecosystem: "pursuit",
      aliases: ["spago", "purescript"],
      purlTypes: ["pursuit", "spago"],
      manifests: ["spago.yaml", "spago.dhall"],
      lockfiles: ["spago.lock"],
      sbomPurlType: "pursuit",
      defaultCli: "spago",
      supportedClis: ["spago"],
    },
  },
  // Phase 8 Containers, Cloud / IaC / DevOps & Game Engines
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
  // Phase 9 Reproducible & Declarative Build Systems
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
  // Phase 10 OS & System Package Managers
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

for (const item of LAZY_DESCRIPTORS) {
  engineRegistry.registerLazy(item.meta, item.groupKey, item.loader);
}

/** Ensures a PackageSpec target cleanly detects its first existing manifest file in cwd if missing. */
export function resolveEcosystemLockContext(ecosystem: Ecosystem, cwd: string): EngineContext {
  const adapter = engineRegistry.getAdapter(ecosystem);
  if (!adapter) return { cwd, ecosystem };

  let manifest: string | undefined;
  let lockfile: string | undefined;

  for (const m of adapter.manifests) {
    if (!m.includes("*") && !m.includes("?") && fs.existsSync(`${cwd}/${m}`)) {
      manifest = m;
      break;
    }
  }
  for (const l of adapter.lockfiles) {
    if (fs.existsSync(`${cwd}/${l}`)) {
      lockfile = l;
      break;
    }
  }

  return { cwd, ecosystem: adapter.ecosystem, manifest, lockfile };
}
