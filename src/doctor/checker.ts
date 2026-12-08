import { execSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline/promises";
import { RegistryVerifier } from "../registry/verifier.js";
import { loadWorkspaceConfig } from "../workspace/config.js";
import { verifyCompositeLockfile, writeCompositeLockfile } from "../workspace/lockfile.js";
import type {
  DiagnosticCheckItem,
  DiagnosticStatus,
  DoctorFixOptions,
  DoctorFixPlanItem,
  DoctorFixReport,
  DoctorFixResult,
  DoctorReport,
} from "./types.js";

export class PolyDoctor {
  /**
   * Executes a comprehensive system, toolchain, registry, and workspace health inspection.
   */
  async diagnose(workspaceDir = process.cwd()): Promise<DoctorReport> {
    const start = performance.now();
    const checks: DiagnosticCheckItem[] = [];

    // 1. Toolchain Diagnostics
    this.checkNodeToolchain(checks);
    this.checkPythonToolchain(checks);
    this.checkRustToolchain(checks);
    this.checkGoToolchain(checks);
    this.checkBackendAndMobileToolchains(checks);

    // 2. Build Environment
    this.checkBuildEnvironment(checks);

    // 3. Network & Registry Connectivity
    await this.checkRegistryConnectivity(workspaceDir, checks);

    // 4. Workspace & Lockfile Integrity
    this.checkWorkspaceIntegrity(workspaceDir, checks);

    // Calculate overall status
    const failCount = checks.filter((c) => c.status === "FAIL").length;
    const warnCount = checks.filter((c) => c.status === "WARN").length;
    const passedCount = checks.filter((c) => c.status === "OK").length;

    let overallStatus: DiagnosticStatus = "OK";
    if (failCount > 0) {
      overallStatus = "FAIL";
    } else if (warnCount > 0) {
      overallStatus = "WARN";
    }

    return {
      overallStatus,
      passedCount,
      warnCount,
      failCount,
      checks,
      durationMs: Math.round(performance.now() - start),
    };
  }

  private checkNodeToolchain(checks: DiagnosticCheckItem[]): void {
    const ver = process.version;
    const major = Number.parseInt(ver.replace("v", "").split(".")[0], 10);
    if (major >= 20) {
      checks.push({
        id: "toolchain-node",
        name: "Node.js Runtime",
        category: "Toolchain",
        status: "OK",
        version: ver,
        message: `Node.js runtime active (${ver})`,
      });
    } else {
      checks.push({
        id: "toolchain-node",
        name: "Node.js Runtime",
        category: "Toolchain",
        status: "WARN",
        version: ver,
        message: `Node.js ${ver} detected. Poly recommends Node >= 20.0.0 for optimal performance.`,
        remediation: "Upgrade Node.js to >= 20.0.0",
      });
    }

    // Node / Deno JS & TS Package Managers
    const managers: Array<{ name: string; cmd: string; args: string[] }> = [
      { name: "pnpm", cmd: "pnpm", args: ["-v"] },
      { name: "bun", cmd: "bun", args: ["-v"] },
      { name: "yarn", cmd: "yarn", args: ["-v"] },
      { name: "npm", cmd: "npm", args: ["-v"] },
      { name: "deno", cmd: "deno", args: ["--version"] },
    ];
    const availableManagers: string[] = [];

    for (const m of managers) {
      const res = this.runCommandSafe(m.cmd, m.args);
      if (res.available) {
        const firstLine = res.output.trim().split(/\r?\n/)[0].trim();
        availableManagers.push(`${m.name} (${firstLine})`);
      }
    }

    if (availableManagers.length > 0) {
      const hasFast = availableManagers.some(
        (m) => m.startsWith("pnpm") || m.startsWith("bun") || m.startsWith("deno"),
      );
      checks.push({
        id: "toolchain-node-managers",
        name: "JS/TS Package Managers (Node / Deno)",
        category: "Toolchain",
        status: "OK",
        message: `Detected: ${availableManagers.join(", ")}${hasFast ? " (High-speed runner ready)" : ""}`,
      });
    } else {
      checks.push({
        id: "toolchain-node-managers",
        name: "JS/TS Package Managers (Node / Deno)",
        category: "Toolchain",
        status: "FAIL",
        message: "No JS/TS package manager (pnpm, bun, yarn, npm, deno) found in PATH.",
        remediation: "Install npm or pnpm globally: npm install -g pnpm",
      });
    }
  }

  private checkPythonToolchain(checks: DiagnosticCheckItem[]): void {
    const isWindows = process.platform === "win32";
    const preferredCmd = isWindows ? "python" : "python3";
    const fallbackCmd = isWindows ? "python3" : "python";

    let pyRes = this.runCommandSafe(preferredCmd, ["--version"]);
    if (!pyRes.available) {
      pyRes = this.runCommandSafe(fallbackCmd, ["--version"]);
    }

    if (pyRes.available) {
      checks.push({
        id: "toolchain-python",
        name: "Python Runtime",
        category: "Toolchain",
        status: "OK",
        version: pyRes.output.trim(),
        message: `${pyRes.output.trim()} active`,
      });
    } else {
      checks.push({
        id: "toolchain-python",
        name: "Python Runtime",
        category: "Toolchain",
        status: "WARN",
        message: "Python runtime not detected in system PATH. (Optional if no Python services).",
        remediation: "Install Python 3.10+ from https://python.org or uv python install",
      });
    }

    // Check Python ecosystem package managers (uv, poetry, pipenv, conda, mamba)
    const pyManagers: Array<{ name: string; cmd: string; args: string[] }> = [
      { name: "uv", cmd: "uv", args: ["--version"] },
      { name: "poetry", cmd: "poetry", args: ["--version"] },
      { name: "pipenv", cmd: "pipenv", args: ["--version"] },
      { name: "mamba", cmd: "mamba", args: ["--version"] },
      { name: "conda", cmd: "conda", args: ["--version"] },
    ];
    const detectedPyManagers: string[] = [];
    for (const m of pyManagers) {
      const res = this.runCommandSafe(m.cmd, m.args);
      if (res.available) {
        detectedPyManagers.push(`${m.name} (${res.output.trim().split(/\r?\n/)[0].trim()})`);
      }
    }

    if (detectedPyManagers.some((d) => d.startsWith("uv"))) {
      checks.push({
        id: "toolchain-python-uv",
        name: "Python Package Managers",
        category: "Toolchain",
        status: "OK",
        version: detectedPyManagers[0],
        message: `Detected: ${detectedPyManagers.join(", ")} — ultra-fast resolver ready`,
      });
    } else if (pyRes.available) {
      checks.push({
        id: "toolchain-python-uv",
        name: "Python Package Managers",
        category: "Toolchain",
        status: "WARN",
        message:
          detectedPyManagers.length > 0
            ? `Detected ${detectedPyManagers.join(", ")}. uv is not installed (10x-50x faster fallback available).`
            : "uv is not installed. Falling back to pip (10x-50x slower).",
        remediation:
          "Install uv for lightning-fast Python installs: curl -LsSf https://astral.sh/uv/install.sh | sh",
      });
    }
  }

  private checkRustToolchain(checks: DiagnosticCheckItem[]): void {
    const cargoRes = this.runCommandSafe("cargo", ["--version"]);
    if (cargoRes.available) {
      checks.push({
        id: "toolchain-rust-cargo",
        name: "Rust & Cargo",
        category: "Toolchain",
        status: "OK",
        version: cargoRes.output.trim(),
        message: `${cargoRes.output.trim()} active`,
      });
    } else {
      checks.push({
        id: "toolchain-rust-cargo",
        name: "Rust & Cargo",
        category: "Toolchain",
        status: "WARN",
        message: "Cargo toolchain not found in PATH. (Optional if no Rust crates).",
        remediation: "Install Rust from https://rustup.rs",
      });
    }
  }

  private checkGoToolchain(checks: DiagnosticCheckItem[]): void {
    const goRes = this.runCommandSafe("go", ["version"]);
    if (goRes.available) {
      checks.push({
        id: "toolchain-go",
        name: "Go Compiler",
        category: "Toolchain",
        status: "OK",
        version: goRes.output.trim(),
        message: `${goRes.output.trim()} active`,
      });
    } else {
      checks.push({
        id: "toolchain-go",
        name: "Go Compiler",
        category: "Toolchain",
        status: "WARN",
        message: "Go toolchain not found in PATH. (Optional if no Go modules).",
        remediation: "Install Go from https://golang.org/dl",
      });
    }
  }

  private checkBackendAndMobileToolchains(checks: DiagnosticCheckItem[]): void {
    const toolchains: Array<{
      id: string;
      name: string;
      cmd: string;
      args: string[];
      hint: string;
    }> = [
      {
        id: "toolchain-dotnet",
        name: ".NET / NuGet CLI",
        cmd: "dotnet",
        args: ["--version"],
        hint: "https://dotnet.microsoft.com",
      },
      {
        id: "toolchain-composer",
        name: "PHP Composer",
        cmd: "composer",
        args: ["--version"],
        hint: "https://getcomposer.org",
      },
      {
        id: "toolchain-bundler",
        name: "Ruby Bundler",
        cmd: "bundle",
        args: ["--version"],
        hint: "https://bundler.io",
      },
      {
        id: "toolchain-dart",
        name: "Dart / Flutter Pub",
        cmd: "dart",
        args: ["--version"],
        hint: "https://dart.dev/get-dart",
      },
      {
        id: "toolchain-conan",
        name: "Conan C/C++",
        cmd: "conan",
        args: ["--version"],
        hint: "https://conan.io",
      },
      {
        id: "toolchain-vcpkg",
        name: "vcpkg C/C++",
        cmd: "vcpkg",
        args: ["version"],
        hint: "https://vcpkg.io",
      },
      {
        id: "toolchain-meson",
        name: "Meson Build",
        cmd: "meson",
        args: ["--version"],
        hint: "https://mesonbuild.com",
      },
      {
        id: "toolchain-cmake",
        name: "CMake",
        cmd: "cmake",
        args: ["--version"],
        hint: "https://cmake.org",
      },
      {
        id: "toolchain-julia",
        name: "Julia Pkg.jl",
        cmd: "julia",
        args: ["--version"],
        hint: "https://julialang.org/downloads/",
      },
      {
        id: "toolchain-maven",
        name: "Apache Maven",
        cmd: "mvn",
        args: ["--version"],
        hint: "https://maven.apache.org",
      },
      {
        id: "toolchain-gradle",
        name: "Gradle Build Tool",
        cmd: "gradle",
        args: ["--version"],
        hint: "https://gradle.org",
      },
      {
        id: "toolchain-sbt",
        name: "Scala sbt",
        cmd: "sbt",
        args: ["--version"],
        hint: "https://www.scala-sbt.org",
      },
      {
        id: "toolchain-elixir",
        name: "Elixir Mix",
        cmd: "mix",
        args: ["--version"],
        hint: "https://elixir-lang.org",
      },
      {
        id: "toolchain-rebar3",
        name: "Erlang Rebar3",
        cmd: "rebar3",
        args: ["version"],
        hint: "https://rebar3.org",
      },
      {
        id: "toolchain-swift",
        name: "Swift Package Manager",
        cmd: "swift",
        args: ["--version"],
        hint: "https://www.swift.org",
      },
      {
        id: "toolchain-cocoapods",
        name: "CocoaPods",
        cmd: "pod",
        args: ["--version"],
        hint: "https://cocoapods.org",
      },
      {
        id: "toolchain-carthage",
        name: "Carthage",
        cmd: "carthage",
        args: ["version"],
        hint: "https://github.com/Carthage/Carthage",
      },
      {
        id: "toolchain-cabal",
        name: "Haskell Cabal",
        cmd: "cabal",
        args: ["--version"],
        hint: "https://www.haskell.org/ghcup/",
      },
      {
        id: "toolchain-stack",
        name: "Haskell Stack",
        cmd: "stack",
        args: ["--version"],
        hint: "https://docs.haskellstack.org",
      },
      {
        id: "toolchain-rscript",
        name: "R / Rscript",
        cmd: "Rscript",
        args: ["--version"],
        hint: "https://cran.r-project.org",
      },
      {
        id: "toolchain-cpanm",
        name: "Perl cpanm",
        cmd: "cpanm",
        args: ["--version"],
        hint: "https://cpanmin.us",
      },
      {
        id: "toolchain-luarocks",
        name: "LuaRocks",
        cmd: "luarocks",
        args: ["--version"],
        hint: "https://luarocks.org",
      },
    ];

    for (const tc of toolchains) {
      const res = this.runCommandSafe(tc.cmd, tc.args);
      if (res.available) {
        const ver = res.output.trim().split(/\r?\n/)[0].trim();
        checks.push({
          id: tc.id,
          name: tc.name,
          category: "Toolchain",
          status: "OK",
          version: ver,
          message: `${ver} active`,
        });
      }
    }
  }

  private checkBuildEnvironment(checks: DiagnosticCheckItem[]): void {
    const hasGcc = this.runCommandSafe("gcc", ["--version"]).available;
    const hasClang = this.runCommandSafe("clang", ["--version"]).available;
    const hasMsvc =
      process.platform === "win32" && this.runCommandSafe("where.exe", ["cl.exe"]).available;

    if (hasGcc || hasClang || hasMsvc) {
      const name = hasGcc ? "gcc" : hasClang ? "clang" : "msvc cl.exe";
      checks.push({
        id: "build-compiler",
        name: "C/C++ Compiler",
        category: "BuildEnvironment",
        status: "OK",
        message: `Native C/C++ compiler detected (${name})`,
      });
    } else {
      checks.push({
        id: "build-compiler",
        name: "C/C++ Compiler",
        category: "BuildEnvironment",
        status: "WARN",
        message:
          "No C/C++ native compiler (gcc, clang, cl.exe) found. Native C-extensions may fail to compile from source.",
        remediation:
          process.platform === "win32"
            ? "Install Visual Studio Build Tools or LLVM"
            : "Install build-essential or Xcode command line tools",
      });
    }
  }

  private async checkRegistryConnectivity(
    workspaceDir: string,
    checks: DiagnosticCheckItem[],
  ): Promise<void> {
    const defaultEndpoints = [
      { name: "npm Registry", url: "https://registry.npmjs.org" },
      { name: "JSR Registry", url: "https://jsr.io" },
      { name: "PyPI Simple API", url: "https://pypi.org/simple" },
      { name: "crates.io", url: "https://crates.io" },
    ];

    await Promise.all(
      defaultEndpoints.map(async (ep) => {
        const start = performance.now();
        try {
          const res = await fetch(ep.url, {
            method: "HEAD",
            signal: AbortSignal.timeout(2000),
          });
          const latencyMs = Math.round(performance.now() - start);

          if (res.ok || res.status === 401 || res.status === 403) {
            checks.push({
              id: `registry-${ep.name.toLowerCase().replace(/\s+/g, "-")}`,
              name: ep.name,
              category: "NetworkRegistry",
              status: "OK",
              message: `Reachable (${latencyMs}ms)`,
            });
          } else {
            checks.push({
              id: `registry-${ep.name.toLowerCase().replace(/\s+/g, "-")}`,
              name: ep.name,
              category: "NetworkRegistry",
              status: "WARN",
              message: `Returned HTTP ${res.status} (${latencyMs}ms)`,
            });
          }
        } catch (err) {
          checks.push({
            id: `registry-${ep.name.toLowerCase().replace(/\s+/g, "-")}`,
            name: ep.name,
            category: "NetworkRegistry",
            status: "WARN",
            message: `Unreachable: ${(err as Error).message}`,
            remediation: "Check your network connection, corporate proxy, or VPN settings.",
          });
        }
      }),
    );

    // Verify custom enterprise registries if configured
    const verifier = new RegistryVerifier();
    const customResults = await verifier.verifyAll(workspaceDir);
    for (const r of customResults) {
      checks.push({
        id: `registry-custom-${r.ecosystem}`,
        name: `Private Mirror (${r.ecosystem.toUpperCase()})`,
        category: "NetworkRegistry",
        status: r.isReachable ? "OK" : "FAIL",
        message: r.isReachable
          ? `Reachable at ${r.url} (${r.latencyMs}ms)`
          : `Connection failed: ${r.error ?? `HTTP ${r.httpStatus}`}`,
        remediation: r.isReachable
          ? undefined
          : `Ensure corporate mirror at ${r.url} is accessible and VPN is connected.`,
      });
    }
  }

  private checkWorkspaceIntegrity(workspaceDir: string, checks: DiagnosticCheckItem[]): void {
    // Check poly.toml
    const tomlPath = path.join(workspaceDir, "poly.toml");
    if (fs.existsSync(tomlPath)) {
      try {
        const config = loadWorkspaceConfig(workspaceDir);
        checks.push({
          id: "workspace-config",
          name: "Workspace Manifest (poly.toml)",
          category: "WorkspaceIntegrity",
          status: "OK",
          message: `Valid configuration (${config?.members.length ?? 0} member pattern(s))`,
        });
      } catch (err) {
        checks.push({
          id: "workspace-config",
          name: "Workspace Manifest (poly.toml)",
          category: "WorkspaceIntegrity",
          status: "FAIL",
          message: `Syntax error in poly.toml: ${(err as Error).message}`,
          remediation: "Fix the syntax errors in poly.toml",
        });
      }
    } else {
      checks.push({
        id: "workspace-config",
        name: "Workspace Manifest (poly.toml)",
        category: "WorkspaceIntegrity",
        status: "OK",
        message: "No root poly.toml (Operating in single-project auto-discovery mode)",
      });
    }

    // Check poly.lock
    const lockPath = path.join(workspaceDir, "poly.lock");
    if (fs.existsSync(lockPath)) {
      const drift = verifyCompositeLockfile(workspaceDir);
      if (drift.isDrifted) {
        checks.push({
          id: "workspace-lock-drift",
          name: "Composite Lockfile (poly.lock)",
          category: "WorkspaceIntegrity",
          status: "FAIL",
          message: `Drift detected: ${drift.issues.length} issue(s) found out of sync with disk.`,
          remediation: "Run 'poly sync' to reconcile poly.lock with project manifests.",
        });
      } else {
        checks.push({
          id: "workspace-lock-drift",
          name: "Composite Lockfile (poly.lock)",
          category: "WorkspaceIntegrity",
          status: "OK",
          message: "Cryptographically verified. Zero drift detected.",
        });
      }
    }
  }

  private runCommandSafe(
    command: string,
    args: string[] = [],
  ): { available: boolean; output: string } {
    try {
      const output = execSync(`${command} ${args.join(" ")}`, {
        timeout: 2500,
        stdio: ["ignore", "pipe", "ignore"],
        encoding: "utf-8",
        shell: process.platform === "win32" ? "cmd.exe" : "/bin/sh",
      });
      return { available: true, output };
    } catch {
      return { available: false, output: "" };
    }
  }

  /**
   * Builds platform-aware remediation and auto-fix plans for any WARN or FAIL diagnostic items.
   */
  planFixes(
    report: DoctorReport,
    _workspaceDir = process.cwd(),
    platform: NodeJS.Platform = process.platform,
  ): DoctorFixPlanItem[] {
    const plans: DoctorFixPlanItem[] = [];
    const uvAvailable =
      report.checks.find((c) => c.id === "toolchain-python-uv")?.version?.startsWith("uv") ?? false;
    const npmAvailable = this.runCommandSafe("npm", ["-v"]).available;

    for (const check of report.checks) {
      if (check.status === "OK") continue;

      switch (check.id) {
        case "workspace-lock-drift":
          plans.push({
            checkId: check.id,
            name: check.name,
            status: check.status,
            description: "Regenerate composite poly.lock to reconcile workspace drift",
            command: "poly lock",
            canAutoApply: true,
            category: "workspace",
          });
          break;

        case "toolchain-node-managers":
          plans.push({
            checkId: check.id,
            name: check.name,
            status: check.status,
            description: npmAvailable
              ? "Install pnpm globally via npm"
              : "Install Node.js LTS (includes npm) and pnpm",
            command: npmAvailable ? (platform === "win32" ? "npm.cmd" : "npm") : undefined,
            args: npmAvailable ? ["install", "-g", "pnpm"] : undefined,
            manualHint:
              platform === "win32"
                ? "winget install OpenJS.NodeJS.LTS"
                : platform === "darwin"
                  ? "brew install node pnpm"
                  : "curl -fsSL https://get.pnpm.io/install.sh | sh -",
            canAutoApply: npmAvailable,
            category: "toolchain",
          });
          break;

        case "toolchain-python":
          plans.push({
            checkId: check.id,
            name: check.name,
            status: check.status,
            description: uvAvailable
              ? "Install managed Python 3.12 toolchain via uv"
              : "Install Python 3.12 runtime",
            command: uvAvailable ? "uv" : platform === "darwin" ? "brew" : undefined,
            args: uvAvailable
              ? ["python", "install", "3.12"]
              : platform === "darwin"
                ? ["install", "python@3.12"]
                : undefined,
            manualHint:
              platform === "win32"
                ? "winget install Python.Python.3.12  # or: uv python install 3.12"
                : platform === "darwin"
                  ? "brew install python@3.12"
                  : "sudo apt-get update && sudo apt-get install -y python3 python3-venv python3-pip",
            canAutoApply: uvAvailable || platform === "darwin",
            category: "toolchain",
          });
          break;

        case "toolchain-python-uv":
          plans.push({
            checkId: check.id,
            name: check.name,
            status: check.status,
            description: "Install Astral uv (10x-50x faster Python package & toolchain manager)",
            command: platform === "win32" ? "powershell" : platform === "darwin" ? "brew" : "sh",
            args:
              platform === "win32"
                ? [
                    "-ExecutionPolicy",
                    "ByPass",
                    "-Command",
                    "irm https://astral.sh/uv/install.ps1 | iex",
                  ]
                : platform === "darwin"
                  ? ["install", "uv"]
                  : ["-c", "curl -LsSf https://astral.sh/uv/install.sh | sh"],
            manualHint:
              platform === "win32"
                ? 'powershell -ExecutionPolicy ByPass -c "irm https://astral.sh/uv/install.ps1 | iex"'
                : "curl -LsSf https://astral.sh/uv/install.sh | sh",
            canAutoApply: true,
            category: "toolchain",
          });
          break;

        case "toolchain-rust-cargo":
          plans.push({
            checkId: check.id,
            name: check.name,
            status: check.status,
            description: "Install Rust & Cargo via rustup",
            command: platform === "win32" ? "winget" : "sh",
            args:
              platform === "win32"
                ? ["install", "--id", "Rustlang.Rustup", "-e"]
                : ["-c", "curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh -s -- -y"],
            manualHint:
              platform === "win32"
                ? "winget install --id Rustlang.Rustup -e  # or https://rustup.rs"
                : "curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh -s -- -y",
            canAutoApply: true,
            category: "toolchain",
          });
          break;

        case "toolchain-go":
          plans.push({
            checkId: check.id,
            name: check.name,
            status: check.status,
            description: "Install Go compiler toolchain",
            command: platform === "win32" ? "winget" : platform === "darwin" ? "brew" : undefined,
            args:
              platform === "win32"
                ? ["install", "--id", "GoLang.Go", "-e"]
                : platform === "darwin"
                  ? ["install", "go"]
                  : undefined,
            manualHint:
              platform === "win32"
                ? "winget install --id GoLang.Go -e"
                : platform === "darwin"
                  ? "brew install go"
                  : "sudo apt-get update && sudo apt-get install -y golang-go  # or https://go.dev/dl/",
            canAutoApply: platform === "win32" || platform === "darwin",
            category: "toolchain",
          });
          break;

        case "build-compiler":
          plans.push({
            checkId: check.id,
            name: check.name,
            status: check.status,
            description: "Install native C/C++ compiler toolchain for source extensions",
            manualHint:
              platform === "win32"
                ? "winget install LLVM.LLVM  # or Visual Studio Build Tools"
                : platform === "darwin"
                  ? "xcode-select --install"
                  : "sudo apt-get update && sudo apt-get install -y build-essential",
            canAutoApply: false,
            category: "toolchain",
          });
          break;

        default:
          if (check.remediation) {
            plans.push({
              checkId: check.id,
              name: check.name,
              status: check.status,
              description: check.message,
              manualHint: check.remediation,
              canAutoApply: false,
              category: check.category === "WorkspaceIntegrity" ? "config" : "toolchain",
            });
          }
          break;
      }
    }

    return plans;
  }

  /**
   * Runs diagnostics and applies or guides interactive/automated remediations for missing toolchains
   * and workspace lockfile drift.
   */
  async fix(workspaceDir = process.cwd(), options?: DoctorFixOptions): Promise<DoctorFixReport> {
    const report = await this.diagnose(workspaceDir);
    const plans = this.planFixes(report, workspaceDir, options?.platform);
    const results: DoctorFixResult[] = [];

    const executeCommand =
      options?.executor ??
      ((command: string, args: string[], cwd: string): boolean => {
        const res = spawnSync(command, args, {
          cwd,
          stdio: "inherit",
        });
        return res.status === 0;
      });

    let rl: readline.Interface | undefined;
    if (!options?.yes && !options?.dryRun && options?.interactive && !options?.promptFn) {
      rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    }

    try {
      for (const plan of plans) {
        if (!plan.canAutoApply || !plan.command) {
          results.push({
            checkId: plan.checkId,
            name: plan.name,
            action: "manual",
            command: plan.manualHint,
            message: plan.manualHint ?? plan.description,
          });
          continue;
        }

        const cmdDisplay = plan.args ? `${plan.command} ${plan.args.join(" ")}` : plan.command;
        if (options?.dryRun) {
          results.push({
            checkId: plan.checkId,
            name: plan.name,
            action: "skipped",
            command: cmdDisplay,
            message: `[dry-run] Would run: ${cmdDisplay}`,
          });
          continue;
        }

        let confirmed = Boolean(options?.yes);
        if (!confirmed) {
          if (options?.promptFn) {
            confirmed = await options.promptFn(plan);
          } else if (rl) {
            const answer = await rl.question(`Apply fix for ${plan.name} (${cmdDisplay})? [y/N] `);
            confirmed = /^y(es)?$/i.test(answer.trim());
          }
        }

        if (!confirmed) {
          results.push({
            checkId: plan.checkId,
            name: plan.name,
            action: "skipped",
            command: cmdDisplay,
            message: `Skipped (run manually: ${cmdDisplay})`,
          });
          continue;
        }

        if (plan.checkId === "workspace-lock-drift") {
          try {
            writeCompositeLockfile(workspaceDir);
            results.push({
              checkId: plan.checkId,
              name: plan.name,
              action: "fixed",
              command: "poly lock",
              message: "Reconciled poly.lock with workspace manifests",
            });
          } catch (err) {
            results.push({
              checkId: plan.checkId,
              name: plan.name,
              action: "failed",
              command: "poly lock",
              message: (err as Error).message,
            });
          }
          continue;
        }

        const ok = executeCommand(plan.command, plan.args ?? [], workspaceDir);
        results.push({
          checkId: plan.checkId,
          name: plan.name,
          action: ok ? "fixed" : "failed",
          command: cmdDisplay,
          message: ok
            ? `Applied remediation: ${cmdDisplay}`
            : `Command exited non-zero: ${cmdDisplay}${plan.manualHint ? ` (Hint: ${plan.manualHint})` : ""}`,
        });
      }
    } finally {
      rl?.close();
    }

    return {
      report,
      plans,
      results,
      fixedCount: results.filter((r) => r.action === "fixed").length,
      manualCount: results.filter((r) => r.action === "manual").length,
    };
  }
}
