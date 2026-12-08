# Poly CLI Reference

Complete command reference for `@ritualdev-lab/poly`.

## Adding & Updating Dependencies

```bash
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

# Dev dependencies
poly add npm:vitest -D
poly add pypi:pytest -D

# Remove, install, update
poly remove npm:lodash
poly install --all
poly update
```

## Cross-Ecosystem Outdated & Upgrade Intelligence

```bash
poly outdated                 # Concurrent version scan across all 60 ecosystems
poly outdated --json          # Machine-readable semver delta for CI / agents
poly outdated --filter api    # Scope scan to one workspace member
poly upgrade                  # Interactive upgrade + poly.lock re-hashing
poly upgrade zod fastapi      # Targeted multi-ecosystem upgrade
```

## Task Caching, Dev Matrix & Doctor

```bash
poly sync
poly install --frozen
poly lock --verify
poly dev
poly run dev --filter web
poly run build --affected
poly test
poly doctor --fix
poly doctor --json
poly which npm
```

## Security, Firewall, Attestation & SBOM

```bash
poly firewall check npm:zod
poly sandbox check npm:shady-pkg
poly audit --fail-on high
poly audit --format sarif --output poly-security.sarif
poly fix --dry-run
poly license --check
poly sbom --format cyclonedx --output sbom.json
poly sbom --format spdx --output spdx.json
poly attest keygen
poly attest generate --output attestation.json
poly attest sign --key poly-key.pem --output signed-envelope.json
poly attest verify --attestation signed-envelope.json --key poly-key.pub
poly policy --fail-on-violation
```

## Docker, CI Caching & Remote Cloud Cache

```bash
poly docker --devcontainer --dry-run
poly cache save
poly cache restore
poly cache status --json
poly cache purge --branch feature/login-flow
poly login --url https://cache.ritualdev.in --token <tok> --workspace default
poly whoami
poly logout
poly registry test
```

## Shell Completions & MCP Integration

```bash
eval "$(poly completion bash)"
eval "$(poly completion zsh)"
poly completion fish | source
poly completion powershell | Out-String | Invoke-Expression

poly setup-mcp                # Auto-configure 8 AI coding agents
poly mcp                      # Start stdio MCP server
poly mcp --config             # Print client JSON config snippet
poly init --ide all           # Generate .cursorrules & CLAUDE.md
```
