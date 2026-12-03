import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import type { PolicyViolation, VulnerabilitySeverity } from "./types.js";

export interface OpaInputDocument {
  workspaceDir: string;
  packages: Array<{
    name: string;
    ecosystem: string;
    version: string;
    license: string;
  }>;
  vulnerabilities: Array<{
    id: string;
    packageName: string;
    ecosystem: string;
    severity: VulnerabilitySeverity;
    installedVersion: string;
    fixedVersion?: string;
  }>;
  lockfile: {
    checked: boolean;
    drifted: boolean;
    issuesCount: number;
  };
}

export interface OpaEvalResult {
  engine: "opa-cli" | "builtin-rego";
  modulesLoaded: number;
  violations: PolicyViolation[];
}

interface ParsedRegoRule {
  packageName: string;
  ruleKind: "deny" | "violation";
  bodyLines: string[];
}

function loadRegoSources(bundlePath: string): Array<{ file: string; source: string }> {
  if (!fs.existsSync(bundlePath)) {
    throw new Error(`OPA policy bundle path does not exist: ${bundlePath}`);
  }
  const stat = fs.statSync(bundlePath);
  if (stat.isFile()) {
    return [{ file: bundlePath, source: fs.readFileSync(bundlePath, "utf8") }];
  }
  const out: Array<{ file: string; source: string }> = [];
  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.isFile() && entry.name.endsWith(".rego")) {
        out.push({ file: full, source: fs.readFileSync(full, "utf8") });
      }
    }
  };
  walk(bundlePath);
  return out;
}

function parseRegoRules(source: string): ParsedRegoRule[] {
  const pkgMatch = source.match(/^\s*package\s+([a-zA-Z0-9_.]+)/m);
  const packageName = pkgMatch ? pkgMatch[1] : "poly.policy";
  const rules: ParsedRegoRule[] = [];

  const ruleHeaderRe = /(deny|violation)\s*\[[^\]]*\]\s*\{/g;
  for (let match = ruleHeaderRe.exec(source); match !== null; match = ruleHeaderRe.exec(source)) {
    const startIdx = match.index + match[0].length;
    let depth = 1;
    let pos = startIdx;
    while (pos < source.length && depth > 0) {
      if (source[pos] === "{") depth++;
      else if (source[pos] === "}") depth--;
      pos++;
    }
    const block = source.slice(startIdx, pos - 1);
    const lines = block
      .split(/\r?\n/)
      .map((l) => l.replace(/#.*$/, "").trim())
      .filter(Boolean);
    rules.push({
      packageName,
      ruleKind: match[1] as "deny" | "violation",
      bodyLines: lines,
    });
  }
  return rules;
}

function evalBuiltinRegoRules(rules: ParsedRegoRule[], input: OpaInputDocument): PolicyViolation[] {
  const violations: PolicyViolation[] = [];

  for (const rule of rules) {
    // Check iterating variable patterns (e.g. `some pkg in input.packages`, `pkg := input.packages[_]`,
    // `v := input.vulnerabilities[_]`, or direct scalar predicates on `input.lockfile.drifted == true`).
    let msgTemplate = "Policy rule denied workspace compliance";
    for (const line of rule.bodyLines) {
      const assignMsg = line.match(/^msg\s*:=\s*["'](.+)["']$/);
      if (assignMsg) msgTemplate = assignMsg[1];
      const sprintfMatch = line.match(/^msg\s*:=\s*sprintf\(\s*["']([^"']+)["']/);
      if (sprintfMatch) msgTemplate = sprintfMatch[1];
    }

    const usesVulns = rule.bodyLines.some((l) => l.includes("input.vulnerabilities"));
    const usesPkgs = rule.bodyLines.some((l) => l.includes("input.packages"));
    const usesLockfile = rule.bodyLines.some((l) => l.includes("input.lockfile"));

    const checkPredicates = (ctx: Record<string, unknown>, varName?: string): boolean => {
      for (const line of rule.bodyLines) {
        if (line.startsWith("msg :=") || line.startsWith("msg:=")) continue;
        if (/^some\s+\w+\s+in\s+input\./.test(line)) continue;
        if (/^\w+\s*:=\s*input\.(packages|vulnerabilities)\[_\]$/.test(line)) continue;

        const resolveField = (expr: string): unknown => {
          const clean = expr.trim();
          if (
            (clean.startsWith('"') && clean.endsWith('"')) ||
            (clean.startsWith("'") && clean.endsWith("'"))
          ) {
            return clean.slice(1, -1);
          }
          if (clean === "true") return true;
          if (clean === "false") return false;
          if (/^-?\d+(\.\d+)?$/.test(clean)) return Number(clean);
          const parts = clean.split(".");
          const walkObj = (root: unknown, keys: string[]): unknown => {
            let cur: unknown = root;
            for (const p of keys) {
              if (cur && typeof cur === "object") {
                cur = (cur as Record<string, unknown>)[p];
              } else {
                return undefined;
              }
            }
            return cur;
          };
          if (varName && parts[0] === varName) {
            return walkObj(ctx, parts.slice(1));
          }
          if (parts[0] === "input") {
            return walkObj(input, parts.slice(1));
          }
          return undefined;
        };

        const containsMatch = line.match(/^contains\(\s*([^,]+)\s*,\s*([^)]+)\s*\)$/);
        if (containsMatch) {
          const haystack = String(resolveField(containsMatch[1]) ?? "");
          const needle = String(resolveField(containsMatch[2]) ?? "");
          if (!haystack.toLowerCase().includes(needle.toLowerCase())) return false;
          continue;
        }

        const inSetMatch = line.match(/^([^\s]+)\s+in\s+\[([^\]]+)\]$/);
        if (inSetMatch) {
          const left = String(resolveField(inSetMatch[1]) ?? "");
          const items = inSetMatch[2].split(",").map((s) => s.trim().replace(/^["']|["']$/g, ""));
          if (!items.includes(left)) return false;
          continue;
        }

        const cmpMatch = line.match(/^(.+?)\s*(==|!=|>=|<=|>|<)\s*(.+)$/);
        if (cmpMatch) {
          const left = resolveField(cmpMatch[1]);
          const op = cmpMatch[2];
          const right = resolveField(cmpMatch[3]);
          if (op === "==" && left !== right) return false;
          if (op === "!=" && left === right) return false;
          if (op === ">=" && Number(left) < Number(right)) return false;
          if (op === "<=" && Number(left) > Number(right)) return false;
          if (op === ">" && Number(left) <= Number(right)) return false;
          if (op === "<" && Number(left) >= Number(right)) return false;
          continue;
        }

        // Bare truthy identifier (e.g. `input.lockfile.drifted`)
        if (/^(input|[a-zA-Z_]\w*)(\.[a-zA-Z_]\w*)*$/.test(line)) {
          if (!resolveField(line)) return false;
        }
      }
      return true;
    };

    if (usesVulns) {
      const varMatch = rule.bodyLines
        .map((l) => l.match(/(?:some\s+(\w+)\s+in|(\w+)\s*:=)\s*input\.vulnerabilities/))
        .find(Boolean);
      const varName = varMatch?.[1] || varMatch?.[2] || "v";
      for (const v of input.vulnerabilities) {
        if (checkPredicates(v as unknown as Record<string, unknown>, varName)) {
          violations.push({
            rule: `OPA:${rule.packageName}`,
            packageName: v.packageName,
            severity: v.severity,
            message: msgTemplate.replace(/%s/, v.id || v.packageName),
          });
        }
      }
    } else if (usesPkgs) {
      const varMatch = rule.bodyLines
        .map((l) => l.match(/(?:some\s+(\w+)\s+in|(\w+)\s*:=)\s*input\.packages/))
        .find(Boolean);
      const varName = varMatch?.[1] || varMatch?.[2] || "pkg";
      for (const pkg of input.packages) {
        if (checkPredicates(pkg as unknown as Record<string, unknown>, varName)) {
          violations.push({
            rule: `OPA:${rule.packageName}`,
            packageName: pkg.name,
            severity: "HIGH",
            message: msgTemplate.replace(/%s/, pkg.name),
          });
        }
      }
    } else if (usesLockfile) {
      if (checkPredicates({})) {
        violations.push({
          rule: `OPA:${rule.packageName}`,
          severity: "CRITICAL",
          message: msgTemplate,
        });
      }
    }
  }

  return violations;
}

export class OpaPolicyEngine {
  async evaluateBundle(
    bundlePath: string,
    input: OpaInputDocument,
    options?: { useCli?: boolean; opaBinary?: string },
  ): Promise<OpaEvalResult> {
    const resolvedBundle = path.resolve(bundlePath);
    const sources = loadRegoSources(resolvedBundle);
    if (sources.length === 0) {
      return { engine: "builtin-rego", modulesLoaded: 0, violations: [] };
    }

    if (options?.useCli !== false) {
      try {
        const cliViolations = await this.tryRunOpaCli(
          options?.opaBinary || "opa",
          resolvedBundle,
          input,
        );
        if (cliViolations !== null) {
          return {
            engine: "opa-cli",
            modulesLoaded: sources.length,
            violations: cliViolations,
          };
        }
      } catch {
        // Fallback to built-in Rego evaluator when opa binary is not installed
      }
    }

    const allRules = sources.flatMap((s) => parseRegoRules(s.source));
    return {
      engine: "builtin-rego",
      modulesLoaded: sources.length,
      violations: evalBuiltinRegoRules(allRules, input),
    };
  }

  private tryRunOpaCli(
    binary: string,
    bundlePath: string,
    input: OpaInputDocument,
  ): Promise<PolicyViolation[] | null> {
    return new Promise((resolve) => {
      const child = execFile(
        binary,
        ["eval", "--format", "json", "--data", bundlePath, "--stdin-input", "data"],
        { timeout: 5000 },
        (err, stdout) => {
          if (err) {
            resolve(null);
            return;
          }
          try {
            const parsed = JSON.parse(stdout) as {
              result?: Array<{ expressions?: Array<{ value?: Record<string, unknown> }> }>;
            };
            const violations: PolicyViolation[] = [];
            const root = parsed.result?.[0]?.expressions?.[0]?.value || {};
            const collectDenies = (node: unknown, prefix: string) => {
              if (!node || typeof node !== "object") return;
              for (const [k, v] of Object.entries(node as Record<string, unknown>)) {
                if ((k === "deny" || k === "violation") && Array.isArray(v)) {
                  for (const msg of v) {
                    violations.push({
                      rule: `OPA:${prefix}`,
                      severity: "HIGH",
                      message: String(msg),
                    });
                  }
                } else if (typeof v === "object") {
                  collectDenies(v, prefix ? `${prefix}.${k}` : k);
                }
              }
            };
            collectDenies(root, "");
            resolve(violations);
          } catch {
            resolve(null);
          }
        },
      );
      child.stdin?.end(JSON.stringify(input));
    });
  }
}
