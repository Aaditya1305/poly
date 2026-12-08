export type DiagnosticStatus = "OK" | "WARN" | "FAIL";

export type DiagnosticCategory =
  | "Toolchain"
  | "BuildEnvironment"
  | "NetworkRegistry"
  | "WorkspaceIntegrity";

export interface DiagnosticCheckItem {
  id: string;
  name: string;
  category: DiagnosticCategory;
  status: DiagnosticStatus;
  message: string;
  version?: string;
  remediation?: string;
}

export interface DoctorReport {
  overallStatus: DiagnosticStatus;
  passedCount: number;
  warnCount: number;
  failCount: number;
  checks: DiagnosticCheckItem[];
  durationMs: number;
}

export interface DoctorFixPlanItem {
  checkId: string;
  name: string;
  status: DiagnosticStatus;
  description: string;
  command?: string;
  args?: string[];
  manualHint?: string;
  canAutoApply: boolean;
  category: "toolchain" | "workspace" | "config";
}

export interface DoctorFixResult {
  checkId: string;
  name: string;
  action: "fixed" | "skipped" | "failed" | "manual";
  command?: string;
  message: string;
}

export interface DoctorFixOptions {
  yes?: boolean;
  dryRun?: boolean;
  interactive?: boolean;
  platform?: NodeJS.Platform;
  promptFn?: (plan: DoctorFixPlanItem) => Promise<boolean>;
  executor?: (command: string, args: string[], cwd: string) => boolean;
}

export interface DoctorFixReport {
  report: DoctorReport;
  plans: DoctorFixPlanItem[];
  results: DoctorFixResult[];
  fixedCount: number;
  manualCount: number;
}
