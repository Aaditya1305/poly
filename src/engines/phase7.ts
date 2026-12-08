import { defineDeclarativeAdapter, type EngineAdapter } from "./declarative.js";
import { applyManifestTransform } from "./mutators/file-helpers.js";
import {
  formatZigDependencyUrl,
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
  parseClojureCoordinates,
  splitOwnerRepo,
} from "./mutators/phase7.js";

function cleanVer(version?: string): string | undefined {
  return version?.replace(/^[~^>=<\s]+/, "").trim() || undefined;
}

/** Nim — Nimble (`*.nimble`) */
export const nimbleAdapter: EngineAdapter = defineDeclarativeAdapter({
  id: "nimble",
  ecosystem: "nimble",
  aliases: ["nim"],
  purlTypes: ["nimble"],
  manifests: ["*.nimble"],
  lockfiles: ["nimble.lock"],
  sbomPurlType: "nimble",
  supportedClis: ["nimble"],
  commands: {
    command: "nimble",
    mutateAdd: (pkg, cwd, ctx) =>
      applyManifestTransform(cwd, [ctx?.manifest ?? "", "*.nimble"], (content) =>
        mutateNimbleFile(content, "add", pkg),
      ),
    mutateRemove: (pkg, cwd, ctx) =>
      applyManifestTransform(cwd, [ctx?.manifest ?? "", "*.nimble"], (content) =>
        mutateNimbleFile(content, "remove", pkg),
      ),
    add: (pkg) => {
      const ver = cleanVer(pkg.version);
      return ["install", "-y", ver ? `${pkg.name}@${ver}` : pkg.name];
    },
    remove: (pkg) => ["uninstall", "-y", pkg.name],
    install: () => ["install", "-d", "-y"],
    update: () => ["refresh", "-y"],
  },
  resolveScriptCommand: (script) => ["nimble", [script]],
});

/** OCaml — OPAM (`*.opam` & `dune-project`) */
export const opamAdapter: EngineAdapter = defineDeclarativeAdapter({
  id: "opam",
  ecosystem: "opam",
  aliases: ["ocaml", "dune"],
  purlTypes: ["opam"],
  manifests: ["*.opam", "dune-project"],
  lockfiles: ["*.opam.locked"],
  sbomPurlType: "opam",
  supportedClis: ["opam", "dune"],
  commands: {
    command: (ctx) => ctx?.preferredCli ?? "opam",
    mutateAdd: (pkg, cwd, ctx) =>
      applyManifestTransform(cwd, [ctx?.manifest ?? "", "*.opam"], (content, full) =>
        full.endsWith(".opam") ? mutateOpamFile(content, "add", pkg) : content,
      ),
    mutateRemove: (pkg, cwd, ctx) =>
      applyManifestTransform(cwd, [ctx?.manifest ?? "", "*.opam"], (content, full) =>
        full.endsWith(".opam") ? mutateOpamFile(content, "remove", pkg) : content,
      ),
    add: (pkg) => {
      const ver = cleanVer(pkg.version);
      return ["install", "-y", ver ? `${pkg.name}.${ver}` : pkg.name];
    },
    remove: (pkg) => ["remove", "-y", pkg.name],
    install: () => ["install", ".", "--deps-only", "-y"],
    update: () => ["update"],
  },
  resolveScriptCommand: (script) => ["dune", [script]],
  injectRegistryEnv: (endpoint, env) => {
    env.OPAMREPO = endpoint.url;
  },
});

/** D — Dub (`dub.json` & `dub.sdl`) */
export const dubAdapter: EngineAdapter = defineDeclarativeAdapter({
  id: "dub",
  ecosystem: "dub",
  aliases: ["d", "dlang"],
  purlTypes: ["dub"],
  manifests: ["dub.json", "dub.sdl"],
  lockfiles: ["dub.selections.json"],
  sbomPurlType: "dub",
  supportedClis: ["dub"],
  commands: {
    command: "dub",
    mutateAdd: (pkg, cwd, ctx) =>
      applyManifestTransform(cwd, [ctx?.manifest ?? "", "dub.json", "dub.sdl"], (content, full) =>
        mutateDubManifest(content, "add", pkg, full),
      ),
    mutateRemove: (pkg, cwd, ctx) =>
      applyManifestTransform(cwd, [ctx?.manifest ?? "", "dub.json", "dub.sdl"], (content, full) =>
        mutateDubManifest(content, "remove", pkg, full),
      ),
    add: (pkg) => {
      const ver = cleanVer(pkg.version);
      return ["add", ver ? `${pkg.name}@${ver}` : pkg.name];
    },
    remove: (pkg) => ["remove", pkg.name],
    install: () => ["upgrade"],
    update: () => ["upgrade"],
  },
  resolveScriptCommand: (script) => ["dub", [script]],
  injectRegistryEnv: (endpoint, env) => {
    env.DUB_REGISTRY = endpoint.url;
  },
});

/** Crystal — Shards / Shardbox (`shard.yml`) */
export const shardsAdapter: EngineAdapter = defineDeclarativeAdapter({
  id: "shards",
  ecosystem: "shards",
  aliases: ["crystal", "shardbox"],
  purlTypes: ["shards"],
  manifests: ["shard.yml"],
  lockfiles: ["shard.lock"],
  sbomPurlType: "shards",
  supportedClis: ["shards"],
  commands: {
    command: "shards",
    mutateAdd: (pkg, cwd, ctx) =>
      applyManifestTransform(cwd, [ctx?.manifest ?? "", "shard.yml"], (content) =>
        mutateShardYml(content, "add", pkg),
      ),
    mutateRemove: (pkg, cwd, ctx) =>
      applyManifestTransform(cwd, [ctx?.manifest ?? "", "shard.yml"], (content) =>
        mutateShardYml(content, "remove", pkg),
      ),
    add: () => ["install"],
    remove: () => ["prune"],
    install: () => ["install"],
    update: (pkg) => (pkg?.name ? ["update", splitOwnerRepo(pkg).repo] : ["update"]),
  },
  resolveScriptCommand: (script) => ["crystal", [script]],
});

/** Haxe — Haxelib (`haxelib.json`) */
export const haxelibAdapter: EngineAdapter = defineDeclarativeAdapter({
  id: "haxelib",
  ecosystem: "haxelib",
  aliases: ["haxe"],
  purlTypes: ["haxelib"],
  manifests: ["haxelib.json"],
  lockfiles: [".haxelib"],
  sbomPurlType: "haxelib",
  supportedClis: ["haxelib"],
  commands: {
    command: "haxelib",
    mutateAdd: (pkg, cwd, ctx) =>
      applyManifestTransform(cwd, [ctx?.manifest ?? "", "haxelib.json"], (content) =>
        mutateHaxelibJson(content, "add", pkg),
      ),
    mutateRemove: (pkg, cwd, ctx) =>
      applyManifestTransform(cwd, [ctx?.manifest ?? "", "haxelib.json"], (content) =>
        mutateHaxelibJson(content, "remove", pkg),
      ),
    add: (pkg) => {
      const ver = cleanVer(pkg.version);
      return ver ? ["install", pkg.name, ver, "--always"] : ["install", pkg.name, "--always"];
    },
    remove: (pkg) => ["remove", pkg.name],
    install: () => ["install", "haxelib.json", "--always"],
    update: (pkg) => (pkg?.name ? ["update", pkg.name, "--always"] : ["upgrade", "--always"]),
  },
  resolveScriptCommand: (script) => ["haxelib", ["run", script]],
});

/** Fortran — fpm (`fpm.toml`) */
export const fpmAdapter: EngineAdapter = defineDeclarativeAdapter({
  id: "fpm",
  ecosystem: "fpm",
  aliases: ["fortran"],
  purlTypes: ["fpm"],
  manifests: ["fpm.toml"],
  lockfiles: ["fpm.lock"],
  sbomPurlType: "fpm",
  supportedClis: ["fpm"],
  commands: {
    command: "fpm",
    mutateAdd: (pkg, cwd, ctx) =>
      applyManifestTransform(cwd, [ctx?.manifest ?? "", "fpm.toml"], (content) =>
        mutateFpmToml(content, "add", pkg),
      ),
    mutateRemove: (pkg, cwd, ctx) =>
      applyManifestTransform(cwd, [ctx?.manifest ?? "", "fpm.toml"], (content) =>
        mutateFpmToml(content, "remove", pkg),
      ),
    add: () => ["install", "--no-rebuild"],
    remove: () => ["clean"],
    install: () => ["build"],
    update: () => ["update"],
  },
  resolveScriptCommand: (script) => ["fpm", [script]],
});

/** Zig — Zig Package Manager (`build.zig.zon` AST + fingerprint/hash tracking) */
export const zigAdapter: EngineAdapter = defineDeclarativeAdapter({
  id: "zig",
  ecosystem: "zig",
  aliases: ["zon", "zigpkg"],
  purlTypes: ["zig"],
  manifests: ["build.zig.zon"],
  lockfiles: [],
  sbomPurlType: "zig",
  supportedClis: ["zig"],
  commands: {
    command: "zig",
    mutateAdd: (pkg, cwd, ctx) =>
      applyManifestTransform(cwd, [ctx?.manifest ?? "", "build.zig.zon"], (content) =>
        mutateZigZon(content, "add", pkg),
      ),
    mutateRemove: (pkg, cwd, ctx) =>
      applyManifestTransform(cwd, [ctx?.manifest ?? "", "build.zig.zon"], (content) =>
        mutateZigZon(content, "remove", pkg),
      ),
    add: (pkg) => {
      const { repo } = splitOwnerRepo(pkg);
      return ["fetch", `--save=${repo}`, formatZigDependencyUrl(pkg)];
    },
    remove: () => ["build", "--help"],
    install: () => ["build", "--fetch"],
    update: () => ["build", "--fetch"],
  },
  resolveScriptCommand: (script) => ["zig", ["build", script]],
});

/** Clojure — Clojars (`deps.edn` & Leiningen `project.clj`) */
export const clojarsAdapter: EngineAdapter = defineDeclarativeAdapter({
  id: "clojars",
  ecosystem: "clojars",
  aliases: ["clojure", "lein", "edn"],
  purlTypes: ["clojars"],
  manifests: ["deps.edn", "project.clj"],
  lockfiles: [],
  osvEcosystem: "Maven",
  sbomPurlType: "clojars",
  supportedClis: ["clojure", "lein"],
  commands: {
    command: (ctx) => ctx?.preferredCli ?? (ctx?.manifest === "project.clj" ? "lein" : "clojure"),
    mutateAdd: (pkg, cwd, ctx) =>
      applyManifestTransform(
        cwd,
        [ctx?.manifest ?? "", "deps.edn", "project.clj"],
        (content, full) =>
          full.endsWith("project.clj")
            ? mutateLeinProjectClj(content, "add", pkg)
            : mutateClojureDepsEdn(content, "add", pkg),
      ),
    mutateRemove: (pkg, cwd, ctx) =>
      applyManifestTransform(
        cwd,
        [ctx?.manifest ?? "", "deps.edn", "project.clj"],
        (content, full) =>
          full.endsWith("project.clj")
            ? mutateLeinProjectClj(content, "remove", pkg)
            : mutateClojureDepsEdn(content, "remove", pkg),
      ),
    add: (pkg, ctx) => {
      const { coord, version } = parseClojureCoordinates(pkg);
      if (ctx?.manifest === "project.clj" || ctx?.preferredCli === "lein") {
        return ["deps"];
      }
      return ["-P", "-Sdeps", `{:deps {${coord} {:mvn/version "${version ?? "RELEASE"}"}}}`];
    },
    remove: (_pkg, ctx) =>
      ctx?.manifest === "project.clj" || ctx?.preferredCli === "lein" ? ["deps"] : ["-P"],
    install: (ctx) =>
      ctx?.manifest === "project.clj" || ctx?.preferredCli === "lein" ? ["deps"] : ["-P"],
    update: (pkg, ctx) =>
      ctx?.manifest === "project.clj" || ctx?.preferredCli === "lein"
        ? ["ancient"]
        : pkg?.name
          ? ["-Sforce", "-P"]
          : ["-P"],
  },
  resolveScriptCommand: (script, ctx) =>
    ctx?.manifest === "project.clj" ? ["lein", [script]] : ["clojure", ["-M", "-m", script]],
});

/** Elm — Exact Version Map (`elm.json` + `package.elm-lang.org`) */
export const elmAdapter: EngineAdapter = defineDeclarativeAdapter({
  id: "elm",
  ecosystem: "elm",
  aliases: ["elm-lang"],
  purlTypes: ["elm"],
  manifests: ["elm.json"],
  lockfiles: [],
  sbomPurlType: "elm",
  supportedClis: ["elm"],
  commands: {
    command: "elm",
    mutateAdd: (pkg, cwd, ctx) =>
      applyManifestTransform(cwd, [ctx?.manifest ?? "", "elm.json"], (content) =>
        mutateElmJson(content, "add", pkg),
      ),
    mutateRemove: (pkg, cwd, ctx) =>
      applyManifestTransform(cwd, [ctx?.manifest ?? "", "elm.json"], (content) =>
        mutateElmJson(content, "remove", pkg),
      ),
    add: (pkg) => ["install", pkg.namespace ? `${pkg.namespace}/${pkg.name}` : pkg.name],
    remove: () => ["make", "--help"],
    install: () => ["make", "--output=/dev/null"],
    update: () => ["diff"],
  },
  resolveScriptCommand: (script) => ["elm", [script]],
});

/** PureScript — Spago / Pursuit (`spago.yaml`, `spago.dhall`) */
export const pursuitAdapter: EngineAdapter = defineDeclarativeAdapter({
  id: "pursuit",
  ecosystem: "pursuit",
  aliases: ["spago", "purescript"],
  purlTypes: ["pursuit", "spago"],
  manifests: ["spago.yaml", "spago.dhall"],
  lockfiles: ["spago.lock"],
  sbomPurlType: "pursuit",
  supportedClis: ["spago"],
  commands: {
    command: "spago",
    mutateAdd: (pkg, cwd, ctx) =>
      applyManifestTransform(cwd, [ctx?.manifest ?? "", "spago.yaml"], (content, full) =>
        full.endsWith(".yaml") ? mutateSpagoYaml(content, "add", pkg) : content,
      ),
    mutateRemove: (pkg, cwd, ctx) =>
      applyManifestTransform(cwd, [ctx?.manifest ?? "", "spago.yaml"], (content, full) =>
        full.endsWith(".yaml") ? mutateSpagoYaml(content, "remove", pkg) : content,
      ),
    add: (pkg) => ["install", pkg.name.replace(/^purescript-/, "")],
    remove: (pkg) => ["uninstall", pkg.name.replace(/^purescript-/, "")],
    install: () => ["install"],
    update: () => ["upgrade"],
  },
  resolveScriptCommand: (script) => ["spago", [script]],
});

export const PHASE7_ADAPTERS: readonly EngineAdapter[] = [
  nimbleAdapter,
  opamAdapter,
  dubAdapter,
  shardsAdapter,
  haxelibAdapter,
  fpmAdapter,
  zigAdapter,
  clojarsAdapter,
  elmAdapter,
  pursuitAdapter,
];
