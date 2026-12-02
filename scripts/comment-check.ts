// 検査の目的と返済の手順は docs/comments.md。ここには検査に要るものだけを置く。
export const MIN_BODY_LINES = 5;
// 設定ファイルへ出さない。差分に出ないと、返済の PR で下げ忘れても気付けない。
export const LONG_COMMENT_BUDGET = 26;

const ROOTS = "{src,e2e,claude-mod,scripts}";
const EXTENSIONS = "{ts,tsx,mjs}";

export type LongComment = { line: number; lines: number; chars: number };
export type Inspection = { long: LongComment[]; doc: number[] };
export type RepoReport = {
  long: (LongComment & { file: string })[];
  doc: { file: string; line: number }[];
};

type Raw = { kind: "line" | "block"; start: number; end: number };

const IDENT = /[A-Za-z0-9_$]/;
const REGEX_AFTER_WORD = new Set([
  "return",
  "typeof",
  "case",
  "in",
  "of",
  "delete",
  "void",
  "throw",
  "new",
  "else",
  "do",
  "yield",
  "await",
  "instanceof",
]);
const REGEX_AFTER_PUNCT = "(,=:[!&|?{};+-*%<>~^";

// TypeScript 7 は JS の scanner API を持たない。行頭の // を拾う正規表現では、文字列や正規表現の中を誤検出する。
function scan(text: string): Raw[] {
  const out: Raw[] = [];
  const stack: ("{" | "`")[] = [];
  const n = text.length;
  let i = 0;
  let prev = "";
  let word = "";

  // JSX の文中の ' は文字列ではない。行末で打ち切り、後続の行へ波及させない。
  const skipString = (from: number): number => {
    const quote = text[from];
    let j = from + 1;
    while (j < n && text[j] !== quote && text[j] !== "\n") j += text[j] === "\\" ? 2 : 1;
    return text[j] === quote ? j + 1 : j;
  };

  const skipRegex = (from: number): number => {
    let inClass = false;
    let j = from + 1;
    while (j < n) {
      const ch = text[j]!;
      if (ch === "\n") return j;
      if (ch === "\\") {
        j += 2;
        continue;
      }
      if (ch === "[") inClass = true;
      else if (ch === "]") inClass = false;
      else if (ch === "/" && !inClass) {
        j++;
        while (j < n && IDENT.test(text[j]!)) j++;
        return j;
      }
      j++;
    }
    return n;
  };

  // `${` で式の字句に戻り、対応する `}` でここへ戻る。
  const skipTemplate = (from: number): number => {
    let j = from;
    while (j < n) {
      const ch = text[j]!;
      if (ch === "\\") {
        j += 2;
        continue;
      }
      if (ch === "`") {
        prev = "`";
        return j + 1;
      }
      if (ch === "$" && text[j + 1] === "{") {
        stack.push("`");
        prev = "{";
        return j + 2;
      }
      j++;
    }
    return n;
  };

  while (i < n) {
    const c = text[i]!;
    const d = text[i + 1];
    if (c === "/" && d === "/") {
      const nl = text.indexOf("\n", i);
      const end = nl < 0 ? n : nl;
      out.push({ kind: "line", start: i, end });
      i = end;
    } else if (c === "/" && d === "*") {
      const close = text.indexOf("*/", i + 2);
      const end = close < 0 ? n : close + 2;
      out.push({ kind: "block", start: i, end });
      i = end;
    } else if (c === '"' || c === "'") {
      i = skipString(i);
      prev = '"';
    } else if (c === "`") {
      i = skipTemplate(i + 1);
    } else if (c === "{") {
      stack.push("{");
      prev = "{";
      i++;
    } else if (c === "}") {
      const top = stack.pop();
      if (top === "`") i = skipTemplate(i + 1);
      else {
        prev = "}";
        i++;
      }
    } else if (c === "/") {
      // 除算と正規表現は直前の字句で見分ける。厳密にはパーサが要るが、検査に要るのはコメントの位置だけ。
      const regexAllowed =
        (REGEX_AFTER_PUNCT.includes(prev) || (prev === "a" && REGEX_AFTER_WORD.has(word))) &&
        // JSX の閉じタグ </div> を正規表現の開始と取り違えない。
        text[i - 1] !== "<";
      if (regexAllowed) {
        i = skipRegex(i);
        prev = ")";
      } else {
        prev = "/";
        i++;
      }
      word = "";
    } else if (IDENT.test(c)) {
      let j = i;
      while (j < n && IDENT.test(text[j]!)) j++;
      word = text.slice(i, j);
      prev = "a";
      i = j;
    } else if (c === " " || c === "\t" || c === "\n" || c === "\r") {
      i++;
    } else {
      prev = c;
      word = "";
      i++;
    }
  }
  return out;
}

const DIRECTIVE = /^\/\/\s*(oxlint|oxfmt|eslint|prettier|biome|@ts-)/;

function lineBody(raw: string): string | null {
  if (raw.startsWith("///") || DIRECTIVE.test(raw)) return null;
  return raw.replace(/^\/\/+\s?/, "").trim();
}

function blockBodies(raw: string): string[] {
  return raw
    .replace(/^\/\*+/, "")
    .replace(/\*+\/$/, "")
    .split("\n")
    .map((line) => line.replace(/^\s*\*?\s?/, "").trim());
}

function measure(line: number, bodies: string[]): LongComment | null {
  const filled = bodies.filter((body) => body !== "");
  if (filled.length < MIN_BODY_LINES) return null;
  return { line, lines: filled.length, chars: filled.reduce((sum, body) => sum + body.length, 0) };
}

export function inspectComments(text: string): Inspection {
  const lineStarts = [0];
  for (let i = 0; i < text.length; i++) if (text[i] === "\n") lineStarts.push(i + 1);
  const lineOf = (offset: number): number => {
    let lo = 0;
    let hi = lineStarts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (lineStarts[mid]! <= offset) lo = mid;
      else hi = mid - 1;
    }
    return lo + 1;
  };

  const long: LongComment[] = [];
  const doc: number[] = [];
  let group: { line: number; last: number; bodies: string[] } | null = null;
  const flush = () => {
    const found = group && measure(group.line, group.bodies);
    if (found) long.push(found);
    group = null;
  };

  for (const { kind, start, end } of scan(text)) {
    const line = lineOf(start);
    const raw = text.slice(start, end);
    if (kind === "block") {
      flush();
      if (raw.startsWith("/**") && raw !== "/**/") doc.push(line);
      const found = measure(line, blockBodies(raw));
      if (found) long.push(found);
      continue;
    }
    // 行の途中から始まる // は、前の行のコードに付いた注記で、連なるコメントに含めない。
    const leading = text.slice(lineStarts[line - 1]!, start).trim() === "";
    if (!leading) {
      flush();
      continue;
    }
    const body = lineBody(raw.trimEnd());
    if (group && group.last + 1 === line) {
      group.last = line;
      if (body !== null) group.bodies.push(body);
    } else {
      flush();
      group = { line, last: line, bodies: body === null ? [] : [body] };
    }
  }
  flush();
  return { long, doc };
}

export async function checkRepo(): Promise<RepoReport> {
  const files: string[] = [];
  for await (const file of new Bun.Glob(`${ROOTS}/**/*.${EXTENSIONS}`).scan(".")) files.push(file);
  files.sort();

  const report: RepoReport = { long: [], doc: [] };
  for (const file of files) {
    const found = inspectComments(await Bun.file(file).text());
    for (const comment of found.long) report.long.push({ file, ...comment });
    for (const line of found.doc) report.doc.push({ file, line });
  }
  return report;
}

export function verdict(
  report: RepoReport,
  budget = LONG_COMMENT_BUDGET,
): { errors: string[]; hint: string | null } {
  const errors: string[] = [];
  if (report.long.length > budget) {
    errors.push(
      `本文 ${MIN_BODY_LINES} 行以上のコメントが ${report.long.length} 件あり、予算 ${budget} 件を超えています（--list で場所を確認）`,
    );
  }
  for (const { file, line } of report.doc) {
    errors.push(`${file}:${line} ドキュメントコメント（/**）は書かない。// にする`);
  }
  const hint =
    report.long.length < budget
      ? `予算を ${report.long.length} に下げられます（LONG_COMMENT_BUDGET）`
      : null;
  return { errors, hint };
}

if (import.meta.main) {
  const report = await checkRepo();
  if (process.argv.includes("--list")) {
    for (const { file, line, lines, chars } of report.long) {
      console.log(`${file}:${line}  ${lines} 行 ${chars} 字`);
    }
  }
  const { errors, hint } = verdict(report);
  for (const error of errors) console.error(error);
  if (hint) console.error(hint);
  if (errors.length > 0) process.exit(1);
  const total = report.long.reduce((sum, comment) => sum + comment.lines, 0);
  console.log(`ok (${report.long.length} 件 / ${total} 行、予算 ${LONG_COMMENT_BUDGET} 件)`);
}
