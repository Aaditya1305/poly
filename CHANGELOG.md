# Changelog

All notable changes to **Poly** (`@ritualdev-lab/poly` / `poly-build`) are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [0.7.2] - 2026-12-08

### Added

- **Multi-Ecosystem Pre-Install Security Gate & Sandbox Scanning**: Expanded `evaluateSandboxGate` beyond npm to inspect PyPI `sdist` (`setup.py` / source-only releases), Cargo `lib_links` / `build.rs` C-FFI hooks, and RubyGems native `extconf` extensions, wired alongside `SupplyChainFirewall` across both `poly add` and `poly update`.
- **Incremental Polyglot Task-Output Caching (`poly run`)**: Keyed task outputs and captured logs in `src/cache/` by member source hashes, `poly.lock`, and transitive upstream dependency graphs (`--no-cache`, local disk, and `poly-cloud-api` replay).
- **`poly doctor --fix`, `poly setup-mcp` & `poly init --mcp`**: Interactive and automated platform remediation for missing toolchains (`uv`, `pnpm`, `rustup`, `go`, `poly.lock` drift reconciliation) plus 1-command MCP wiring for Claude Code, Claude Desktop, Cursor, Windsurf, Cline, GitHub Copilot, OpenAI Codex, and Antigravity.
- **Release & Supply-Chain Integrity**: Added Cosign keyless checksum signatures (`checksums.txt.sigstore.json`) and SLSA Build Provenance v2 attestations to `release-binaries.yml`, included `LICENSE` in npm `files`, aligned `server.json` with `runtimeHint: "npx"` and `packageArguments: ["mcp"]`, and synced all manifests (`package.json`, `server.json`, `pyproject.toml`) to `0.7.2`.

## [0.7.1] - 2026-12-07

### Changed

- **Modularization & Security Hardening**: Split CLI, outdated fetchers, workspace extractors, and registry HTTP helpers; hardened keychain/OIDC auth, firewall SPDX allowlist/quarantine enforcement, and MCP workspace boundary containment; added CodeQL, OpenSSF Scorecard, OSV/Gitleaks CI workflows, Dependabot, and SHA-pinned Actions.

## [0.7.0] - 2026-12-07

### Added

- **60 Built-in Ecosystems across Phases 6–10** (all lazy-loaded with zero external runtime dependencies):
  - **Phase 6 (Editor Marketplaces, MCP & Data/Android Feeds)**: `vscode`, `openvsx`, `mcp`, `bioconductor`, `stackage` (`stack.yaml`), `expo` (SDK <-> React Native compatibility checker + `app.json`/`app.config.*`), plus Google Android Maven (`dl.google.com/dl/android/maven2`) and JitPack (`jitpack.io`) inside Maven/Gradle mutators and outdated checks.
  - **Phase 7 (Remaining Languages & Compilers)**: `nimble`, `opam`, `dub` (`dub.json` & `dub.sdl`), `shards`, `haxelib`, `fpm`, `zig` (`build.zig.zon` ZON AST mutator + `.fingerprint` tracking), `clojars` (`deps.edn` & `project.clj`), `elm` (`elm.json` exact version map), and `pursuit` (`spago.yaml`).
  - **Phase 8 (Containers, Cloud/IaC & Game Dev)**: `docker` / `oci` (OCI v2 manifest digest HEAD check + `Dockerfile`/`compose.yaml`), `terraform` / `opentofu` (HCL mutator + `.terraform.lock.hcl` parser), `helm` (`Chart.yaml` + Artifact Hub API), `ansible` (`requirements.yml`), `openupm` (`Packages/manifest.json` scopedRegistries), and `godot` (`project.godot` + `plugin.cfg`).
  - **Phase 9 (Reproducible & Declarative Builds)**: `bcr` (`MODULE.bazel` Starlark mutator + `bcr.bazel.build`), `nix` (`flake.nix` + `flake.lock` JSON graph parser), and `guix` (`manifest.scm` + `channels.scm`).
  - **Phase 10 (OS & System Package Managers)**: `homebrew` (`Brewfile`), `macports` (`Portfile`), `scoop` (`scoopfile.json`), `winget` (`packages.winget`), `chocolatey` (`packages.config`), `apt` (`Aptfile` + OSV `Debian`), `dnf` (`rpms.in.yaml` + OSV `Red Hat`), `pacman` (`PKGBUILD` / AUR RPC v5 + OSV `Arch Linux`), and `apk` (`APKBUILD` + OSV `Alpine`).
- Updated MCP tool schemas (`poly-mcp` v0.7.0), CLI help text, `llms.txt`, `llms-full.txt`, `CLAUDE.md`, `.cursorrules`, and `.cursor/rules/poly.mdc`.

## [0.6.3] - 2026-12-06

### Added

- Phase 5 long-tail scripting engines (`hackage`, `cran`, `cpan`, `luarocks`), custom `[engines.custom.*]` plugin loader, lazy adapter loading, `doctor --json` toolchain tests, and `poly-mcp` JSON-RPC examples.
- `badges/built-with-poly.svg` badge and feature comparison matrix in `README.md`.

## [0.6.2] - 2026-11-24

### Added

- Polyglot dependency orchestration (`npm`/`pnpm`/`bun`, PyPI/`uv`, Cargo, Go Modules), deterministic `poly.lock`, OSV vulnerability auditing + SARIF export, `--agent` compact JSON mode, and Winget / Homebrew / Scoop / PyPI distribution.
