export interface Token {
  text: string;
  cls?: "kw" | "fn" | "st" | "nu" | "cm" | "op";
}

const PATTERN =
  /(\/\/.*$|\/\*.*?(?:\*\/|$))|("(?:[^"\\]|\\.)*"?|'(?:[^'\\]|\\.)*'?|`(?:[^`\\]|\\.)*`?)|(?<![A-Za-z0-9_$])(-?\d+(?:\.\d+)?)(?![A-Za-z0-9_$])|\b(import|from|const|let|export|default|as|type|return|function)\b|([A-Za-z_$][\w$]*)(?=\()|(=>|=)/g;

const CLASSES = ["cm", "st", "nu", "kw", "fn", "op"] as const;

/** Splits source into highlighted lines. Block comments may span lines. */
export function highlight(source: string): Token[][] {
  let inComment = false;
  return source.split("\n").map((line) => {
    const tokens: Token[] = [];
    let rest = line;
    if (inComment) {
      const end = line.indexOf("*/");
      if (end < 0) return [{ text: line, cls: "cm" }];
      tokens.push({ text: line.slice(0, end + 2), cls: "cm" });
      rest = line.slice(end + 2);
      inComment = false;
    }
    let from = 0;
    for (const match of rest.matchAll(PATTERN)) {
      if (match.index > from) tokens.push({ text: rest.slice(from, match.index) });
      const group = match.slice(1).findIndex((g) => g !== undefined);
      tokens.push({ text: match[0], cls: CLASSES[group] });
      if (match[0].startsWith("/*") && !match[0].endsWith("*/")) inComment = true;
      from = match.index + match[0].length;
    }
    if (from < rest.length) tokens.push({ text: rest.slice(from) });
    return tokens;
  });
}

export type Change = "add" | "mod" | undefined;

/** Marks each line of `after` as added or modified relative to `before`. */
export function lineChanges(before: string, after: string): Change[] {
  const a = before.split("\n");
  const b = after.split("\n");
  const table = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0));
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      table[i][j] = a[i] === b[j] ? table[i + 1][j + 1] + 1 : Math.max(table[i + 1][j], table[i][j + 1]);
    }
  }
  const changes: Change[] = new Array(b.length).fill(undefined);
  let i = 0;
  let j = 0;
  let removed = 0;
  let added: number[] = [];
  const flush = () => {
    for (const line of added) changes[line] = removed > 0 ? "mod" : "add";
    removed = 0;
    added = [];
  };
  while (j < b.length) {
    if (i < a.length && a[i] === b[j]) {
      flush();
      i++;
      j++;
    } else if (i < a.length && table[i + 1][j] >= table[i][j + 1]) {
      removed++;
      i++;
    } else {
      added.push(j++);
    }
  }
  flush();
  return changes;
}
