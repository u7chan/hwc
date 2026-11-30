import { parseAnsi } from "./ansi";

const PROMPT = /^>(?: |$)/;
const RULE = /^─{4,}$/u;
const WORKING = /^esc to cancel(?:\s|$)/;
const SPINNER = /^[\u2800-\u28ff] {2}/u;
const SPINNER_DETAIL = /^└(?:\s|$)/u;
const THOUGHT_SUMMARY = /^▸ Thought for \d+[hms](?: \d+[hms])*$/u;

function wrapped(line: string): boolean {
  return line === "" || line.startsWith("  ");
}

function withoutWhitespace(text: string): string {
  return text.replace(/\s+/g, "");
}

function composerStart(lines: readonly string[]): number {
  const status = lines.findLastIndex((line) => line !== "");
  if (status < 3 || !WORKING.test(lines[status]!)) return -1;
  const rule = lines[status - 1]!;
  if (!RULE.test(rule)) return -1;

  const top = lines.findLastIndex((line, index) => index < status - 1 && line === rule);
  if (top < 0 || top + 1 >= status - 1 || !PROMPT.test(lines[top + 1]!)) return -1;
  return lines.slice(top + 2, status - 1).every(wrapped) ? top : -1;
}

function promptEnd(lines: readonly string[], before: number, prompt: string): number {
  const start = lines.findLastIndex((line, index) => index < before && PROMPT.test(line));
  if (start < 0) return -1;

  // 日本語の語中にも折り返しが入るので、TUI と履歴の照合でだけ空白を無視する。
  const expected = withoutWhitespace(prompt);
  if (expected === "") return -1;
  let offset = 0;
  for (let i = start; i < before; i += 1) {
    const line = lines[i]!;
    if (i !== start && !wrapped(line)) return -1;
    const part = withoutWhitespace(i === start ? line.slice(1) : line);
    if (!expected.startsWith(part, offset)) return -1;
    offset += part.length;
    if (offset === expected.length) {
      const next = lines[i + 1]!;
      // 折り返された別の入力の先頭だけが一致しても、後半を出力扱いしない。
      return i + 1 === before || next === "" || SPINNER.test(next) ? i + 1 : -1;
    }
  }
  return -1;
}

export function agyLiveOutput(screen: string, prompt: string): string | null {
  const rows = screen.split("\n");
  const lines = rows.map((line) =>
    parseAnsi(line)
      .map((part) => part.text)
      .join("")
      .trimEnd(),
  );
  // agy 1.5.20 の画面を読む。境界が揃わないときは、生の入力欄や過去の出力を自動表示しない。
  const composer = composerStart(lines);
  if (composer < 0) return null;
  let start = promptEnd(lines, composer, prompt);
  if (start < 0) return null;

  let end = composer;
  while (start < end && lines[end - 1] === "") end -= 1;
  const spinnerEnd = SPINNER_DETAIL.test(lines[end - 1] ?? "") ? end - 1 : end;
  if (spinnerEnd > start && SPINNER.test(lines[spinnerEnd - 1]!)) end = spinnerEnd - 1;

  while (start < end && (lines[start] === "" || THOUGHT_SUMMARY.test(lines[start]!))) start += 1;
  while (start < end && lines[end - 1] === "") end -= 1;
  return start < end ? rows.slice(start, end).join("\n") : null;
}
