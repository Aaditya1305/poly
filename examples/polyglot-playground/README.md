# Polyglot Interactive Playground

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

## Optional Go gateway

Poly discovers `services/gateway` as a fourth workspace member. To try it in
an environment with Go 1.22 or later, start it in a separate terminal:

```bash
cd services/gateway
go run .
```

Run `curl http://127.0.0.1:8081/health` to check the gateway. It returns
`{"status":"ok"}`. Set `PORT` to use a different loopback port. The default
playground tasks still run with the original three runtimes.
