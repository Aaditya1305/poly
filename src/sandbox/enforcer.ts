import { engineRegistry } from "../engines/registry.js";
import { formatPackageName } from "../purl/parser.js";
import { enforcePackageFirewall } from "../security/firewall.js";
import type { FirewallEvaluation } from "../security/types.js";
import type { Ecosystem, PackageSpec } from "../types.js";
import { scanPackageLifecycleScripts } from "./scanner.js";
import type { SandboxScanResult } from "./types.js";

export interface SandboxEnforceOptions {
  enabled: boolean;
  allowScripts?: string[];
  strict?: boolean;
}

export interface PreInstallGateOptions {
  cwd?: string;
  sandbox?: boolean;
  allowScripts?: string[];
  allowUntested?: boolean;
  strict?: boolean;
  onRollback?: (reason: string, effectiveVersion: string) => void;
  onSandboxNotice?: (scan: SandboxScanResult) => void;
}

export interface PreInstallGateResult {
  firewall: FirewallEvaluation;
  sandbox?: SandboxScanResult;
  effectiveVersion?: string;
}

/**
 * Injects sandbox security arguments into native package manager CLI arguments.
 */
export function injectSandboxFlags(
  ecosystem: Ecosystem,
  command: string,
  args: string[],
  pkgName?: string,
  options?: SandboxEnforceOptions,
): string[] {
  if (!options?.enabled) return args;

  const isAllowed = pkgName && options.allowScripts?.includes(pkgName);
  if (isAllowed) return args;

  const adapter = engineRegistry.getAdapter(ecosystem);
  if (adapter?.injectSandboxFlags) {
    return adapter.injectSandboxFlags(command, args);
  }

  return [...args];
}

/**
 * Evaluates whether a package should be allowed or blocked by the sandbox policy.
 */
export async function evaluateSandboxGate(
  pkg: PackageSpec,
  options?: SandboxEnforceOptions,
): Promise<SandboxScanResult> {
  const fullPkgName = formatPackageName(pkg);

  if (!options?.enabled) {
    return {
      safe: true,
      package: fullPkgName,
      ecosystem: pkg.ecosystem,
      scripts: [],
      blocked: false,
      neutralized: false,
    };
  }

  return scanPackageLifecycleScripts(fullPkgName, pkg.version, {
    allowScripts: options.allowScripts,
    ecosystem: pkg.ecosystem,
    strict: options.strict,
  });
}

/**
 * Unified pre-install security gate combining SupplyChainFirewall evaluation
 * (quarantine rollback + license policy) and ecosystem-aware sandbox script scanning.
 */
export async function enforcePreInstallSecurityGate(
  pkg: PackageSpec,
  options?: PreInstallGateOptions,
): Promise<PreInstallGateResult> {
  const fullPkgName = formatPackageName(pkg);

  // 1. Live Supply-Chain & License Firewall
  const firewall = await enforcePackageFirewall(pkg, {
    allowUntested: options?.allowUntested,
    cwd: options?.cwd,
  });

  if (firewall.rollbackOccurred) {
    pkg.version = firewall.effectiveVersion;
    options?.onRollback?.(
      firewall.rollbackReason || `Rolled back ${fullPkgName} to ${firewall.effectiveVersion}`,
      firewall.effectiveVersion,
    );
  }

  // 2. Ecosystem-aware Lifecycle / Build-Hook Sandbox Check
  let sandbox: SandboxScanResult | undefined;
  if (options?.sandbox) {
    sandbox = await evaluateSandboxGate(pkg, {
      enabled: true,
      allowScripts: options.allowScripts,
      strict: options.strict,
    });

    if (sandbox.blocked) {
      throw new Error(
        `[SECURITY GATE] Package '${fullPkgName}' was blocked by Poly supply-chain sandbox.\n` +
          `Reason: ${sandbox.details}\n` +
          `Remediation: ${sandbox.remediation}`,
      );
    }

    if (sandbox.scripts.length > 0 && sandbox.neutralized) {
      options?.onSandboxNotice?.(sandbox);
    }
  }

  return {
    firewall,
    sandbox,
    effectiveVersion: pkg.version,
  };
}
