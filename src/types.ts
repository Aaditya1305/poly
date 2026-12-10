/**
 * Poly Core Types
 * Universal Package & Dependency Orchestration Specification
 */

export type BuiltinEcosystem =
  | "npm"
  | "jsr"
  | "pypi"
  | "conda"
  | "cargo"
  | "go"
  | "nuget"
  | "composer"
  | "gem"
  | "pub"
  | "conan"
  | "vcpkg"
  | "meson"
  | "julia"
  | "maven"
  | "gradle"
  | "sbt"
  | "hex"
  | "gleam"
  | "rebar3"
  | "swift"
  | "cocoapods"
  | "carthage"
  | "hackage"
  | "cran"
  | "cpan"
  | "luarocks"
  | "vscode"
  | "openvsx"
  | "mcp"
  | "bioconductor"
  | "stackage"
  | "expo"
  | "nimble"
  | "opam"
  | "dub"
  | "shards"
  | "haxelib"
  | "fpm"
  | "zig"
  | "clojars"
  | "elm"
  | "pursuit"
  | "docker"
  | "terraform"
  | "helm"
  | "ansible"
  | "openupm"
  | "godot"
  | "bcr"
  | "nix"
  | "guix"
  | "homebrew"
  | "macports"
  | "scoop"
  | "winget"
  | "chocolatey"
  | "apt"
  | "dnf"
  | "pacman"
  | "apk";
export type Ecosystem = BuiltinEcosystem | (string & {});

export interface CustomEngineDefinition {
  name?: string;
  manifests: string[];
  lockfiles?: string[];
  aliases?: string[];
  purlType?: string;
  osvEcosystem?: string;
  sbomPurlType?: string;
  command: string;
  add?: string | string[];
  remove?: string | string[];
  install?: string | string[];
  update?: string | string[];
  test?: string | string[];
  script?: string | string[];
}

export interface EngineContext {
  cwd?: string;
  manifest?: string;
  lockfile?: string;
  ecosystem?: Ecosystem;
  preferredCli?: string;
}

export interface PackageSpec {
  raw: string;
  ecosystem?: Ecosystem;
  namespace?: string;
  name: string;
  version?: string;
  features?: string[];
  isDev?: boolean;
}

export interface ManifestContext {
  directory: string;
  ecosystem: Ecosystem;
  manifestFile: string;
  lockfile?: string;
  distance: number;
}

export interface ExecutionResult {
  engine: string;
  command: string;
  args: string[];
  exitCode: number;
  signal?: NodeJS.Signals | null;
  stdout: string;
  stderr: string;
  durationMs: number;
}

export interface EngineDiscovery {
  name: string;
  path: string;
  version?: string;
  isAvailable: boolean;
}

export interface TaskDefinition {
  parallel?: string[];
  sequence?: string[];
  command?: string;
}

export interface SecurityConfig {
  quarantineHours?: number;
  quarantineAction?: "rollback" | "block";
  failClosed?: boolean;
  licenses?: {
    policy?: "allowlist" | "denylist";
    allowed?: string[];
    denied?: string[];
    onViolation?: "block" | "warn";
  };
}

export interface WorkspaceConfig {
  name: string;
  version?: string;
  members: string[];
  engines?: {
    python?: string;
    node?: string;
    rust?: string;
    go?: string;
    deno?: string;
    conda?: string;
    concurrency?: number;
    custom?: Record<string, CustomEngineDefinition>;
    [key: string]: string | number | Record<string, CustomEngineDefinition> | undefined;
  };
  tasks?: Record<string, TaskDefinition | string>;
  scripts?: Record<string, TaskDefinition | string>;
  security?: SecurityConfig;
}

export interface MemberLockSnapshot {
  path: string;
  ecosystem: Ecosystem;
  manifest: string;
  manifestHash: string;
  lockfile?: string;
  lockfileHash?: string;
  directDependencies: string[];
}

export interface CompositeLockfile {
  meta: {
    schemaVersion: number;
    hashAlgorithm: string;
    generatedAt: string;
    generatedBy: string;
  };
  engines: Array<{
    name: string;
    version?: string;
    resolvedPath?: string;
  }>;
  members: MemberLockSnapshot[];
}

export interface DriftIssue {
  memberPath: string;
  file: string;
  expectedHash: string;
  actualHash: string;
  reason: string;
}

export interface DriftReport {
  isDrifted: boolean;
  issues: DriftIssue[];
}
