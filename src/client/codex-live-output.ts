import { parseAnsi } from "./ansi";

const COMPOSER = /^›(?: |$)/u;
const ENTRY = /^• /u;
const HEADER = /^ {2}>_ OpenAI Codex\b/u;
// 見出しは推論の要約に差し替わり、折り返すことがある。割り込みの案内は出ない版もある。
const PROGRESS = /^• .+ \(\d+[hms](?: \d+[hms])*(?: • esc to interrupt)?\)(?: · .*)?$/u;
const COMPLETED = /^ {2}Worked for \d+[hms]/u;
const PENDING = /^• (?:Messages to be submitted\b|Queued follow-up inputs\b)/u;
const HINTS = "for shortcuts";

function visible(line: string): string {
  return parseAnsi(line)
    .map((part) => part.text)
    .join("")
    .trimEnd();
}

// 入力欄は画面の最下部にあり、下にヒント行と折り返したステータス行を従える。発言の
// `›` 行は下に本文が続くので当たらない。
function composerStart(lines: readonly string[]): number {
  for (let index = lines.length - 1; index >= 0; index -= 1) {
    if (!COMPOSER.test(lines[index]!)) continue;
    let hints = false;
    let chrome = true;
    for (let below = index + 1; below < lines.length; below += 1) {
      const line = lines[below]!;
      if (line.includes(HINTS)) hints = true;
      if (line !== "" && !line.startsWith("  ")) {
        chrome = false;
        break;
      }
    }
    if (chrome && hints) return index;
  }
  return -1;
}

// 発言の `›` 行と、Markdown で描画された残り（2 字下げ）。応答は列 0 の `•` で始まる。
function entryStart(lines: readonly string[], from: number, end: number): number {
  let index = from;
  while (index < end && (lines[index] === "" || lines[index]!.startsWith("  "))) index += 1;
  return index < end && ENTRY.test(lines[index]!) ? index : -1;
}

// 発言は Markdown で描画され、箇条書きの記号・見出し・インラインコードの囲みが消える。
// 文字と数字だけを残して比べる。長い発言は画面で切り詰められることがある。
function normalized(text: string): string {
  return text.replace(/[^\p{L}\p{N}]+/gu, "");
}

// 最初の段落だけを比べる。コードブロックが続くと囲みが消えて一致しなくなる。
function samePrompt(echo: readonly string[], prompt: string): boolean {
  const first = echo.findIndex((line) => line === "");
  const paragraph = (first < 0 ? echo : echo.slice(0, first)).map((line, index) =>
    index === 0 ? line.replace(/^› ?/u, "") : line,
  );
  const shown = normalized(paragraph.join("\n"));
  return shown !== "" && normalized(prompt).startsWith(shown);
}

// 進捗行と、その下に描かれる保留メッセージの節。どちらも 2 字下げの続きを伴う。
function trimIndented(
  lines: readonly string[],
  end: number,
  header: RegExp,
  blanks: boolean,
): number {
  if (end > 0 && header.test(lines[end - 1]!)) return end - 1;
  let top = end;
  while (top > 0 && (lines[top - 1] === "" ? blanks : /^ {2}\S/u.test(lines[top - 1]!))) top -= 1;
  return top < end && top > 0 && header.test(lines[top - 1]!) ? top - 1 : end;
}

// 出力が画面を埋めると進捗行は消えるので、あるときだけ末尾から外す。完了行・進捗行・
// 保留メッセージはこの順で積み重なる。
function chromeEnd(lines: readonly string[], composer: number): number {
  let end = composer;
  for (;;) {
    while (end > 0 && lines[end - 1] === "") end -= 1;
    const before = end;
    if (end > 0 && COMPLETED.test(lines[end - 1]!)) end -= 1;
    else end = trimIndented(lines, end, PENDING, true);
    if (end === before) end = trimIndented(lines, end, PROGRESS, false);
    if (end === before) return end;
  }
}

export function codexLiveOutput(screen: string, prompt: string): string | null {
  const rows = screen.split("\n");
  const lines = rows.map(visible);
  const composer = composerStart(lines);
  if (composer < 0) return null;

  let end = chromeEnd(lines, composer);

  const anchor = lines.findLastIndex((line, index) => index < end && COMPOSER.test(line));
  let start = 0;
  if (anchor >= 0) {
    const entry = entryStart(lines, anchor + 1, end);
    if (entry < 0 || !samePrompt(lines.slice(anchor, entry), prompt)) return null;
    start = entry;
  } else if (lines.some((line, index) => index < end && HEADER.test(line))) {
    // 起動直後の画面だけがあり、まだ応答が無い。
    return null;
  }
  // 応答が長いと発言の `›` 行は画面の外へ流れる。流れた後は、見えている行が今のターン。

  while (start < end && lines[start] === "") start += 1;
  while (end > start && lines[end - 1] === "") end -= 1;
  return start < end ? rows.slice(start, end).join("\n") : null;
}
