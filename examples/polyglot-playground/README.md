# Polyglot Interactive Playground (Next.js + FastAPI + Rust)

Pre-configured multi-language monorepo template for **GitHub Codespaces** and **StackBlitz** showcasing `poly` orchestration across Node.js, Python, and Rust.

## Try in 10 Seconds

```bash
# 1. Verify active runtimes & manifests
npx -y @ritualdev-lab/poly doctor

# 2. Inspect unified cross-ecosystem workspace members & dependencies as compact JSON
npx -y @ritualdev-lab/poly list --json

# 3. Check 24-hour supply-chain quarantine & license policy before installing packages
npx -y @ritualdev-lab/poly firewall check npm:zod --agent

# 4. Run frontend dev script via Poly workspace runner
npx -y @ritualdev-lab/poly dev --filter web
```
