import type { OutdatedScanReport, SemverDiff } from "./types.js";

export interface OutdatedFormatOptions {
  color?: boolean;
}

const ANSI_ESCAPE_PATTERN = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, "g");

const HEADERS = ["Package", "Current", "Latest", "Type", "Ecosystem", "Location"] as const;

const DIFF_COLORS: Record<SemverDiff, string> = {
  major: "\x1b[31m",
  minor: "\x1b[33m",
  patch: "\x1b[32m",
  prerelease: "\x1b[36m",
  unknown: "\x1b[90m",
};

/**
 * Strips ANSI SGR escape sequences from a string so visible width can be measured accurately.
 */
export function stripAnsi(text: string): string {
  return text.replace(ANSI_ESCAPE_PATTERN, "");
}

/**
 * Determines whether ANSI color output should be enabled, respecting NO_COLOR.
 */
export function isColorEnabled(colorOverride?: boolean): boolean {
  if (colorOverride !== undefined) {
    return colorOverride;
  }
  const noColor = process.env.NO_COLOR;
  return noColor === undefined || noColor === "";
}

function style(text: string, ansiCode: string, useColor: boolean): string {
  return useColor ? `${ansiCode}${text}\x1b[0m` : text;
}

function padVisible(text: string, targetWidth: number): string {
  const visibleLen = stripAnsi(text).length;
  const padding = Math.max(0, targetWidth - visibleLen);
  return `${text}${" ".repeat(padding)}`;
}

function formatDiffTag(diff: SemverDiff, useColor: boolean): string {
  const tag = diff.toUpperCase();
  if (!useColor) {
    return tag;
  }
  const colorCode = DIFF_COLORS[diff];
  return colorCode ? `${colorCode}${tag}\x1b[0m` : tag;
}

/**
 * Formats an OutdatedScanReport into an aligned table, legend, and summary string.
 */
export function formatOutdatedReport(
  report: OutdatedScanReport,
  options: OutdatedFormatOptions = {},
): string {
  const useColor = isColorEnabled(options.color);
  const lines: string[] = [];

  const countText = style(String(report.outdatedCount), "\x1b[1m", useColor);
  lines.push(
    `\nFound ${countText} outdated package(s) across ${report.totalScanned} scanned (${report.durationMs}ms):\n`,
  );

  const rawRows = report.packages.map((item) => [
    item.name,
    item.current,
    item.latest,
    formatDiffTag(item.diff, useColor),
    item.ecosystem,
    item.memberPath,
  ]);

  const colWidths = HEADERS.map((header, colIdx) => {
    let maxWidth = header.length;
    for (const row of rawRows) {
      const cellWidth = stripAnsi(row[colIdx] ?? "").length;
      if (cellWidth > maxWidth) {
        maxWidth = cellWidth;
      }
    }
    return maxWidth;
  });

  const formatRow = (cells: readonly string[]): string =>
    cells
      .map((cell, idx) => (idx < cells.length - 1 ? padVisible(cell, colWidths[idx]) : cell))
      .join("  ");

  const headerRow = formatRow(HEADERS);
  lines.push(style(headerRow, "\x1b[4m", useColor));

  for (const row of rawRows) {
    lines.push(formatRow(row));
  }

  if (useColor) {
    lines.push(
      "\n\x1b[90mLegend: \x1b[31mMAJOR\x1b[90m (Breaking) | \x1b[33mMINOR\x1b[90m (Features) | \x1b[32mPATCH\x1b[90m (Bug Fixes)\x1b[0m",
    );
  } else {
    lines.push("\nLegend: MAJOR (Breaking) | MINOR (Features) | PATCH (Bug Fixes)");
  }

  lines.push(
    `Summary: ${report.majorCount} major, ${report.minorCount} minor, ${report.patchCount} patch updates available.`,
  );

  const upgradeCmd = style("poly upgrade", "\x1b[1m", useColor);
  lines.push(`Run '${upgradeCmd}' to automatically upgrade manifests and synchronize poly.lock.\n`);

  return lines.join("\n");
}
