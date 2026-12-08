/**
 * Linear-time string helpers used across URL canonicalization and manifest extractors
 * to avoid polynomial regular expression backtracking on untrusted inputs.
 */

/**
 * Strips all trailing forward slashes from a URL or base path in O(n) time.
 */
export function trimTrailingSlashes(value: string): string {
  let end = value.length;
  while (end > 0 && value.charCodeAt(end - 1) === 47) {
    end -= 1;
  }
  return end === value.length ? value : value.slice(0, end);
}

/**
 * Removes an inline comment starting at the first occurrence of `marker`.
 */
export function stripLineComment(line: string, marker: string): string {
  const idx = line.indexOf(marker);
  return idx === -1 ? line : line.slice(0, idx);
}

/**
 * Finds the balanced closing index for a delimited block starting at `openIdx`,
 * returning -1 when no matching closer exists.
 */
export function findBalancedDelimiterEnd(
  content: string,
  openIdx: number,
  openChar: string,
  closeChar: string,
): number {
  let depth = 0;
  for (let i = openIdx; i < content.length; i += 1) {
    const ch = content[i];
    if (ch === openChar) depth += 1;
    else if (ch === closeChar) {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

/**
 * Extracts raw inner slices bounded by non-nested `openTag` / `closeTag` markers in O(n) time.
 */
export function extractBetweenMarkers(
  content: string,
  openTag: string,
  closeTag: string,
  caseInsensitive = true,
): string[] {
  const results: string[] = [];
  const haystack = caseInsensitive ? content.toLowerCase() : content;
  const openNeedle = caseInsensitive ? openTag.toLowerCase() : openTag;
  const closeNeedle = caseInsensitive ? closeTag.toLowerCase() : closeTag;

  let cursor = 0;
  while (cursor < content.length) {
    const start = haystack.indexOf(openNeedle, cursor);
    if (start === -1) break;
    const bodyStart = start + openNeedle.length;
    const end = haystack.indexOf(closeNeedle, bodyStart);
    if (end === -1) break;
    results.push(content.slice(bodyStart, end));
    cursor = end + closeNeedle.length;
  }
  return results;
}

/**
 * Splits a `<name>-<version>` package entry where `<version>` starts with an ASCII digit.
 */
export function splitVersionSuffix(
  entry: string,
  versionPattern = /^[0-9][A-Za-z0-9._-]*$/,
): { name: string; version: string } | null {
  const dashIdx = entry.lastIndexOf("-");
  if (dashIdx > 0) {
    const candidateName = entry.slice(0, dashIdx);
    const candidateVer = entry.slice(dashIdx + 1);
    if (/^[A-Za-z0-9_+.-]+$/.test(candidateName) && versionPattern.test(candidateVer)) {
      return { name: candidateName, version: candidateVer };
    }
  }
  if (/^[A-Za-z0-9_+.-]+$/.test(entry)) {
    return { name: entry, version: "latest" };
  }
  return null;
}
