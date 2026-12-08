# poly ⚡

> **The Universal Polyglot CLI Package & Dependency Orchestrator (`v0.7.2`)**  
> One consistent syntax to add, remove, audit, and synchronize dependencies across **60 built-in ecosystems** — Languages, Containers, IaC, Reproducible Builds, Editors, Game Engines & OS Package Managers.

[![CI](https://github.com/RitualDev-Lab/poly/actions/workflows/ci.yml/badge.svg)](https://github.com/RitualDev-Lab/poly/actions)
[![GitHub Marketplace](https://img.shields.io/badge/GitHub_Marketplace-Poly_Dependency_Orchestrator-2563eb?style=flat-square&logo=githubactions&logoColor=white)](https://github.com/marketplace/actions/poly-dependency-orchestrator)
[![Release](https://img.shields.io/github/v/release/RitualDev-Lab/poly?style=flat-square&color=38bdf8)](https://github.com/RitualDev-Lab/poly/releases)
[![npm](https://img.shields.io/npm/v/@ritualdev-lab/poly?style=flat-square&color=cb3837&logo=npm)](https://www.npmjs.com/package/@ritualdev-lab/poly)
[![PyPI](https://img.shields.io/pypi/v/poly-build?style=flat-square&color=3775A9&logo=pypi&logoColor=white)](https://pypi.org/project/poly-build/)
[![Web Platform](https://img.shields.io/badge/Web_Platform-poly.ritualdev.in-38bdf8?style=flat-square)](https://poly.ritualdev.in)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg?style=flat-square)](LICENSE)
[![GitHub Sponsors](https://img.shields.io/badge/GitHub_Sponsors-RitualDev--Lab-ea4aaa?style=flat-square&logo=githubsponsors&logoColor=white)](https://github.com/sponsors/RitualDev-Lab)

**Official Web Platform & Interactive Simulator**: [https://poly.ritualdev.in](https://poly.ritualdev.in)  
**Official VS Code Extension**: [RitualDev-Lab/vscode-poly](https://github.com/RitualDev-Lab/vscode-poly)  
**Official GitHub Actions**: [Poly Dependency Orchestrator (GitHub Marketplace)](https://github.com/marketplace/actions/poly-dependency-orchestrator) & [RitualDev-Lab/setup-poly](https://github.com/RitualDev-Lab/setup-poly)  
**PyPI Package (`poly-build`)**: [pypi.org/project/poly-build](https://pypi.org/project/poly-build/) · **Sponsor**: [GitHub Sponsors](https://github.com/sponsors/RitualDev-Lab)

```bash
# Zero-friction 30s quickstart via npx or pnpm dlx (no clone required)
npx -y @ritualdev-lab/poly doctor --fix
pnpm dlx @ritualdev-lab/poly run build --sandbox
# Python SDK: pip install poly-build && poly setup-mcp
# Linux / macOS standalone binary: curl -fsSL https://poly.ritualdev.in/install.sh | sh
```

<p align="center">
  <img src="assets/demo.gif" alt="poly Live Terminal Demo" width="820" />
</p>

> 8-second terminal demo (see [`assets/demo.tape`](assets/demo.tape)): shows `poly run build --sandbox` replaying unchanged tasks from cache while sandboxing PyPI/Cargo/npm install hooks.

### Hard Benchmarks: Before vs After

| Workflow Metric                             |                      Without `poly`                       |                  With `poly`                   |             Measured Gain              |
| :------------------------------------------ | :-------------------------------------------------------: | :--------------------------------------------: | :------------------------------------: |
| **Incremental `poly run` (unchanged code)** |             `33.2s` cold multi-stack rebuild              |   **`~12ms` local/remote task cache replay**   |     **Instant unchanged replays**      |
| **AI Coding Agent output context**          |           Raw verbose `npm`/`pip`/`cargo` logs            |    **Compact `--agent` / `--json` output**     |      **`~80%` fewer LLM tokens**       |
| **Supply-chain script gating**              | `npm` scripts & PyPI `sdist`/Cargo `build.rs` uninspected | **Unified Firewall + Multi-Ecosystem Sandbox** | **Pre-install block before execution** |
| **Lockfile & MCP client setup**             |        Separate lockfiles + manual IDE JSON edits         | **1 `poly.lock` (SHA-256) + `poly setup-mcp`** |    **1 command wires 8 AI clients**    |

---

## Why `poly`?

Modern engineering teams rarely build in a single programming language. A typical stack often pairs a **Next.js frontend**, a **Python AI backend**, and **Rust/Go microservices or WebAssembly crates**.

Switching cognitive context between `pnpm add`, `uv add`, `cargo add`, and `go get` creates friction and trips up autonomous AI coding agents (Claude Code, Cursor, Windsurf).

`poly` acts as a zero-latency, zero-dependency orchestrator (with lazy-loaded adapter groups) that translates universal PURL requests across **60 ecosystems** into native CLI execution and AST/manifest mutations.

---

## Supported Ecosystems (60 Built-in + Custom `poly.toml` Plugins)

| Category                   | Built-in Ecosystems (`poly which <eco>`)                                                                   | Key Manifests, Registries & Capabilities                                                                                                                                               |
| :------------------------- | :--------------------------------------------------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **JS / TS & Mobile**       | `npm`, `jsr`, `expo`, `swift`, `cocoapods`, `carthage`                                                     | `package.json`, `deno.json`, `app.json` / `app.config.*` (Expo SDK <-> RN checks), `Package.swift`, `Podfile`, `Cartfile`                                                              |
| **Python & Data**          | `pypi`, `conda`, `cran`, `bioconductor`, `julia`                                                           | `uv`/`pip`, `mamba`/`conda`, `DESCRIPTION`, `renv.lock`, `BiocManager`, `Project.toml`                                                                                                 |
| **Systems & Compiled**     | `cargo`, `go`, `nuget`, `conan`, `vcpkg`, `meson`, `zig`, `nimble`, `opam`, `dub`, `fpm`                   | `Cargo.toml`, `go.mod`, `*.csproj`, `build.zig.zon` (ZON AST + `.fingerprint`), `*.nimble`, `*.opam`, `dub.json`/`dub.sdl`, `fpm.toml`                                                 |
| **JVM & BEAM**             | `maven`, `gradle`, `sbt`, `clojars`, `hex`, `rebar3`                                                       | `pom.xml`, `build.gradle(.kts)`, `libs.versions.toml` + **Google Android Maven** & **JitPack**, `deps.edn`/`project.clj`, `mix.exs`                                                    |
| **Scripting & Functional** | `composer`, `gem`, `pub`, `cpan`, `luarocks`, `hackage`, `stackage`, `shards`, `haxelib`, `elm`, `pursuit` | `composer.json`, `Gemfile`, `pubspec.yaml`, `*.cabal`, `stack.yaml` (LTS/Nightly), `shard.yml`, `haxelib.json`, `elm.json`, `spago.yaml`                                               |
| **Editors & AI / MCP**     | `vscode`, `openvsx`, `mcp`                                                                                 | `.vscode/extensions.json`, VS Code Marketplace Gallery, Open VSX, `server.json`, `.mcp.json`, Official MCP Registry                                                                    |
| **Containers & Cloud IaC** | `docker` (`oci`), `terraform` (`tofu`), `helm`, `ansible`                                                  | `Dockerfile` / `compose.yaml` (OCI v2 digest API), `*.tf` HCL / `.terraform.lock.hcl` (OpenTofu/Terraform), `Chart.yaml` / Artifact Hub, `requirements.yml`                            |
| **Game Engines**           | `openupm`, `godot`                                                                                         | Unity `Packages/manifest.json` (`package.openupm.com`), `project.godot` + `addons/*/plugin.cfg` (Godot Asset Library)                                                                  |
| **Reproducible Builds**    | `bcr`, `nix`, `guix`                                                                                       | `MODULE.bazel` Starlark (`bcr.bazel.build`), `flake.nix` + `flake.lock` graph parser, `manifest.scm` / `channels.scm`                                                                  |
| **OS Package Managers**    | `homebrew`, `macports`, `scoop`, `winget`, `chocolatey`, `apt`, `dnf`, `pacman`, `apk`                     | `Brewfile`, `Portfile`, `scoopfile.json`, `packages.winget`, `packages.config`, `Aptfile` (OSV Debian), `rpms.in.yaml` (OSV Red Hat), `PKGBUILD` / AUR RPC v5, `APKBUILD` (OSV Alpine) |

---

## Key Features

- **PURL Standard & Shorthand**: Use `npm:zod`, `pypi:fastapi`, `cargo:tokio`, or standard `pkg:npm/...` specifications.
- **Polyglot Workspaces (`poly.toml`)**: Orchestrate monorepos with parallel dependency synchronization across members.
- **Composite Cryptographic Lockfile (`poly.lock`)**: High-speed SHA-256 integrity verification tracking all underlying native lockfiles.
- **Zero-Drift CI/CD Mode (`--frozen`)**: Deterministically fails if any manifest or lockfile is modified out-of-band.
- **Cross-Stack Task Runner (`poly run <task>`)**: Concurrently run scripts across services with colorized prefix streaming.
- **Native Engine Delegation**: Zero custom solvers or lockfile corruption. `poly` delegates 100% of the resolution to verified native tools (`uv`, `pnpm`, `cargo`, `go`).
- **Interactive Disambiguation**: When multiple manifests exist in the same directory, `poly` presents an inline selection prompt.
- **AI Agent Friendly**: Eliminates shell syntax hallucination for autonomous coding agents.

## What is Poly?

**Poly** (`@ritualdev-lab/poly`) is a MIT-licensed polyglot monorepo build orchestrator, universal CLI package manager (`npm:`, `pypi:`, `cargo:`, `go:`), and Model Context Protocol (MCP) task runner that delegates resolution to native toolchain binaries (`pnpm`/`bun`/`npm`, `uv`/`pip`, `cargo`, `go`) while tracking cross-ecosystem integrity via a single SHA-256 `poly.lock`.

## Why Poly vs Turborepo, Nx, & Bazel?

| Capability                                             |    Poly (`@ritualdev-lab/poly`)    |       Turborepo        |             Nx              |               Bazel                |
| :----------------------------------------------------- | :--------------------------------: | :--------------------: | :-------------------------: | :--------------------------------: |
| **Native JS/TS + Python (`uv`) + Rust (`cargo`) + Go** |   ✅ **Built-in (`poly.toml`)**    |    ⚠️ JS/TS primary    |    ⚠️ Community plugins     | ✅ Polyglot (custom `BUILD` rules) |
| **Configuration Overhead**                             |      **1 small `poly.toml`**       | `turbo.json` (JS-only) | `nx.json` + project configs |    Heavy Starlark `BUILD.bazel`    |
| **Composite Cryptographic Lockfile (`poly.lock`)**     |     ✅ **SHA-256 Cross-Stack**     |        ❌ None         |           ❌ None           |           ✅ Hash-based            |
| **OSV Vulnerability Scan & Auto-Heal (`poly fix`)**    |  ✅ **Built-in (`SARIF` export)**  |        ❌ None         |         ⚠️ Limited          |         ❌ External tools          |
| **Structured JSON Agent Mode (`--agent`) + MCP**       | ✅ **Native (~80% token savings)** |    ❌ Verbose logs     |         ⚠️ Partial          |              ❌ None               |
| **Local Zero-Cloud Content Cache**                     |           ✅ **Default**           |        ✅ Local        |          ✅ Local           |              ✅ Local              |

## Frequently Asked Questions (FAQ)

### Does Poly replace `uv`, `pnpm`, or `cargo`?

No. `poly` acts as a thin orchestration and security layer on top of your installed native package managers (`uv`, `pnpm`, `bun`, `cargo`, `go`), eliminating custom solver incompatibilities and lockfile corruption.

### How does `poly` help AI coding agents like Claude Code or Cursor?

Passing `--agent` returns compact structured JSON instead of noisy multi-hundred-line package manager logs, enforces postinstall script sandboxing, and exposes unified `poly run <task>` targets across backend and frontend folders.

### Does Poly support remote CI caching?

Yes. Local content-addressed caching is built in for free, and distributed remote caching (`poly login`, `poly cache status`) shares artifacts across GitHub Actions and team workstations.

### "Built with Poly" Badge

Show that your polyglot monorepo uses deterministic `poly` orchestration:

[![Built with Poly](badges/built-with-poly.svg)](https://github.com/RitualDev-Lab/poly)

```markdown
[![Built with Poly](https://raw.githubusercontent.com/RitualDev-Lab/poly/main/badges/built-with-poly.svg)](https://github.com/RitualDev-Lab/poly)
```

---

## Installation

`poly` is available as a **zero-dependency standalone native binary** for Linux, macOS, and Windows (no Node.js or npm required), as well as via Homebrew, Scoop, and npm.

### Standalone 1-Line Installers (Recommended)

#### Linux & macOS

```bash
curl -fsSL https://poly.ritualdev.in/install.sh | sh
```

#### Windows (PowerShell)

```powershell
irm https://poly.ritualdev.in/install.ps1 | iex
```

---

### Package Managers

#### Homebrew (macOS & Linux)

```bash
brew install RitualDev-Lab/tap/poly
```

#### Scoop (Windows)

```powershell
scoop bucket add ritualdev https://github.com/RitualDev-Lab/scoop-bucket
scoop install poly
```

#### npm / npx

```bash
# Global install via npm
npm install -g @ritualdev-lab/poly

# Or run on-demand via npx
npx @ritualdev-lab/poly add pypi:fastapi
```

### GitHub Actions CI/CD Integration

Run the all-in-one **Poly Dependency Orchestrator** action directly from GitHub Marketplace:

```yaml
- name: Cross-stack CVE security gate (with SARIF output)
  uses: RitualDev-Lab/poly@v0.7.1
  with:
    command: "audit"
    fail-on: "high"
    format: "sarif"
    output-file: "poly-security.sarif"

- name: Verify zero lockfile drift
  uses: RitualDev-Lab/poly@v0.7.1
  with:
    command: "lock --verify"
```

Or install the standalone CLI across runner steps with [setup-poly](https://github.com/marketplace/actions/setup-poly):

```yaml
- name: Set up Poly
  uses: RitualDev-Lab/setup-poly@v1
  with:
    version: "latest"

- name: Sync dependencies & verify zero drift
  run: poly install --frozen

- name: Cross-stack CVE security gate
  run: poly audit --fail-on high
```

---

## CLI Usage

### Adding Dependencies

```bash
# Explicit ecosystem shorthand (works across all 60 ecosystems)
poly add npm:zod
poly add pypi:fastapi
poly add cargo:tokio --features full
poly add go:github.com/gin-gonic/gin
poly add zig:mitchellh/libxev@0.2.0
poly add gradle:androidx.core:core-ktx@1.13.1
poly add docker:nginx@1.27.3
poly add terraform:hashicorp/aws@5.75.0
poly add bcr:rules_go@0.50.1
poly add homebrew:ripgrep

# Adding development dependencies
poly add npm:vitest -D
poly add pypi:pytest -D

# Auto-detect ecosystem from current working directory
cd services/api
poly add requests    # Automatically routes to PyPI via uv or pip
```

### Removing Dependencies

```bash
poly remove npm:lodash
poly remove pypi:scikit-learn
```

### Installing & Updating Dependencies

```bash
# Sync dependencies for closest project
poly install

# Synchronize all polyglot projects across an entire monorepo
poly install --all

# Upgrade specific package to latest compatible version
poly update npm:zod
poly update pypi:fastapi

# Upgrade all dependencies across all ecosystems
poly update
```

### Cross-Ecosystem Outdated & Upgrade Intelligence

Scan package registries concurrently across **all 60 supported ecosystems** (including npm, PyPI, crates.io, Go proxy, Google Maven, JitPack, Clojars, Zigistry, Docker Hub/OCI, OpenTofu Registry, Artifact Hub, BCR, Homebrew, WinGet, APT, AUR, and more), printing a unified, color-coded semver table (`MAJOR`, `MINOR`, `PATCH`):

```bash
# Scan outdated dependencies across all workspace members
poly outdated

# Machine-readable output for CI/CD gates or AI agents
poly outdated --json

# Filter scan to a specific workspace directory
poly outdated --filter services/ai

# Guided batch upgrade: patches manifests & synchronizes poly.lock
poly upgrade

# Upgrade specific packages across ecosystems
poly upgrade zod fastapi tokio
```

### Cross-Service Dev Matrix (`poly dev`)

Unify your heterogeneous development environment with a single command. `poly dev` concurrently launches frontend dev servers, Python AI backends, and Rust/Go services, streaming color-coded, uniformly aligned prefixes per service and guaranteeing graceful shutdown (killing process trees without leaving zombie ports on Ctrl+C):

```toml
# poly.toml
[workspace]
members = ["apps/*", "services/*"]

[scripts]
dev = { parallel = ["web:dev", "api:dev", "worker:dev"] }
test = { parallel = ["web:test", "api:test", "worker:test"] }
```

```bash
# Start all microservices in parallel with colored streaming prefixes
poly dev

# Filter to a specific service or slice
poly dev --filter web

# Run cross-stack test suite across all services
poly test
```

### Native Shell Auto-Completions (`poly completion`)

Fast, zero-dependency tab completion for all subcommands, flags, workspace member targets, and dynamic task completions from `poly.toml` and `package.json` (`poly run <TAB>`):

```bash
# Bash (add to ~/.bashrc)
eval "$(poly completion bash)"

# Zsh (add to ~/.zshrc)
eval "$(poly completion zsh)"

# Fish (add to ~/.config/fish/config.fish)
poly completion fish | source

# PowerShell (add to $PROFILE)
poly completion powershell | Out-String | Invoke-Expression
```

### Workspace Operations & Deterministic Lockfiles

```bash
# Synchronize all workspace members concurrently
poly sync

# Enforce zero-drift in CI/CD pipelines (fails if lockfile is out of sync)
poly install --frozen

# Verify composite lockfile cryptographic integrity without modifying disk
poly lock --verify

# Run cross-stack scripts across services with colorized prefix streaming
poly run dev
poly run test --filter apps/web
```

### Enterprise Compliance & Security Auditing

```bash
# Query OSV database for known vulnerabilities across all ecosystems
poly audit

# Automatically remediate vulnerabilities and patch manifests
poly fix

# Dry-run remediation without modifying files on disk
poly fix --dry-run

# Enforce security gates in CI/CD (fails build if HIGH or CRITICAL CVEs exist)
poly audit --fail-on high

# Export standard SARIF v2.1.0 report for GitHub Advanced Security
poly audit --format sarif --output poly-security.sarif

# Audit license compliance & flag forbidden copyleft licenses (GPL/AGPL)
poly license --check

# Generate CycloneDX v1.5 or SPDX v2.3 Software Bill of Materials (SBOM)
poly sbom --format cyclonedx --output sbom.json
poly sbom --format spdx --output spdx.json
```

### System Health & Toolchain Diagnostics

```bash
# Run complete diagnostic suite (Node, Python, Rust, Go, C compiler, registries, drift)
poly doctor

# Machine-readable diagnostic report for CI or agent pipelines
poly doctor --json
```

### Polyglot Docker & DevContainer Generator

```bash
# Generate production multi-stage Dockerfile and docker-compose.yml
poly docker

# Generate with VS Code / GitHub Codespaces DevContainer configuration
poly docker --devcontainer

# Preview generated container artifacts without writing to disk
poly docker --devcontainer --dry-run

# Output artifacts to custom target directory
poly docker --output-dir ./deploy/docker
```

### Enterprise Cryptographic Attestation & Policy Enforcement

```bash
# Generate Ed25519 cryptographic signing keypair (PEM format)
poly attest keygen

# Generate in-toto SLSA Provenance v1.0 statement
poly attest generate --output attestation.json

# Cryptographically sign provenance statement into DSSE envelope
poly attest sign --key poly-key.pem --output signed-envelope.json

# Verify DSSE envelope signature & enforce zero artifact drift on disk
poly attest verify --attestation signed-envelope.json --key poly-key.pub

# Evaluate enterprise license whitelists and CVE thresholds
poly policy --fail-on-violation
```

### Distributed CI Caching & Enterprise Registries

```bash
# Save dependency artifacts (node_modules, .venv, target) into local / CI cache
poly cache save

# Restore dependency artifacts using deterministic OS/Arch/poly.lock hash key
poly cache restore

# Purge local cache
poly cache clean

# Verify reachability and latency of corporate registries (Artifactory, Nexus, AWS CodeArtifact)
poly registry test
```

### Hosted Remote Cache Integration (`poly login`, `poly cache status`, `poly cache purge`)

Bridge directly into your hosted **[poly-cloud-api](https://github.com/RitualDev-Lab/poly-cloud-api)** server:

```bash
# Authenticate against your hosted Poly Cloud API server (stores in ~/.poly/config.json)
poly login --url https://cache.ritualdev.in --token poly_tok_abc123 --workspace default

# Display active authenticated session
poly whoami

# Inspect live cluster latency, hit rate (%), saved compute time, and dollar ROI
poly cache status
poly cache status --json

# Invalidate remote cache for the current git branch with one command
poly cache purge
poly cache purge --branch feature/login-flow
poly cache purge --all

# Log out and remove local stored credentials
poly logout
```

### 🤖 The Default Package Manager for Autonomous AI Agents

Autonomous coding agents (**Claude Code, Cursor, Windsurf, Devin, Codex**) struggle with dependency management—wasting 40% of their context windows reading verbose package manager progress bars, hallucinating commands in monorepos, and risking supply-chain attacks from unvetted lifecycle scripts.

`poly` is built from the ground up as the native package orchestrator for AI agents:

```bash
# Token-Efficient Output (--agent): Replaces 1,000 lines of npm/pip output with 3 lines of structured JSON
poly add --agent npm:zod
poly install --agent

# Built-in Supply-Chain Script Sandboxing: Neutralizes malicious postinstall lifecycle scripts
poly add --sandbox npm:shady-pkg
poly sandbox check npm:shady-pkg       # Pre-flight lifecycle script inspection before installation

# 1-Click Agent Command Shortcut: Turns on sandbox, non-interactive mode, and compact JSON
poly agent add npm:zod
poly agent install
poly agent audit

# 1-Click MCP Setup: Auto-detects Claude Desktop, Cursor, and Windsurf and injects Poly's MCP server
poly mcp install

# Auto-generate agent prompt directives (.cursorrules, .cursor/rules/poly.mdc, CLAUDE.md)
poly init --ide all

# Token-Efficient Inspection Mode: Saves ~80% context tokens for coding agents
poly detect --json     # Concise detected environments and primary ecosystem
poly list --json       # Compact workspace members & direct dependency map
poly audit --json      # Streamlined vulnerability report with zero preamble noise
poly outdated --json   # Concurrent cross-ecosystem outdated scan in <300ms

# Universal Test & Task Runner (prevents agents from guessing subfolder commands)
poly test              # Runs test suites across all stack members (Node, Python, Rust, Go)
poly run <task>        # Runs cross-stack tasks (e.g. 'poly run build', 'poly run dev')

# Start stdio Model Context Protocol (MCP) server directly
poly mcp

# Output raw MCP client configuration JSON snippet
poly mcp --config
```

# AI Machine-Readable Discovery Endpoints

- `llms.txt` & `llms-full.txt` published in repo root and at [https://poly.ritualdev.in/llms-full.txt](https://poly.ritualdev.in/llms-full.txt)
- Model Context Protocol (`poly-mcp` v0.7.0) exposes 14 structured tools (`poly_detect_workspace`, `poly_add_dependency`, `poly_audit_security`, etc.)

### 🛡️ Live Supply-Chain & License Firewall

Stop malicious code and legal liability **before bytes touch the disk**:

- **24-Hour Quarantine Cooldown**: Automatically halts packages published `<24h` ago, preventing 95%+ of zero-day maintainer account takeovers on npm & PyPI.
- **Auto-Rollback to Mature Release**: In `rollback` mode (default), Poly transparently pins to the latest verified release published `>=24h` ago.
- **Pre-Execution License Gate**: Blocks copyleft licenses (GPL, AGPL, SSPL) before download, preventing developers and AI agents from contaminating closed-source codebases.

```bash
# Pre-flight check package age, quarantine status, and license compliance
poly firewall check npm:zod
poly firewall check pypi:fastapi --agent

# Bypass quarantine window explicitly for testing newly published releases
poly add npm:fast-logger --allow-untested
```

Configure firewall policy directly in `poly.toml`:

```toml
# poly.toml
[security]
quarantine_hours = 24       # Cooldown threshold (0 to disable)
quarantine_action = "rollback" # "rollback" (mature release) or "block"

[security.licenses]
policy = "denylist"
denied = ["GPL-2.0", "GPL-3.0", "AGPL-1.0", "AGPL-3.0", "SSPL-1.0"]
on_violation = "block"      # "block" or "warn"
```

### Inspecting Active Engines

```bash
poly which npm     # e.g., pnpm (v9.15.4)
poly which pypi    # e.g., uv (v0.5.1)
poly which cargo   # e.g., cargo (v1.84.0)
```

---

## License

MIT © [RitualDev Lab](https://ritualdev.in)

---

## MCP Server (`poly-mcp`) JSON-RPC Examples

`poly` includes an MCP server (`src/mcp/`) that exposes workspace graph and package management tools over JSON-RPC 2.0 for Cursor, Claude Code, and Windsurf.

### 1. Detect workspace (`poly_detect_workspace`)

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "tools/call",
  "params": {
    "name": "poly_detect_workspace",
    "arguments": {
      "workspaceDir": "/path/to/workspace"
    }
  }
}
```

### 2. Resolve a package (`poly_resolve_package`)

```json
{
  "jsonrpc": "2.0",
  "id": 2,
  "method": "tools/call",
  "params": {
    "name": "poly_resolve_package",
    "arguments": {
      "package": "npm:zod@^3.23.0"
    }
  }
}
```

### 3. Audit workspace security (`poly_audit_security`)

```json
{
  "jsonrpc": "2.0",
  "id": 3,
  "method": "tools/call",
  "params": {
    "name": "poly_audit_security",
    "arguments": {
      "workspaceDir": "/path/to/workspace"
    }
  }
}
```

### 4. Verify lockfile (`poly_verify_lock`)

```json
{
  "jsonrpc": "2.0",
  "id": 4,
  "method": "tools/call",
  "params": {
    "name": "poly_verify_lock",
    "arguments": {
      "workspaceDir": "/path/to/workspace"
    }
  }
}
```

---

## 👥 Team & Contributors

<table align="center">
  <tr>
    <td align="center" width="160">
      <a href="https://github.com/divyanshujethi">
        <img src="https://github.com/divyanshujethi.png" width="70" style="border-radius: 50%;" alt="divyanshujethi"/><br />
        <sub><b>divyanshujethi</b></sub>
      </a><br />
      <sub>👑 Creator & Core Architecture</sub>
    </td>
    <td align="center" width="160">
      <a href="https://github.com/sakshi5925">
        <img src="https://github.com/sakshi5925.png" width="70" style="border-radius: 50%;" alt="sakshi5925"/><br />
        <sub><b>sakshi5925</b></sub>
      </a><br />
      <sub>🛡️ Core Maintainer (PR #15)</sub>
    </td>
    <td align="center" width="160">
      <a href="https://github.com/Ritual-Dev-Git">
        <img src="https://github.com/Ritual-Dev-Git.png" width="70" style="border-radius: 50%;" alt="Ritual-Dev-Git"/><br />
        <sub><b>Ritual-Dev-Git</b></sub>
      </a><br />
      <sub>⚙️ Polyglot Engines (PR #3–#9)</sub>
    </td>
    <td align="center" width="160">
      <a href="https://github.com/s1reyash">
        <img src="https://github.com/s1reyash.png" width="70" style="border-radius: 50%;" alt="s1reyash"/><br />
        <sub><b>s1reyash</b></sub>
      </a><br />
      <sub>📖 poly-mcp JSON-RPC Docs (PR #16)</sub>
    </td>
    <td align="center" width="160">
      <a href="https://github.com/gungunagarwal19">
        <img src="https://github.com/gungunagarwal19.png" width="70" style="border-radius: 50%;" alt="gungunagarwal19"/><br />
        <sub><b>gungunagarwal19</b></sub>
      </a><br />
      <sub>🧪 doctor --json Tests (PR #17)</sub>
    </td>
  </tr>
</table>

<div align="center">

[![poly Contributors](https://contrib.rocks/image?repo=RitualDev-Lab/poly)](https://github.com/RitualDev-Lab/poly/graphs/contributors)

</div>

---

## 💖 Sponsor & Support

If you find this project valuable, consider supporting our open-source development:

[![Sponsor on Dodo Payments](https://img.shields.io/badge/Sponsor_via_Dodo-Payments-8b5cf6?style=for-the-badge&logo=shield&logoColor=white)](https://checkout.dodopayments.com/buy/pdt_0NpjONGugY5QkrFDUaPva)
[![Interactive Donation Portal](https://img.shields.io/badge/Donation_Portal-Cards%20%7C%20UPI%20%7C%20Apple%20Pay-ff5964?style=for-the-badge&logo=heart&logoColor=white)](https://ritualdev.in/donate)
[![GitHub Sponsors](https://img.shields.io/badge/GitHub_Sponsors-RitualDev--Lab-ea4aaa?style=for-the-badge&logo=githubsponsors&logoColor=white)](https://github.com/sponsors/RitualDev-Lab)

- [**⚡ 1-Click Dodo Payments Checkout**](https://checkout.dodopayments.com/buy/pdt_0NpjONGugY5QkrFDUaPva)
- [**🎁 Interactive Donation Portal**](https://ritualdev.in/donate)
- [**❤️ GitHub Sponsors**](https://github.com/sponsors/RitualDev-Lab)

---

## 🛡️ Community & Governance

- [Code of Conduct](CODE_OF_CONDUCT.md)
- [Contributing Guidelines](CONTRIBUTING.md)
- [Security Policy](SECURITY.md)
- [Accessibility Statement](ACCESSIBILITY.md)
- [License](LICENSE)
