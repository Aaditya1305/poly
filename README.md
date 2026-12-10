# poly ⚡

> **The AI-Agent-Native Polyglot Package & Task Orchestrator (`v0.7.2`)**  
> Built for **Claude Code, Cursor, Windsurf, and polyglot teams**: cut **~80% of dependency LLM context tokens** with 3-line structured JSON, enforce a **24-Hour Quarantine Cooldown firewall** against zero-day npm/PyPI attacks, and sandbox unsafe lifecycle/build hooks across **60 ecosystems** in a single `poly.lock`.

[![CI](https://github.com/RitualDev-Lab/poly/actions/workflows/ci.yml/badge.svg)](https://github.com/RitualDev-Lab/poly/actions)
[![Open in GitHub Codespaces](https://img.shields.io/badge/Playground-GitHub_Codespaces-181717?style=flat-square&logo=github)](https://codespaces.new/RitualDev-Lab/poly?quickstart=1)
[![Open in StackBlitz](https://img.shields.io/badge/Playground-StackBlitz-1389FD?style=flat-square&logo=stackblitz&logoColor=white)](https://stackblitz.com/github/RitualDev-Lab/poly/tree/main/examples/polyglot-playground?file=poly.toml&terminal=npx%20-y%20@ritualdev-lab/poly%20doctor)
[![npm](https://img.shields.io/npm/v/@ritualdev-lab/poly?style=flat-square&color=cb3837&logo=npm)](https://www.npmjs.com/package/@ritualdev-lab/poly)
[![PyPI](https://img.shields.io/pypi/v/poly-build?style=flat-square&color=3775A9&logo=pypi&logoColor=white)](https://pypi.org/project/poly-build/)
[![GitHub Marketplace](https://img.shields.io/badge/GitHub_Marketplace-Poly_Orchestrator-2563eb?style=flat-square&logo=githubactions&logoColor=white)](https://github.com/marketplace/actions/poly-dependency-orchestrator)
[![Glama MCP](https://img.shields.io/badge/Glama-MCP_Server-8b5cf6?style=flat-square)](https://glama.ai/mcp/servers/@RitualDev-Lab/poly)
[![Web Platform](https://img.shields.io/badge/Docs-poly.ritualdev.in-38bdf8?style=flat-square)](https://poly.ritualdev.in)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg?style=flat-square)](LICENSE)
[![GitHub Sponsors](https://img.shields.io/badge/Sponsor-RitualDev--Lab-ea4aaa?style=flat-square&logo=githubsponsors&logoColor=white)](https://github.com/sponsors/RitualDev-Lab)

---

### 10-Second AI Agent & Supply-Chain Security Demo (No Clone Required)

```bash
# 1. Agent-safe dependency install: ~80% fewer LLM tokens + 24h quarantine + sandbox
npx -y @ritualdev-lab/poly agent add npm:zod

# 2. Check package age, 24-hour quarantine status & copyleft license firewall
npx -y @ritualdev-lab/poly firewall check pypi:fastapi --agent

# 3. 1-command MCP setup for Claude Code/Desktop, Cursor, Windsurf, Cline, Copilot, Codex & Antigravity
npx -y @ritualdev-lab/poly setup-mcp

# 4. Diagnose all local runtimes & auto-fix toolchain hints
npx -y @ritualdev-lab/poly doctor --fix
```

To preview the Poly MCP entry in Zed without writing to settings, run
`poly setup-mcp --client zed --dry-run`. Run `poly mcp install --client zed`
to apply it. The installer preserves other Zed settings and JSONC comments.

<p align="center">
  <img src="assets/demo.gif" alt="Side-by-side comparison: raw npm logs vs poly agent add 3-line JSON and blocked postinstall" width="900" />
</p>

> Recorded flow ([`assets/demo.tape`](assets/demo.tape)): left pane shows verbose `npm` output (`~18,400` tokens) executing an unvetted `postinstall` script; right pane shows `poly agent add` enforcing the **24-hour quarantine firewall**, blocking `curl | sh`, and returning clean JSON.

### Hard Benchmarks: Before vs After

| Workflow Metric                             |                     Without `poly`                     |                      With `poly`                      |             Measured Gain              |
| :------------------------------------------ | :----------------------------------------------------: | :---------------------------------------------------: | :------------------------------------: |
| **AI Coding Agent output context**          |          Raw verbose `npm`/`pip`/`cargo` logs          |    **Compact 3-line JSON (`--agent` / `--json`)**     |      **`~80%` fewer LLM tokens**       |
| **Zero-day supply-chain gating**            | `npm` scripts, PyPI `sdist`, Cargo `build.rs` run live | **24h Quarantine Cooldown + Multi-Ecosystem Sandbox** | **Blocks <24h releases & shady hooks** |
| **Incremental `poly run` (unchanged code)** |            `33.2s` cold multi-stack rebuild            |      **`~12ms` local/remote task cache replay**       |     **Instant unchanged replays**      |
| **MCP client & lockfile wiring**            |       Separate lockfiles + manual IDE JSON edits       |    **1 `poly.lock` (SHA-256) + `poly setup-mcp`**     |    **1 command wires 8 AI clients**    |

---

## Instant Browser Playground (Next.js + FastAPI + Rust)

Click **[GitHub Codespaces](https://codespaces.new/RitualDev-Lab/poly?quickstart=1)** or **[StackBlitz](https://stackblitz.com/github/RitualDev-Lab/poly/tree/main/examples/polyglot-playground?file=poly.toml&terminal=npx%20-y%20@ritualdev-lab/poly%20doctor)** to open the pre-loaded [`examples/polyglot-playground`](examples/polyglot-playground) monorepo and run:

```bash
cd examples/polyglot-playground
npx -y @ritualdev-lab/poly doctor
npx -y @ritualdev-lab/poly list --json
npx -y @ritualdev-lab/poly run dev
```

---

## Why AI Agents & Security Teams Use `poly`

Autonomous coding agents (**Claude Code, Cursor, Windsurf, Devin, Codex**) waste context reading verbose progress bars, guess subfolder test/dev commands in polyglot repos, and run dangerous install hooks. `poly` acts as a thin, zero-dependency orchestration & security boundary above native tools (`uv`, `pnpm`, `bun`, `cargo`, `go`):

1. **Structured Agent Mode (`poly agent`, `--agent`, `--json`)**: Replaces multi-hundred-line package manager output with compact machine-readable JSON (`~80%` token savings) and runs `poly-mcp` over stdio (14 MCP tools) configured in one shot via `poly setup-mcp`.
2. **24-Hour Quarantine Cooldown & Pre-Install Sandbox**: Automatically halts releases published `<24h` ago (rolling back to mature releases or blocking with `QUARANTINE_VIOLATION`), inspects npm `postinstall`, PyPI `sdist` (`setup.py`), Cargo `build.rs`, and RubyGems extensions pre-install, and enforces license denylists (`GPL`, `AGPL`, `SSPL`).
3. **Incremental Cross-Stack Task Graph (`poly run`) & `poly.lock`**: Computes SHA-256 composite lockfiles across languages and replays unchanged TypeScript/Python/Rust/Go tasks in milliseconds locally or via [`poly-cloud-api`](https://github.com/RitualDev-Lab/poly-cloud-api).

### Why Poly vs Turborepo, Nx, & Bazel?

| Capability                                             |     Poly (`@ritualdev-lab/poly`)     |    Turborepo     |          Nx          |          Bazel          |
| :----------------------------------------------------- | :----------------------------------: | :--------------: | :------------------: | :---------------------: |
| **Native JS/TS + Python (`uv`) + Rust (`cargo`) + Go** |    ✅ **Built-in (`poly.toml`)**     | ⚠️ JS/TS primary | ⚠️ Community plugins | ✅ Custom `BUILD` rules |
| **Structured JSON Agent Mode (`--agent`) + MCP**       | ✅ **Native (`~80%` token savings)** | ❌ Verbose logs  |      ⚠️ Partial      |         ❌ None         |
| **24h Quarantine Firewall + Lifecycle Sandbox**        |   ✅ **Built-in pre-install gate**   |     ❌ None      |       ❌ None        |       ❌ External       |
| **OSV Vulnerability Scan & Auto-Heal (`poly fix`)**    |   ✅ **Built-in (`SARIF` export)**   |     ❌ None      |      ⚠️ Limited      |       ❌ External       |
| **Composite Cryptographic Lockfile (`poly.lock`)**     |      ✅ **SHA-256 Cross-Stack**      |     ❌ None      |       ❌ None        |      ✅ Hash-based      |
| **Local Zero-Cloud Content Cache**                     |            ✅ **Default**            |     ✅ Local     |       ✅ Local       |        ✅ Local         |

---

## Installation & CI/CD

### Standalone Native Binaries (No Node.js Required) & Package Managers

```bash
# Linux & macOS standalone binary
curl -fsSL https://poly.ritualdev.in/install.sh | sh

# Windows (PowerShell)
irm https://poly.ritualdev.in/install.ps1 | iex

# Homebrew / Scoop / npm / PyPI
brew install RitualDev-Lab/tap/poly
npm install -g @ritualdev-lab/poly
pip install poly-build
```

### GitHub Actions Security Gate

```yaml
- name: Cross-stack CVE security gate (with SARIF output)
  uses: RitualDev-Lab/poly@v0.7.2
  with:
    command: "audit"
    fail-on: "high"
    format: "sarif"
    output-file: "poly-security.sarif"

- name: Verify zero lockfile drift
  uses: RitualDev-Lab/poly@v0.7.2
  with:
    command: "lock --verify"
```

Or use [RitualDev-Lab/setup-poly](https://github.com/marketplace/actions/setup-poly) (`uses: RitualDev-Lab/setup-poly@v1`) across multi-step workflows.

---

## 60 Supported Ecosystems (Quick Overview)

`poly` supports **60 ecosystems** across 10 domains out of the box with zero custom solver bugs—see [`docs/ECOSYSTEMS.md`](docs/ECOSYSTEMS.md) for the full matrix (`npm`, `pypi`, `cargo`, `go`, `nuget`, `maven`, `gradle`, `zig`, `docker`, `terraform`, `helm`, `nix`, `guix`, `bcr`, `homebrew`, `scoop`, `apt`, `pacman`, `mcp`, `vscode`, and more).

<details>
<summary>Expand full 60-ecosystem reference table</summary>

| Category                   | Built-in Ecosystems (`poly which <eco>`)                                                                   | Key Manifests & Registries                                                                    |
| :------------------------- | :--------------------------------------------------------------------------------------------------------- | :-------------------------------------------------------------------------------------------- |
| **JS / TS & Mobile**       | `npm`, `jsr`, `expo`, `swift`, `cocoapods`, `carthage`                                                     | `package.json`, `deno.json`, `app.json`, `Package.swift`, `Podfile`, `Cartfile`               |
| **Python & Data**          | `pypi`, `conda`, `cran`, `bioconductor`, `julia`                                                           | `uv`/`pip`, `mamba`/`conda`, `DESCRIPTION`, `renv.lock`, `Project.toml`                       |
| **Systems & Compiled**     | `cargo`, `go`, `nuget`, `conan`, `vcpkg`, `meson`, `zig`, `nimble`, `opam`, `dub`, `fpm`                   | `Cargo.toml`, `go.mod`, `*.csproj`, `build.zig.zon`, `*.nimble`, `*.opam`, `dub.json`         |
| **JVM & BEAM**             | `maven`, `gradle`, `sbt`, `clojars`, `hex`, `rebar3`                                                       | `pom.xml`, `build.gradle(.kts)`, `libs.versions.toml`, `deps.edn`, `mix.exs`                  |
| **Scripting & Functional** | `composer`, `gem`, `pub`, `cpan`, `luarocks`, `hackage`, `stackage`, `shards`, `haxelib`, `elm`, `pursuit` | `composer.json`, `Gemfile`, `pubspec.yaml`, `*.cabal`, `stack.yaml`, `elm.json`               |
| **Editors & AI / MCP**     | `vscode`, `openvsx`, `mcp`                                                                                 | `.vscode/extensions.json`, VS Code Marketplace, Open VSX, `server.json`, `.mcp.json`          |
| **Containers & Cloud IaC** | `docker` (`oci`), `terraform` (`tofu`), `helm`, `ansible`                                                  | `Dockerfile`, `compose.yaml`, `*.tf`, `.terraform.lock.hcl`, `Chart.yaml`, `requirements.yml` |
| **Game Engines**           | `openupm`, `godot`                                                                                         | Unity `Packages/manifest.json`, `project.godot`, `addons/*/plugin.cfg`                        |
| **Reproducible Builds**    | `bcr`, `nix`, `guix`                                                                                       | `MODULE.bazel`, `flake.nix` + `flake.lock`, `manifest.scm`                                    |
| **OS Package Managers**    | `homebrew`, `macports`, `scoop`, `winget`, `chocolatey`, `apt`, `dnf`, `pacman`, `apk`                     | `Brewfile`, `Portfile`, `scoopfile.json`, `packages.winget`, `Aptfile`, `PKGBUILD`            |

</details>

---

## Core AI Agent, Firewall & Workspace Workflows

See [`docs/CLI_REFERENCE.md`](docs/CLI_REFERENCE.md) for all commands (`add`, `remove`, `outdated`, `upgrade`, `docker`, `attest`, `cache`, `login`, `completion`, `mcp` JSON-RPC examples).

```bash
# AI Agent safe workflows (~80% fewer tokens)
poly agent add npm:zod
poly agent install
poly agent audit

# Live supply-chain firewall & sandbox policy (24h quarantine cooldown)
poly firewall check npm:zod
poly sandbox check pypi:fastapi
poly add npm:fast-logger --allow-untested    # Explicit quarantine bypass

# Incremental polyglot task caching & parallel dev matrix
poly run build --affected
poly dev
poly audit --format sarif --output poly-security.sarif
```

```toml
# poly.toml — declarative workspace + supply-chain policy
[workspace]
members = ["apps/*", "services/*"]

[security]
quarantine_hours = 24          # 0 to disable
quarantine_action = "rollback" # "rollback" or "block"

[security.licenses]
policy = "denylist"
denied = ["GPL-2.0", "GPL-3.0", "AGPL-1.0", "AGPL-3.0", "SSPL-1.0"]
on_violation = "block"
```

<details>
<summary>MCP Server (`poly-mcp` v0.7.2) 14 Tools & Discovery Endpoints (`llms.txt`, `smithery.yaml`, `glama.json`)</summary>

- `llms.txt` & `llms-full.txt` published at repo root and [https://poly.ritualdev.in/llms-full.txt](https://poly.ritualdev.in/llms-full.txt)
- Model Context Protocol (`poly-mcp` via `poly mcp`) exposes 14 structured tools (`poly_detect_workspace`, `poly_resolve_package`, `poly_add_dependency`, `poly_audit_security`, `poly_verify_lock`, etc.) configured via `smithery.yaml`, `glama.json`, and `server.json`.

</details>

---

## Frequently Asked Questions (FAQ)

### Does Poly replace `uv`, `pnpm`, or `cargo`?

No. `poly` acts as a thin orchestration and security layer above your installed native package managers (`uv`, `pnpm`, `bun`, `cargo`, `go`), eliminating custom solver incompatibilities and lockfile corruption.

### How does `poly` help AI coding agents like Claude Code or Cursor?

Passing `--agent` (or using `poly agent ...` / `poly mcp`) replaces noisy verbose package manager logs with compact 3-line JSON (`~80%` fewer tokens), blocks `<24h` quarantined releases, sandboxes postinstall/build hooks, and gives agents one `poly run <task>` entrypoint.

### "Built with Poly" Badge

[![Built with Poly](badges/built-with-poly.svg)](https://github.com/RitualDev-Lab/poly)

```markdown
[![Built with Poly](https://raw.githubusercontent.com/RitualDev-Lab/poly/main/badges/built-with-poly.svg)](https://github.com/RitualDev-Lab/poly)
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

[![Sponsor on Dodo Payments](https://img.shields.io/badge/Sponsor_via_Dodo-Payments-8b5cf6?style=for-the-badge&logo=shield&logoColor=white)](https://checkout.dodopayments.com/buy/pdt_0NpjONGugY5QkrFDUaPva)
[![Interactive Donation Portal](https://img.shields.io/badge/Donation_Portal-Cards%20%7C%20UPI%20%7C%20Apple%20Pay-ff5964?style=for-the-badge&logo=heart&logoColor=white)](https://ritualdev.in/donate)
[![GitHub Sponsors](https://img.shields.io/badge/GitHub_Sponsors-RitualDev--Lab-ea4aaa?style=for-the-badge&logo=githubsponsors&logoColor=white)](https://github.com/sponsors/RitualDev-Lab)

---

## 🛡️ Community & Governance

- [Code of Conduct](CODE_OF_CONDUCT.md) · [Contributing Guidelines](CONTRIBUTING.md) · [Security Policy](SECURITY.md) · [Accessibility Statement](ACCESSIBILITY.md) · [License (MIT)](LICENSE)
