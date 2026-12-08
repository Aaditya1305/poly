import type { AuditReport } from "./types.js";

function advisoryUrl(id: string, reference?: string): string {
  if (reference) {
    try {
      const url = new URL(reference);
      if (url.protocol === "https:" || url.protocol === "http:") return url.href;
    } catch {
      // Advisory feeds can omit a usable reference.
    }
  }
  return `https://osv.dev/vulnerability/${encodeURIComponent(id)}`;
}

/**
 * Generates an OASIS standard SARIF v2.1.0 payload for GitHub Security and SonarQube.
 */
export function generateSarifReport(report: AuditReport): string {
  const rules = report.findings.map((f) => {
    const helpUri = advisoryUrl(f.id, f.referenceUrl);
    const remediation = f.fixedVersion
      ? `Upgrade to version \`${f.fixedVersion}\`.`
      : "Review the advisory for remediation instructions.";
    return {
      id: f.id,
      name: `Vulnerability in ${f.packageName}`,
      shortDescription: { text: f.summary },
      fullDescription: { text: f.details || f.summary },
      helpUri,
      help: {
        text: `Package: ${f.packageName} (${f.ecosystem})\nInstalled: ${f.installedVersion}\nFixed in: ${
          f.fixedVersion ?? "No fix available"
        }\nReference: ${helpUri}`,
        markdown: `**Package**: \`${f.packageName}\` (\`${f.ecosystem}\`)\n\n**Installed Version**: \`${
          f.installedVersion
        }\`\n\n**Remediation**: ${remediation}\n\n[Read advisory and remediation guidance](<${helpUri}>)`,
      },
      defaultConfiguration: {
        level: f.severity === "CRITICAL" || f.severity === "HIGH" ? "error" : "warning",
      },
      properties: {
        severity: f.severity,
        cvssScore: f.cvssScore,
      },
    };
  });

  const results = report.findings.map((f) => {
    const level = f.severity === "CRITICAL" || f.severity === "HIGH" ? "error" : "warning";
    const remediation = f.fixedVersion ? ` Upgrade ${f.packageName} to ${f.fixedVersion}.` : "";

    return {
      ruleId: f.id,
      level,
      message: {
        text: `[${f.severity}] Vulnerability in ${f.packageName}@${f.installedVersion}: ${f.summary}.${remediation}`,
      },
      locations: [
        {
          physicalLocation: {
            artifactLocation: {
              uri: `${f.memberPath}/poly.lock`,
            },
            region: {
              startLine: 1,
              startColumn: 1,
            },
          },
        },
      ],
    };
  });

  const sarif = {
    $schema:
      "https://docs.oasis-open.org/sarif/sarif/v2.1.0/errata01/os/schemas/sarif-schema-2.1.0.json",
    version: "2.1.0",
    runs: [
      {
        tool: {
          driver: {
            name: "poly",
            version: "0.1.0",
            informationUri: "https://poly.ritualdev.in",
            rules,
          },
        },
        results,
      },
    ],
  };

  return JSON.stringify(sarif, null, 2);
}
