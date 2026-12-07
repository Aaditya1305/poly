import type { McpTool } from "./types.js";

export const POLY_MCP_TOOLS: McpTool[] = [
  {
    name: "poly_detect_workspace",
    description:
      "Inspect the repository workspace to discover all polyglot projects across 60 built-in ecosystems (languages, JVM, systems/Zig/Nim, containers/OCI, Terraform/Helm/Ansible, Nix/Bazel/Guix, editors/MCP, game engines, and OS package managers), manifest files, lockfiles, and active CLIs.",
    inputSchema: {
      type: "object",
      properties: {
        workspaceDir: {
          type: "string",
          description: "Optional absolute or relative path to workspace root. Defaults to CWD.",
        },
      },
    },
  },
  {
    name: "poly_resolve_package",
    description:
      "Inspect how a package name or PURL specification (e.g. 'npm:zod', 'pypi:fastapi', 'cargo:tokio', 'requests') will be resolved, which native engine is selected, and whether ambiguity exists.",
    inputSchema: {
      type: "object",
      properties: {
        package: {
          type: "string",
          description: "Package specification or shorthand PURL (e.g. 'npm:zod', 'pypi:fastapi').",
        },
        workspaceDir: {
          type: "string",
          description: "Optional workspace directory path. Defaults to CWD.",
        },
      },
      required: ["package"],
    },
  },
  {
    name: "poly_add_dependency",
    description:
      "Add a dependency across any of 60 built-in ecosystems (Node.js, Python, Rust, Go, JVM/Google Maven/JitPack, Zig, Clojars, Docker/OCI, Terraform, Helm, Nix, Bazel, Homebrew, APT, VS Code, MCP, etc.) using the optimal native package manager without needing to know specific CLI syntax.",
    inputSchema: {
      type: "object",
      properties: {
        package: {
          type: "string",
          description: "Package name or PURL (e.g. 'npm:zod', 'pypi:fastapi', 'cargo:tokio').",
        },
        isDev: {
          type: "boolean",
          description: "Whether to install as a development dependency.",
        },
        workspaceDir: {
          type: "string",
          description: "Optional workspace directory path. Defaults to CWD.",
        },
      },
      required: ["package"],
    },
  },
  {
    name: "poly_remove_dependency",
    description:
      "Remove a dependency from the active project using the optimal native package manager.",
    inputSchema: {
      type: "object",
      properties: {
        package: {
          type: "string",
          description: "Package name to remove.",
        },
        workspaceDir: {
          type: "string",
          description: "Optional workspace directory path. Defaults to CWD.",
        },
      },
      required: ["package"],
    },
  },
  {
    name: "poly_sync_workspace",
    description:
      "Synchronize all dependencies across all polyglot workspace members with optional frozen lockfile verification.",
    inputSchema: {
      type: "object",
      properties: {
        frozen: {
          type: "boolean",
          description: "Enforce zero-drift CI mode; fails if poly.lock is out of sync.",
        },
        workspaceDir: {
          type: "string",
          description: "Optional workspace directory path. Defaults to CWD.",
        },
      },
    },
  },
  {
    name: "poly_audit_security",
    description:
      "Audit all dependencies across all ecosystems for known security vulnerabilities using the OSV database.",
    inputSchema: {
      type: "object",
      properties: {
        failOn: {
          type: "string",
          enum: ["CRITICAL", "HIGH", "MEDIUM", "LOW"],
          description: "Optional threshold severity level.",
        },
        workspaceDir: {
          type: "string",
          description: "Optional workspace directory path. Defaults to CWD.",
        },
      },
    },
  },
  {
    name: "poly_verify_lock",
    description:
      "Cryptographically verify composite poly.lock against disk state to ensure zero supply-chain drift.",
    inputSchema: {
      type: "object",
      properties: {
        workspaceDir: {
          type: "string",
          description: "Optional workspace directory path. Defaults to CWD.",
        },
      },
    },
  },
  {
    name: "poly_fix_vulnerabilities",
    description:
      "Automatically remediate and patch security vulnerabilities discovered in workspace dependencies.",
    inputSchema: {
      type: "object",
      properties: {
        dryRun: {
          type: "boolean",
          description: "Simulate fixes without modifying manifest files on disk.",
        },
        minSeverity: {
          type: "string",
          enum: ["CRITICAL", "HIGH", "MEDIUM", "LOW"],
          description: "Minimum severity threshold to auto-remediate.",
        },
        workspaceDir: {
          type: "string",
          description: "Optional workspace directory path. Defaults to CWD.",
        },
      },
    },
  },
  {
    name: "poly_update_dependency",
    description:
      "Upgrade package dependencies across ecosystems to their latest semver-compatible versions.",
    inputSchema: {
      type: "object",
      properties: {
        package: {
          type: "string",
          description:
            "Optional specific package to update (e.g. 'npm:zod' or 'requests'). If omitted, updates all.",
        },
        all: {
          type: "boolean",
          description: "Whether to update dependencies across all detected workspace members.",
        },
        workspaceDir: {
          type: "string",
          description: "Optional workspace directory path. Defaults to CWD.",
        },
      },
    },
  },
  {
    name: "poly_doctor",
    description:
      "Run complete diagnostic inspection of toolchains across 60 supported ecosystems, build compilers, registries, and workspace integrity.",
    inputSchema: {
      type: "object",
      properties: {
        workspaceDir: {
          type: "string",
          description: "Optional workspace directory path. Defaults to CWD.",
        },
      },
    },
  },
  {
    name: "poly_generate_docker",
    description:
      "Generate optimized multi-stage production Dockerfile, docker-compose.yml, and devcontainer for the polyglot workspace.",
    inputSchema: {
      type: "object",
      properties: {
        devcontainer: {
          type: "boolean",
          description: "Whether to also generate .devcontainer/devcontainer.json",
        },
        dryRun: {
          type: "boolean",
          description: "Simulate generation without writing files to disk.",
        },
        workspaceDir: {
          type: "string",
          description: "Optional workspace directory path. Defaults to CWD.",
        },
      },
    },
  },
  {
    name: "poly_generate_attestation",
    description:
      "Generate cryptographic in-toto SLSA Provenance v1.0 supply chain attestation for workspace artifacts.",
    inputSchema: {
      type: "object",
      properties: {
        subjects: {
          type: "array",
          items: { type: "string" },
          description:
            "Optional list of files to include as attestation subjects (e.g. ['poly.lock']).",
        },
        workspaceDir: {
          type: "string",
          description: "Optional workspace directory path. Defaults to CWD.",
        },
      },
    },
  },
  {
    name: "poly_verify_attestation",
    description:
      "Cryptographically verify a DSSE supply chain attestation envelope against a public key.",
    inputSchema: {
      type: "object",
      properties: {
        envelopeJson: {
          type: "string",
          description: "Raw JSON string of the DSSE attestation envelope.",
        },
        publicKeyPem: {
          type: "string",
          description: "SPKI or PKCS8 public key in PEM format.",
        },
        workspaceDir: {
          type: "string",
          description:
            "Optional workspace directory to verify artifact hashes against on-disk files.",
        },
      },
      required: ["envelopeJson", "publicKeyPem"],
    },
  },
  {
    name: "poly_evaluate_policy",
    description:
      "Evaluate corporate compliance policy against licenses and security CVE thresholds.",
    inputSchema: {
      type: "object",
      properties: {
        deniedLicenses: {
          type: "array",
          items: { type: "string" },
          description: "List of forbidden licenses (e.g. ['GPL-3.0', 'AGPL-3.0']).",
        },
        failOnCveSeverity: {
          type: "string",
          enum: ["CRITICAL", "HIGH", "MEDIUM", "LOW"],
          description: "Fail threshold for CVE findings.",
        },
        workspaceDir: {
          type: "string",
          description: "Optional workspace directory path. Defaults to CWD.",
        },
      },
    },
  },
];
