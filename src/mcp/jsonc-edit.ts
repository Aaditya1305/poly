interface Token {
  value: string;
  start: number;
  end: number;
}

function jsoncTokens(source: string): { json: string; tokens: Token[] } {
  const pattern =
    /"(?:\\[\s\S]|[^"\\])*"|\/\/[^\r\n]*|\/\*[\s\S]*?\*\/|[{}\[\],:]|[^ \t\r\n{}\[\],:"/]+/g;
  const tokens: Token[] = [];
  const masked = source.split("");
  for (const match of source.matchAll(pattern)) {
    const value = match[0];
    const start = match.index;
    const end = start + value.length;
    if (value.startsWith("//") || value.startsWith("/*")) {
      for (let index = start; index < end; index++) {
        if (masked[index] !== "\r" && masked[index] !== "\n") masked[index] = " ";
      }
    } else {
      const previous = tokens.at(-1);
      if (previous?.value === "," && (value === "}" || value === "]")) {
        masked[previous.start] = " ";
        tokens.pop();
      }
      tokens.push({ value, start, end });
    }
  }
  return { json: masked.join(""), tokens };
}

export function parseJsonc(source: string): unknown {
  const { json } = jsoncTokens(source);
  return JSON.parse(json.trim() === "" ? "{}" : json);
}

function endOfValue(tokens: Token[], start: number): number {
  let depth = 0;
  let cursor = start;
  do {
    const value = tokens[cursor++].value;
    if (value === "{" || value === "[") depth++;
    if (value === "}" || value === "]") depth--;
  } while (depth > 0);
  return cursor;
}

function fieldIndex(tokens: Token[], object: number, name: string): number | undefined {
  let match: number | undefined;
  for (let cursor = object + 1; tokens[cursor].value !== "}"; ) {
    if (JSON.parse(tokens[cursor].value) === name) match = cursor + 2;
    cursor = endOfValue(tokens, cursor + 2);
    if (tokens[cursor].value === ",") cursor++;
  }
  return match;
}

/** Update one field in a validated JSONC object using its original source offsets. */
export function setJsoncField(source: string, path: string[], value: unknown): string {
  const { tokens } = jsoncTokens(source);
  const newline = source.includes("\r\n") ? "\r\n" : "\n";
  const indent = source.match(/^[\t ]+(?=")/m)?.[0] ?? "  ";
  if (!tokens.length) {
    const object = path.reduceRight((child, key) => ({ [key]: child }), value);
    const prefix = source.endsWith("\n") || !source ? source : source + newline;
    return prefix + JSON.stringify(object, null, indent).replaceAll("\n", newline) + newline;
  }

  let object = 0;
  for (const [depth, key] of path.entries()) {
    const field = fieldIndex(tokens, object, key);
    if (field === undefined) {
      const child = path
        .slice(depth + 1)
        .reduceRight((nested, name) => ({ [name]: nested }), value);
      const serialized = JSON.stringify(child, null, indent).replaceAll(
        "\n",
        newline + indent.repeat(depth + 1),
      );
      const start = tokens[object].end;
      const line = newline + indent.repeat(depth + 1) + JSON.stringify(key) + ": " + serialized;
      const suffix = tokens[object + 1].value === "}" ? newline + indent.repeat(depth) : ",";
      return source.slice(0, start) + line + suffix + source.slice(start);
    }
    if (depth === path.length - 1) {
      const start = tokens[field].start;
      const end = tokens[endOfValue(tokens, field) - 1].end;
      return source.slice(0, start) + JSON.stringify(value) + source.slice(end);
    }
    object = field;
  }
  return source;
}
