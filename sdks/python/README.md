# poly-build

> **AI-agent-native polyglot package manager, monorepo task runner, and supply-chain firewall across 60 ecosystems (`uv`, `pnpm`, `cargo`, `go`, `docker`, `terraform`, `nix`).**

[![PyPI version](https://img.shields.io/pypi/v/poly-build.svg?style=flat-square&color=3775A9)](https://pypi.org/project/poly-build/)
[![Python Typed](https://img.shields.io/pypi/pyversions/poly-build.svg?style=flat-square)](https://pypi.org/project/poly-build/)
[![CI](https://github.com/RitualDev-Lab/poly/actions/workflows/ci.yml/badge.svg)](https://github.com/RitualDev-Lab/poly/actions)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg?style=flat-square)](https://github.com/RitualDev-Lab/poly/blob/main/LICENSE)

<p align="center">
  <img src="https://raw.githubusercontent.com/RitualDev-Lab/poly/main/assets/demo.gif" alt="Side-by-side comparison: raw logs vs poly compact JSON and blocked postinstall" width="840" />
</p>

## Quickstart

```bash
pip install poly-build

# Initialize poly.toml, run 24h quarantine firewall check & install across ecosystems
poly init && poly doctor --fix && poly install
```

Or run zero-install with `uv`:

```bash
uvx poly-build agent add npm:zod
```

## Features

- **60 Ecosystems in One Lockfile (`poly.lock`)**: Orchestrates Python (`uv`, `pip`, `poetry`), Node (`npm`, `pnpm`, `bun`), Rust (`cargo`), Go, Docker, Terraform, and Nix without replacing your native solvers.
- **24-Hour Quarantine Firewall & Sandbox**: Blocks zero-day releases under 24h old and inspects `postinstall`, `setup.py`, and `build.rs` hooks pre-install.
- **AI-Agent Mode (`--agent` / `--json`)**: Cuts ~80% of package manager log bloat for Claude Code, Cursor, Windsurf, and MCP agents.
- **Typed Python Wrapper (`py.typed`)**: Exposes typed Python entrypoints (`poly`, `poly-build`) with PEP 561 type markers.

## Configuration (`poly.toml`)

```toml
[workspace]
members = ["apps/*", "services/*"]

[security]
quarantine_hours = 24
quarantine_action = "rollback"
```

## Comparison with Alternatives

| Capability                                |        `poly-build`        |    Turborepo    | Manual `uv` + `pnpm` + `cargo` |
| :---------------------------------------- | :------------------------: | :-------------: | :----------------------------: |
| **Multi-language lockfile (`poly.lock`)** |     ✅ Unified SHA-256     |  ❌ JS/TS only  |       ❌ Separate files        |
| **24h Quarantine & hook sandbox**         |        ✅ Built-in         |     ❌ None     |            ❌ None             |
| **AI-agent JSON / MCP mode**              | ✅ Native (`~80%` savings) | ❌ Verbose logs |        ❌ Verbose logs         |

## Official Links

- **Documentation:** [https://poly.ritualdev.in/docs](https://poly.ritualdev.in/docs)
- **Homepage:** [https://poly.ritualdev.in](https://poly.ritualdev.in)
- **GitHub Repository:** [https://github.com/RitualDev-Lab/poly](https://github.com/RitualDev-Lab/poly)
- **Issues:** [https://github.com/RitualDev-Lab/poly/issues](https://github.com/RitualDev-Lab/poly/issues)
