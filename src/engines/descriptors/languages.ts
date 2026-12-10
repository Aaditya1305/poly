import type { EngineAdapter } from "../declarative.js";
import type { EngineGroupLoader } from "../registry.js";

export interface LazyEngineDescriptor {
  meta: Omit<EngineAdapter, "createEngine">;
  groupKey: string;
  loader: EngineGroupLoader;
}

const loadCoreGroup: EngineGroupLoader = async () =>
  Array.from((await import("../core.js")).CORE_ADAPTERS);

const loadBackendMobileGroup: EngineGroupLoader = async () =>
  Array.from((await import("../backend-mobile.js")).BACKEND_MOBILE_ADAPTERS);

const loadCppJuliaGroup: EngineGroupLoader = async () =>
  Array.from((await import("../cpp-julia.js")).CPP_JULIA_ADAPTERS);

const loadTier2ManifestGroup: EngineGroupLoader = async () =>
  Array.from((await import("../tier2-manifest.js")).TIER2_MANIFEST_ADAPTERS);

const loadLongtailGroup: EngineGroupLoader = async () =>
  Array.from((await import("../longtail.js")).LONGTAIL_ADAPTERS);

const loadPhase7Group: EngineGroupLoader = async () =>
  Array.from((await import("../phase7.js")).PHASE7_ADAPTERS);

export const LANGUAGE_DESCRIPTORS: LazyEngineDescriptor[] = [
  // Core languages & runtimes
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
  // Backend & Mobile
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
  // C/C++ & Julia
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
  // JVM, BEAM & Apple Tier-2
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
      id: "gleam",
      ecosystem: "gleam",
      aliases: [],
      purlTypes: ["gleam"],
      manifests: ["gleam.toml"],
      lockfiles: ["manifest.toml"],
      osvEcosystem: "Hex",
      sbomPurlType: "hex",
      defaultCli: "gleam",
      supportedClis: ["gleam"],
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
  // Long-tail & functional/compiled languages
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
];
