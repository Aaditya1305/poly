# CLAUDE.md — Polyglot Repository Guidelines (poly v0.7.0)

This repository is managed by **Poly** (`poly`), the universal polyglot package manager and orchestrator supporting **60 built-in ecosystems** across Languages, Containers, IaC, Reproducible Builds, Editors, MCP Registries, Game Engines, and OS Package Managers.

## Critical Rules for Autonomous Coding Agents:

1. **Never guess or invoke native package managers directly**:
   - ❌ Do NOT run `npm install`, `pnpm add`, `yarn add`, `pip install`, `uv add`, `cargo add`, or raw container/IaC package writes in subdirectories.
   - ✔ ALWAYS use `poly add --agent`, `poly remove`, and `poly sync`.

2. **Package Management Commands (Token-Saving & Sandboxed)**:
   - **Add Dependency**: `poly add <ecosystem>:<package>` (use `--agent` for token savings & sandboxing)
     - Node.js / JSR / Expo: `poly add --agent npm:zod`, `poly add --agent expo:expo-camera`
     - Python / R / Bioconductor: `poly add --agent pypi:fastapi`, `poly add --agent bioc:DESeq2`
     - Rust / Go / Zig / Nim / OCaml / D / Fortran: `poly add --agent cargo:tokio`, `poly add --agent go:github.com/gin-gonic/gin`, `poly add --agent zig:mitchellh/libxev@0.2.0`
     - JVM / Android / Clojure: `poly add --agent gradle:androidx.core:core-ktx@1.13.1`, `poly add --agent clojars:metosin/reitit@0.7.2`
     - Containers & Cloud / IaC: `poly add --agent docker:nginx@1.27.3`, `poly add --agent terraform:hashicorp/aws@5.75.0`, `poly add --agent helm:bitnami/redis@20.2.1`
     - Reproducible Builds & Systems: `poly add --agent bcr:rules_go@0.50.1`, `poly add --agent nix:NixOS/nixpkgs`, `poly add --agent homebrew:ripgrep`
     - Editors, MCP & Game Engines: `poly add --agent vscode:biomejs.biome`, `poly add --agent mcp:@ritualdev-lab/agentshield`, `poly add --agent openupm:com.cysharp.unitask@2.5.10`
   - **Dev Dependency**: Add `-D` or `--dev` (e.g. `poly add --agent npm:vitest -D`)
   - **Remove Dependency**: `poly remove <package>`
   - **Synchronize Monorepo**: `poly sync` or `poly install --agent`

3. **Task & Test Orchestration**:
   - Run dev matrix: `poly dev`
   - Run tests: `poly test`
   - Run tasks: `poly run build`, `poly run dev`, `poly run <task>`

4. **Token-Efficient Inspection (--json Mode)**:
   - `poly detect --json`: Inspect detected project ecosystems and manifests across all 60 engines.
   - `poly list --json`: List all workspace members and direct dependencies.
   - `poly audit --json`: Concise OSV security vulnerability report (including Debian/Alpine/RPM/Arch/Bioconductor).
   - `poly outdated --json`: Concurrent registry outdated scan across 60 ecosystems.

5. **Security & Drift Verification**:
   - Scan vulnerabilities: `poly audit --fail-on high`
   - Check composite lockfile drift: `poly lock --verify`
   - Automated CVE remediation: `poly fix`
