import { constantTemplate, execToolCalls } from "./execSummary.ts";

const BEGIN = "*** Begin Patch";
const WHOLE_PATCH = /^\*\*\* Begin Patch\r?\n(?:[\s\S]*\r?\n)?\*\*\* End Patch\s*$/;

/** The `"…"` or `` `…` `` literal that opens at `at`, quotes included; null when none closes. */
function literalAt(input: string, at: number): string | null {
  const quote = input[at];
  if (quote !== '"' && quote !== "`") return null;
  for (let end = input.indexOf(quote, at + 1); end >= 0; end = input.indexOf(quote, end + 1)) {
    let slash = end;
    while (input[slash - 1] === "\\") slash--;
    // An odd run of backslashes escapes this quote; an even one is escaped pairs.
    if ((end - slash) % 2 === 0) return input.slice(at, end + 1);
  }
  return null;
}

export function patchText(input: string): string | null {
  const trimmed = input.trimStart();
  if (trimmed.startsWith(BEGIN)) return WHOLE_PATCH.test(trimmed) ? trimmed : null;
  let literal: string | undefined;
  let bindings: string | undefined;
  for (const tool of execToolCalls(input)) {
    if (tool.name !== "apply_patch") continue;
    let at = tool.argumentsAt;
    while (/\s/.test(input[at] ?? "")) at++;
    const direct = literalAt(input, at);
    if (direct !== null && /^\s*,?\s*\)/.test(input.slice(at + direct.length))) {
      literal = direct;
      const marker = /(?:text\s*\(\s*)?await\s+tools\s*\.\s*apply_patch\s*\(\s*$/.exec(input.slice(0, tool.argumentsAt));
      if (marker) bindings = input.slice(0, marker.index);
      break;
    }
    const argument = /^\s*([A-Za-z_$][\w$]*)\s*,?\s*\)/.exec(input.slice(tool.argumentsAt));
    if (!argument) continue;
    const tokens = /"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|`(?:[^`\\]|\\.)*`|\/\*[\s\S]*?\*\/|\/\/[^\n]*|\bconst\s+([A-Za-z_$][\w$]*)\s*=\s*("(?:[^"\\]|\\.)*"|`(?:[^`\\]|\\.)*`)\s*;/g;
    const declarations = [...input.slice(0, tool.argumentsAt).matchAll(tokens)].filter((match) => match[1] === argument[1]);
    const declaration = declarations.length === 1 ? declarations[0] : undefined;
    if (declaration !== undefined) {
      literal = declaration[2];
      const between = input.slice(declaration.index + declaration[0].length, tool.argumentsAt);
      if (/^\s*(?:const\s+[A-Za-z_$][\w$]*\s*=\s*)?(?:text\s*\(\s*)?await\s+tools\s*\.\s*apply_patch\s*\(\s*$/.test(between)) bindings = input.slice(0, declaration.index);
    }
    if (literal !== undefined) break;
  }
  if (literal === undefined) return null;
  let text: string;
  if (literal.startsWith("`")) {
    if (literal.includes("${")) {
      const resolved = bindings === undefined ? null : constantTemplate(literal, bindings);
      if (resolved === null) return null;
      text = resolved;
    } else text = literal.slice(1, -1).replace(/\\`/g, "`");
  }
  else {
    try { text = JSON.parse(literal) as string; } catch { return null; }
  }
  return WHOLE_PATCH.test(text.trimStart()) ? text.trimStart() : null;
}

export function patchFiles(patch: string): string[] {
  const files: string[] = [];
  for (const match of patch.matchAll(/^\*\*\* (?:Update|Add|Delete) File: (.+)$/gm)) {
    const file = match[1]!.trim();
    if (!files.includes(file)) files.push(file);
  }
  return files;
}
