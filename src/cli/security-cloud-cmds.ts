import fs from "node:fs";
import path from "node:path";
import type { VulnerabilitySeverity } from "../compliance/index.js";
import { type CliContext, VERSION } from "./helpers.js";

export async function runSecurityCloudCommand(ctx: CliContext): Promise<boolean> {
  const { logError, logHeader, logSuccess } = await import("../ui/reporter.js");
  const {
    args,
    command,
    cwd,
    positionalArgs,
    isDev,
    isAll,
    isVerify,
    isAgent,
    isJson,
    allowUntested,
    failOnRaw,
    formatRaw,
    outputFile,
    allowScripts,
    getFlagVal,
  } = ctx;

  switch (command) {
    case "audit": {
      const isJsonOutput = isJson || formatRaw === "json";
      if (!isJsonOutput) {
        logHeader("Executing cross-stack vulnerability audit (OSV)...");
      }
      const { CrossStackAuditor, generateSarifReport } = await import("../compliance/index.js");
      const auditor = new CrossStackAuditor();
      const report = await auditor.audit(cwd, { failOn: failOnRaw });

      if (formatRaw === "sarif") {
        const sarifJson = generateSarifReport(report);
        if (outputFile) {
          fs.writeFileSync(outputFile, sarifJson, "utf-8");
          logSuccess(`Exported SARIF report to '${outputFile}'`);
        } else {
          console.log(sarifJson);
        }
      } else if (isJsonOutput) {
        const compactReport = {
          scannedPackages: report.scannedPackages,
          vulnerablePackages: report.vulnerablePackages,
          totalFindings: report.totalFindings,
          clean: !report.hasFailure && report.totalFindings === 0,
          hasFailure: report.hasFailure,
          durationMs: report.durationMs,
          findings: report.findings.map((f) => ({
            package: f.packageName,
            version: f.installedVersion,
            ecosystem: f.ecosystem,
            severity: f.severity,
            summary: f.summary,
            fixedVersion: f.fixedVersion,
            memberPath: f.memberPath,
          })),
        };
        const jsonStr = JSON.stringify(compactReport, null, 2);
        if (outputFile) {
          fs.writeFileSync(outputFile, jsonStr, "utf-8");
          logSuccess(`Exported JSON report to '${outputFile}'`);
        } else {
          console.log(jsonStr);
        }
      } else {
        console.log(
          `Scanned ${report.scannedPackages} packages across ecosystems (${report.durationMs}ms).`,
        );
        if (report.findings.length === 0) {
          logSuccess("0 known vulnerabilities detected. All dependencies clean.");
        } else {
          console.log(`\n\x1b[31mFound ${report.findings.length} vulnerabilities:\x1b[0m`);
          for (const f of report.findings) {
            const sevColor =
              f.severity === "CRITICAL" || f.severity === "HIGH" ? "\x1b[31m" : "\x1b[33m";
            console.log(
              `  ${sevColor}[${f.severity}]\x1b[0m \x1b[1m${f.packageName}@${f.installedVersion}\x1b[0m (${f.ecosystem}): ${f.summary}`,
            );
            if (f.fixedVersion) {
              console.log(`    ↳ Fixed in: \x1b[32m${f.fixedVersion}\x1b[0m`);
            }
          }
        }
      }

      if (report.hasFailure) {
        if (!isJsonOutput) {
          logError(`Audit failed: Vulnerabilities matching threshold '${failOnRaw}' detected.`);
        }
        process.exit(1);
      }
      return true;
    }

    case "fix": {
      const isDryRun = args.includes("--dry-run");
      logHeader(
        `Executing Automated Security Auto-Heal (${isDryRun ? "DRY-RUN" : "APPLYING PATCHES"})...`,
      );
      const { SecurityAutoHealer } = await import("../compliance/index.js");
      const healer = new SecurityAutoHealer();
      const report = await healer.fix(cwd, { dryRun: isDryRun, minSeverity: failOnRaw });

      if (isJson) {
        console.log(JSON.stringify(report, null, 2));
      } else {
        console.log(`Scanned ${report.scannedPackages} packages (${report.durationMs}ms).`);
        console.log(`Total vulnerabilities found: ${report.totalVulnerabilities}`);
        console.log(`Remediated packages: \x1b[32m${report.fixedCount}\x1b[0m`);
        console.log(`Unfixable vulnerabilities: \x1b[33m${report.unfixableCount}\x1b[0m\n`);

        for (const r of report.remediated) {
          console.log(
            `  \x1b[32m✔\x1b[0m \x1b[1m${r.packageName}\x1b[0m (${r.ecosystem}): bumped \x1b[31m${r.previousVersion}\x1b[0m → \x1b[32m${r.fixedVersion}\x1b[0m`,
          );
          console.log(
            `    ↳ Patched: ${path.relative(cwd, r.manifestPath)} (Resolves: ${r.cveIds.join(", ")})`,
          );
        }

        if (report.fixedCount > 0 && !isDryRun) {
          logSuccess(
            `Successfully remediated ${report.fixedCount} packages and synchronized poly.lock.`,
          );
        } else if (report.fixedCount === 0) {
          logSuccess("Zero vulnerabilities required patching. Dependencies up-to-date.");
        }
      }
      return true;
    }

    case "license": {
      logHeader("Auditing workspace license compliance...");
      const { LicenseAuditor } = await import("../compliance/index.js");
      const auditor = new LicenseAuditor();
      const report = auditor.scan(cwd);

      if (formatRaw === "json") {
        const jsonStr = JSON.stringify(report, null, 2);
        if (outputFile) {
          fs.writeFileSync(outputFile, jsonStr, "utf-8");
          logSuccess(`Exported license report to '${outputFile}'`);
        } else {
          console.log(jsonStr);
        }
      } else {
        console.log(`Scanned ${report.totalPackages} packages.`);
        console.log(
          `  Permissive:   \x1b[32m${report.packages.filter((p) => p.category === "Permissive").length}\x1b[0m`,
        );
        console.log(
          `  Copyleft:     \x1b[31m${report.packages.filter((p) => p.category === "Copyleft").length}\x1b[0m`,
        );
        console.log(
          `  WeakCopyleft: \x1b[33m${report.packages.filter((p) => p.category === "WeakCopyleft").length}\x1b[0m`,
        );

        if (report.deniedPackages.length > 0) {
          console.log(
            `\n\x1b[31mForbidden Copyleft Licenses Detected (${report.deniedCount}):\x1b[0m`,
          );
          for (const p of report.deniedPackages) {
            console.log(
              `  \x1b[31m✖\x1b[0m ${p.packageName}@${p.version} (${p.ecosystem}) - \x1b[1m${p.license}\x1b[0m`,
            );
          }
        } else {
          logSuccess("Zero forbidden copyleft licenses detected.");
        }
      }

      if (isVerify && !report.isCompliant) {
        logError("License check failed: Forbidden copyleft licenses detected in dependencies.");
        process.exit(1);
      }
      return true;
    }

    case "sbom": {
      const sbomFormat = (formatRaw === "spdx" ? "spdx" : "cyclonedx") as "cyclonedx" | "spdx";
      logHeader(`Generating ${sbomFormat.toUpperCase()} Software Bill of Materials (SBOM)...`);
      const { SbomGenerator } = await import("../compliance/index.js");
      const generator = new SbomGenerator();
      const output = generator.generate(cwd, { format: sbomFormat, output: outputFile });

      if (outputFile) {
        logSuccess(`Exported ${sbomFormat.toUpperCase()} SBOM to '${outputFile}'`);
      } else {
        console.log(output);
      }
      return true;
    }

    case "docker": {
      const isDevcontainer = args.includes("--devcontainer");
      const isDryRun = args.includes("--dry-run");
      const outDir = getFlagVal("--output-dir", "--out") || cwd;

      logHeader("Generating polyglot multi-stage Docker & container configuration...");
      const { DockerGenerator } = await import("../docker/index.js");
      const generator = new DockerGenerator();
      const artifacts = generator.generate({
        workspaceDir: cwd,
        outputDir: outDir,
        devcontainer: isDevcontainer,
        dryRun: isDryRun,
      });

      if (isJson) {
        console.log(JSON.stringify(artifacts, null, 2));
      } else if (isDryRun) {
        console.log("\x1b[33m--- Dockerfile (Dry-Run Preview) ---\x1b[0m\n");
        console.log(artifacts.dockerfile);
        console.log("\x1b[33m--- docker-compose.yml (Dry-Run Preview) ---\x1b[0m\n");
        console.log(artifacts.dockerCompose);
        if (artifacts.devcontainerJson) {
          console.log("\x1b[33m--- .devcontainer/devcontainer.json (Dry-Run Preview) ---\x1b[0m\n");
          console.log(artifacts.devcontainerJson);
        }
      } else {
        for (const f of artifacts.createdFiles) {
          console.log(`  \x1b[32m✔\x1b[0m Created \x1b[1m${path.relative(cwd, f)}\x1b[0m`);
        }
        logSuccess("Multi-stage container files generated successfully.");
      }
      return true;
    }

    case "attest": {
      const { AttestationEngine } = await import("../compliance/index.js");
      const subCmd = args[1] || "generate";
      const engine = new AttestationEngine();
      const outFile = getFlagVal("--output", "-o");

      if (subCmd === "keygen") {
        logHeader("Generating Ed25519 Cryptographic Signing Keypair...");
        const keyDir = getFlagVal("--output-dir", "--out") || cwd;
        const { privateKey, publicKey } = engine.generateKeyPair();
        const privPath = path.join(keyDir, "poly-key.pem");
        const pubPath = path.join(keyDir, "poly-key.pub");

        fs.writeFileSync(privPath, privateKey, { mode: 0o600 });
        fs.writeFileSync(pubPath, publicKey, "utf-8");

        if (isJson) {
          console.log(JSON.stringify({ privateKey: privPath, publicKey: pubPath }, null, 2));
        } else {
          console.log(
            `  \x1b[32m✔\x1b[0m Generated Private Key: \x1b[1m${path.relative(cwd, privPath)}\x1b[0m`,
          );
          console.log(
            `  \x1b[32m✔\x1b[0m Generated Public Key:  \x1b[1m${path.relative(cwd, pubPath)}\x1b[0m`,
          );
          logSuccess("Ed25519 signing keypair generated successfully.");
        }
        return true;
      }

      if (subCmd === "generate") {
        logHeader("Generating in-toto SLSA Provenance v1.0 Attestation...");
        const statement = engine.generateStatement({ workspaceDir: cwd, builderVersion: VERSION });
        if (outFile) {
          fs.writeFileSync(outFile, JSON.stringify(statement, null, 2), "utf-8");
          logSuccess(`Attestation statement written to ${outFile}`);
        } else {
          console.log(JSON.stringify(statement, null, 2));
        }
        return true;
      }

      if (subCmd === "sign") {
        const keyPath = getFlagVal("--key");
        if (!keyPath) {
          logError("Missing required '--key <private-key.pem>' parameter.");
          process.exit(1);
        }
        if (!fs.existsSync(keyPath)) {
          logError(`Private key file not found: ${keyPath}`);
          process.exit(1);
        }

        logHeader("Signing in-toto Provenance Statement with Private Key...");
        const privKeyPem = fs.readFileSync(keyPath, "utf-8");
        const statement = engine.generateStatement({ workspaceDir: cwd, builderVersion: VERSION });
        const keyId = getFlagVal("--key-id") || "poly-key-1";
        const envelope = engine.signStatement(statement, privKeyPem, keyId);

        if (outFile) {
          fs.writeFileSync(outFile, JSON.stringify(envelope, null, 2), "utf-8");
          logSuccess(`DSSE Signed Envelope written to ${outFile}`);
        } else {
          console.log(JSON.stringify(envelope, null, 2));
        }
        return true;
      }

      if (subCmd === "verify") {
        const attestFile = getFlagVal("--attestation", "--file");
        const keyPath = getFlagVal("--key");
        if (!attestFile || !keyPath) {
          logError(
            "Verification requires '--attestation <file.json>' and '--key <public-key.pem>'.",
          );
          process.exit(1);
        }
        if (!fs.existsSync(attestFile)) {
          logError(`Attestation envelope file not found: ${attestFile}`);
          process.exit(1);
        }
        if (!fs.existsSync(keyPath)) {
          logError(`Public key file not found: ${keyPath}`);
          process.exit(1);
        }

        logHeader("Verifying DSSE Supply Chain Attestation & Artifact Signatures...");
        const envelope = JSON.parse(fs.readFileSync(attestFile, "utf-8"));
        const pubKey = fs.readFileSync(keyPath, "utf-8");
        const res = engine.verifyEnvelope(envelope, pubKey, cwd);

        if (isJson) {
          console.log(JSON.stringify(res, null, 2));
        } else {
          if (res.signatureVerified) {
            console.log(
              "  \x1b[32m✔\x1b[0m Cryptographic Signature: \x1b[32mVALID\x1b[0m (Authentic Publisher)",
            );
          } else {
            console.log("  \x1b[31m✖\x1b[0m Cryptographic Signature: \x1b[31mINVALID\x1b[0m");
          }

          for (const s of res.subjectResults) {
            if (s.matches) {
              console.log(
                `  \x1b[32m✔\x1b[0m Subject '${s.name}': \x1b[32mZERO DRIFT\x1b[0m (${s.expectedHash.slice(0, 16)}...)`,
              );
            } else {
              console.log(
                `  \x1b[31m✖\x1b[0m Subject '${s.name}': \x1b[31mTAMPERED / MISMATCH\x1b[0m`,
              );
            }
          }

          if (res.valid) {
            logSuccess("SLSA Provenance Attestation & Artifact Integrity Verified.");
          } else {
            logError(`Verification failed: ${res.error || "Artifact drift or invalid signature"}`);
            process.exit(1);
          }
        }
        return true;
      }

      logError(
        `Unknown attest command: '${subCmd}'. Valid subcommands: generate, sign, verify, keygen`,
      );
      process.exit(1);
      return true;
    }

    case "policy": {
      logHeader("Evaluating Corporate Governance Policy & Security Gates...");
      const { PolicyEvaluator } = await import("../compliance/index.js");
      const evaluator = new PolicyEvaluator();
      const shouldFail = args.includes("--fail-on-violation") || !args.includes("--no-fail");
      const cveThreshold = getFlagVal("--fail-on") as VulnerabilitySeverity | undefined;

      const report = await evaluator.evaluate(cwd, {
        failOnCveSeverity: cveThreshold,
        checkLockfileDrift: true,
      });

      if (isJson) {
        console.log(JSON.stringify(report, null, 2));
      } else {
        console.log(`\x1b[1mPackages Scanned:\x1b[0m ${report.totalPackagesChecked}`);
        console.log(
          `\x1b[1mLicense Denials:\x1b[0m  ${report.deniedLicenseCount === 0 ? "\x1b[32m0\x1b[0m" : `\x1b[31m${report.deniedLicenseCount}\x1b[0m`}`,
        );
        console.log(
          `\x1b[1mCVE Violations:\x1b[0m   ${report.cveViolationCount === 0 ? "\x1b[32m0\x1b[0m" : `\x1b[31m${report.cveViolationCount}\x1b[0m`}\n`,
        );

        if (report.violations.length > 0) {
          console.log("\x1b[31m\x1b[1mPolicy Violations Detected:\x1b[0m");
          for (const v of report.violations) {
            console.log(`  \x1b[31m✖\x1b[0m [${v.rule}] ${v.message}`);
          }
        }

        if (report.passed) {
          logSuccess("All corporate governance and security policies passed.");
        } else {
          logError("Corporate governance policy failed with violations.");
          if (shouldFail) process.exit(1);
        }
      }
      return true;
    }

    case "mcp": {
      const { PolyMcpServer, generateMcpConfig, installMcpConfig } = await import(
        "../mcp/index.js"
      );
      const subCommand = positionalArgs[0]?.toLowerCase();
      const isInstall = subCommand === "install" || args.includes("install");
      const isConfig = args.includes("--config") || subCommand === "config";
      const isJsonOutput = isJson || formatRaw === "json";

      if (isInstall) {
        const res = installMcpConfig(cwd);
        if (isJsonOutput) {
          console.log(JSON.stringify(res, null, 2));
        } else {
          logHeader("Auto-detecting and injecting Poly MCP server into AI coding agents...");
          for (const target of res.targets) {
            if (target.status === "created" || target.status === "updated") {
              console.log(
                `  \x1b[32m✔\x1b[0m \x1b[1m${target.displayName}\x1b[0m: Injected poly into \x1b[36m${target.path}\x1b[0m (${target.status})`,
              );
            } else if (target.error) {
              console.log(
                `  \x1b[33m▲\x1b[0m \x1b[1m${target.displayName}\x1b[0m: Skipped (${target.error})`,
              );
            }
          }
          logSuccess(
            "Poly MCP server installed across detected AI coding agents (Claude Desktop, Cursor, Windsurf)!",
          );
        }
      } else if (isConfig) {
        console.log(JSON.stringify(generateMcpConfig(), null, 2));
      } else {
        const server = new PolyMcpServer(cwd);
        server.start();
      }
      return true;
    }

    case "agent": {
      const subCommand = positionalArgs[0]?.toLowerCase();
      const subArgs = positionalArgs.slice(1);

      switch (subCommand) {
        case "add": {
          if (subArgs.length === 0) {
            console.log(
              JSON.stringify({
                status: "error",
                code: "MISSING_ARGUMENT",
                message: "Missing package spec. Example: 'poly agent add npm:zod'",
              }),
            );
            process.exit(1);
          }
          const { PolyDispatcher } = await import("../dispatcher/index.js");
          const { writeCompositeLockfile } = await import("../workspace/index.js");
          const dispatcher = new PolyDispatcher();
          const results = [];
          for (const pkg of subArgs) {
            const res = await dispatcher.add(pkg, {
              isDev,
              silent: true,
              cwd,
              sandbox: true,
              allowScripts,
              allowUntested,
              agent: true,
            });
            results.push({ package: pkg, duration_ms: res.durationMs });
          }
          writeCompositeLockfile(cwd);
          console.log(
            JSON.stringify({
              status: "success",
              action: "add",
              packages: subArgs,
              sandboxed: true,
              lockfile_updated: true,
              results,
            }),
          );
          break;
        }

        case "install":
        case "sync": {
          const { PolyDispatcher } = await import("../dispatcher/index.js");
          const { writeCompositeLockfile } = await import("../workspace/index.js");
          const dispatcher = new PolyDispatcher();
          const res = await dispatcher.install({
            all: isAll,
            silent: true,
            cwd,
            sandbox: true,
            allowScripts,
            agent: true,
          });
          writeCompositeLockfile(cwd);
          console.log(
            JSON.stringify({
              status: "success",
              action: "install",
              sandboxed: true,
              lockfile_updated: true,
              operations: res.length,
            }),
          );
          break;
        }

        case "audit": {
          const { CrossStackAuditor } = await import("../compliance/index.js");
          const auditor = new CrossStackAuditor();
          const report = await auditor.audit(cwd);
          const criticalOrHigh = report.findings.filter(
            (f) => f.severity === "CRITICAL" || f.severity === "HIGH",
          ).length;
          console.log(
            JSON.stringify({
              status: "success",
              action: "audit",
              totalScanned: report.scannedPackages,
              vulnerabilities: report.totalFindings,
              highOrCritical: criticalOrHigh,
              passed: criticalOrHigh === 0,
            }),
          );
          break;
        }

        case "info":
        case "status": {
          const { detectContexts, resolvePrimaryContext } = await import("../detector/index.js");
          const contexts = detectContexts(cwd);
          const { primary } = resolvePrimaryContext(cwd);
          console.log(
            JSON.stringify({
              status: "success",
              primaryEcosystem: primary?.ecosystem ?? "none",
              detectedEnvironments: contexts.map((c) => ({
                ecosystem: c.ecosystem,
                manifest: c.manifestFile,
                directory: path.relative(cwd, c.directory) || ".",
              })),
              lockfilePresent: fs.existsSync(path.join(cwd, "poly.lock")),
              sandboxEnabled: true,
            }),
          );
          break;
        }

        default:
          console.log(
            JSON.stringify({
              status: "success",
              agent: "poly-agent-mode",
              availableCommands: ["add", "install", "sync", "audit", "info"],
              guidelines:
                "Use 'poly agent add <purl>' for token-saving, script-sandboxed dependency additions.",
            }),
          );
          break;
      }
      return true;
    }

    case "sandbox": {
      const subCommand = positionalArgs[0]?.toLowerCase();
      const targetPkg = positionalArgs[1];

      if (subCommand === "check" && targetPkg) {
        const { parsePackageSpec } = await import("../purl/parser.js");
        const { evaluateSandboxGate } = await import("../sandbox/index.js");
        const pkgSpec = parsePackageSpec(targetPkg);
        const gate = await evaluateSandboxGate(pkgSpec, { enabled: true, allowScripts });

        if (isJson || isAgent) {
          console.log(JSON.stringify(gate, null, 2));
        } else {
          logHeader(`Supply-Chain Sandbox Inspection: ${targetPkg}`);
          if (gate.safe) {
            logSuccess(
              `Package '${targetPkg}' has no dangerous lifecycle scripts. Safe for agents.`,
            );
          } else {
            console.log("\n\x1b[31m[WARNING] Suspicious lifecycle script detected!\x1b[0m");
            console.log(`Details: ${gate.details}`);
            if (gate.remediation) {
              console.log(`Remediation: ${gate.remediation}\n`);
            }
          }
        }
      } else {
        logError("Usage: 'poly sandbox check <purl>'");
        process.exit(1);
      }
      return true;
    }

    case "firewall": {
      const subCommand = positionalArgs[0]?.toLowerCase();
      const targetPkg = positionalArgs[1];

      if (subCommand === "check" && targetPkg) {
        const { parsePackageSpec } = await import("../purl/parser.js");
        const { SupplyChainFirewall } = await import("../security/index.js");
        const pkgSpec = parsePackageSpec(targetPkg);
        const firewall = new SupplyChainFirewall();
        const evalResult = await firewall.evaluate(pkgSpec, { allowUntested, cwd });

        if (isJson || isAgent) {
          console.log(JSON.stringify(evalResult, null, 2));
        } else {
          logHeader(`Supply-Chain & License Firewall: ${targetPkg}`);
          console.log(`  Package: ${evalResult.package} (${evalResult.ecosystem})`);
          console.log(`  Target Version: ${evalResult.effectiveVersion}`);
          console.log(`  License: ${evalResult.license}`);
          if (evalResult.ageHours !== undefined) {
            console.log(
              `  Publish Age: ${evalResult.ageHours.toFixed(1)}h (quarantine threshold: ${evalResult.quarantineHours}h)`,
            );
          }
          if (evalResult.rollbackOccurred) {
            console.log(`\n\x1b[33m[QUARANTINE ROLLBACK]\x1b[0m ${evalResult.rollbackReason}`);
          }
          if (evalResult.blocked) {
            console.log(`\n\x1b[31m[FIREWALL BLOCKED]\x1b[0m ${evalResult.blockReason}`);
            if (evalResult.remediation) {
              console.log(`  Remediation: ${evalResult.remediation}\n`);
            }
          } else {
            logSuccess(`Package '${targetPkg}' cleared supply-chain quarantine and license gate.`);
          }
        }
      } else {
        logError("Usage: 'poly firewall check <purl>'");
        process.exit(1);
      }
      return true;
    }

    default:
      return false;
  }
}
