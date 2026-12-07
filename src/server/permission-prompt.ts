import { randomUUID } from "node:crypto";
import { type PermissionAgent, supportsPermission } from "../shared/agents";
import type {
  PaneInteraction,
  PermissionDecision,
  PermissionInteraction,
} from "../shared/confirmation";
import { flatText } from "../shared/flat-text";
import { AGY_EFFORTS } from "./agy-model-id";
import { type DetectionScreen, detectionScreen } from "./detection-screen";
import type { PaneClient } from "./herdr/panes";
import type { PaneState } from "./herdr/state";

// agy の承認（permission prompt）の画面（docs/adr/antigravity-integration.md）。端末幅で
// 折り返されるので、固定の語だけを行頭で照合する。
const TITLE = "Run this command?";
const APPROVE = "> 1. Yes, run command";
const APPROVE_PLAIN = "1. Yes, run command";
const DENY = "4. No, cancel";
const REQUEST = "Requesting permission for:";
const FOOTER = "↑/↓ Navigate";
const CANCEL = "esc to cancel";
// フッターと status line の後に出る行の上限。これを超えて出力が続くなら、承諾済みの画面が
// 残っているだけか、別のプロンプトを読んでいる。
const MAX_LINES_BELOW_STATUS = 2;
// agy の status line 右側（`mode · model · effort` と任意の `· N task(s) · /tasks`）。
const AGY_EFFORT_PATTERN = AGY_EFFORTS.join("|");
const AGY_STATUS_COMPLETE = new RegExp(
  `^[^\\s·]+ · [^·]+ · (?:${AGY_EFFORT_PATTERN})(?: · \\d+ task\\(s\\) · /tasks)?$`,
);
const AGY_STATUS_WITH_TASKS = new RegExp(
  `^[^\\s·]+ · [^·]+ · (?:${AGY_EFFORT_PATTERN}) · \\d+ task\\(s\\) · /tasks$`,
);
const AGY_STATUS_TASK_PREFIX = new RegExp(
  `^[^\\s·]+ · [^·]+ · (?:${AGY_EFFORT_PATTERN}) ·(?: \\d+(?: task\\(s\\)(?: ·)?)?)?$`,
);
const AGY_STATUS_BASE_PREFIX = /^[^\s·]+(?: ·(?: [^·]+(?: ·)?)?)?$/;
const MAX_AGY_STATUS_WRAP_LINES = 6;

// Codex の承認（permission prompt）の画面（docs/adr/codex-integration.md）。1 番（承認）と
// 末尾（拒否）の間に入る選択肢は 0 個以上あり、プレフィックス許可は折り返されるので行頭と末尾を読む。
const CODEX_TITLE = "Would you like to run the following command?";
const CODEX_APPROVE = "› 1. Yes, proceed (y)";
const CODEX_APPROVE_PLAIN = "1. Yes, proceed (y)";
const CODEX_PREFIX_RULE_HEAD = "Yes, and don't ask again for commands that start with `";
const CODEX_PREFIX_RULE_END = "` (p)";
const CODEX_DENY_LABEL = "No, and tell Codex what to do differently (esc)";
const CODEX_OPTION_COUNTS = [2, 3, 4, 5] as const;
const CODEX_DENY_OPTIONS = CODEX_OPTION_COUNTS.map((count) => `${count}. ${CODEX_DENY_LABEL}`);
const CODEX_MIDDLE_LABELS = [
  "Yes, and don't ask again for this command in this session",
  "Yes, and allow these permissions for this session",
  "No, continue without running it",
] as const;
const CODEX_SHORTCUT_SUFFIX = /^ \([a-z]\)$/;
const CODEX_SHORTCUT_TOKEN = /^\([a-z]\)$/;
const CODEX_PARTIAL_SHORTCUT_TOKEN = /^\([a-z]?$/;
const CODEX_FOOTER = "Press enter to confirm or esc to cancel";
const CODEX_REASON = "Reason:";

// 承認を送ってから画面が変わるまでの読み間隔と、待つ上限。コマンドの実行が始まれば
// ダイアログは消えるが、描き直しの途中で読むことがあるので少しだけ待つ。
const POLL_INTERVAL_MS = 100;
const SETTLE_TIMEOUT_MS = 3_000;

export type PermissionAnswerResult = "done" | "changed" | "send_failed" | "unconfirmed";

export type PermissionPrompt = {
  // 承認対象のコマンド。表示用。
  command: string;
  // Codex の画面が出す理由。agy の画面からは読まない。表示用。
  reason: string | null;
  // ダイアログの同じ描画かを比べるための行。折り返しやカーソルを含む。表示用ではない。
  key: string;
};

type LineSpan = { start: number; end: number };
type NonEmptyLine = { line: string; index: number };

// 端末幅で折り返された固定文言を、行数に依存せず 1 行として比べる。
function oneLine(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

function nonEmptyLines(raw: readonly string[]): NonEmptyLine[] {
  return raw
    .map((line) => line.trim())
    .map((line, index) => ({ line, index }))
    .filter((entry) => entry.line !== "");
}

function isPartialSpan(lines: readonly string[], target: string): boolean {
  if (lines.length === 0) return false;
  const joined = oneLine(lines.join(" "));
  if (joined === "" || joined === target) return false;
  return target.startsWith(`${joined} `) || (joined.includes(" ") && target.startsWith(joined));
}

function agyStatusRest(entries: readonly NonEmptyLine[], status: LineSpan): string {
  return oneLine(
    entries
      .slice(status.start, status.end + 1)
      .map((entry) => entry.line)
      .join(" "),
  )
    .slice(CANCEL.length)
    .trim();
}

// `esc to cancel` に続く status line 右側の折り返し終端を探す。`mode · model · effort` と
// 任意の `· N task(s) · /tasks` だけを続きとして認め、箇条書きなどの後続出力は取り込まない。
function scanAgyStatus(
  entries: readonly NonEmptyLine[],
  status: LineSpan,
): { end: number; partial: boolean } {
  let joined = agyStatusRest(entries, status);
  let end = status.end;
  let partial = false;
  if (AGY_STATUS_WITH_TASKS.test(joined)) return { end, partial };
  const limit = Math.min(entries.length - 1, status.end + MAX_AGY_STATUS_WRAP_LINES);
  for (let index = status.end + 1; index <= limit; index += 1) {
    if (entries[index]!.index !== entries[index - 1]!.index + 1) break;
    const part = oneLine(entries[index]!.line);
    const next = joined === "" ? part : `${joined} ${part}`;
    if (AGY_STATUS_COMPLETE.test(next)) {
      joined = next;
      end = index;
      partial = false;
      if (AGY_STATUS_WITH_TASKS.test(next)) break;
      continue;
    }
    if (AGY_STATUS_TASK_PREFIX.test(next)) {
      joined = next;
      partial = index === entries.length - 1;
      continue;
    }
    if (AGY_STATUS_COMPLETE.test(joined)) break;
    if (!AGY_STATUS_BASE_PREFIX.test(next)) break;
    if (index - status.end >= 2 && !next.includes("·")) break;
    joined = next;
    partial = next.includes("·") && index === entries.length - 1;
  }
  return { end, partial: partial && entries.length - 1 <= limit };
}

function matchSpanAt(lines: readonly string[], start: number, target: string): LineSpan | null {
  let joined = "";
  for (let end = start; end < lines.length; end += 1) {
    const part = oneLine(lines[end]!);
    if (part === "") return null;
    joined = joined === "" ? part : `${joined} ${part}`;
    if (joined === target) return { start, end };
    if (!target.startsWith(`${joined} `)) return null;
  }
  return null;
}

function matchSpanEndingAt(lines: readonly string[], end: number, target: string): LineSpan | null {
  let joined = "";
  for (let start = end; start >= 0; start -= 1) {
    const part = oneLine(lines[start]!);
    if (part === "") return null;
    joined = joined === "" ? part : `${part} ${joined}`;
    if (joined === target) return { start, end };
    if (!target.endsWith(` ${joined}`)) return null;
  }
  return null;
}

function findFirstSpan(
  lines: readonly string[],
  target: string,
  minStart = 0,
  maxEnd = lines.length - 1,
): LineSpan | null {
  for (let start = minStart; start <= maxEnd; start += 1) {
    const span = matchSpanAt(lines, start, target);
    if (span !== null && span.end <= maxEnd) return span;
  }
  return null;
}

function findLastSpan(
  lines: readonly string[],
  target: string,
  maxEnd = lines.length - 1,
  minStart = 0,
): LineSpan | null {
  for (let start = maxEnd; start >= minStart; start -= 1) {
    const span = matchSpanAt(lines, start, target);
    if (span !== null && span.end <= maxEnd) return span;
  }
  return null;
}

// 後ろに続きが並ぶ固定語（フッター・status line）を、折り返しをまたいで単語境界まで照合する。
function matchPrefixSpanAt(
  lines: readonly string[],
  start: number,
  prefix: string,
): LineSpan | null {
  let joined = "";
  for (let end = start; end < lines.length; end += 1) {
    const part = oneLine(lines[end]!);
    if (part === "") return null;
    joined = joined === "" ? part : `${joined} ${part}`;
    if (
      joined === prefix ||
      (joined.startsWith(prefix) && /^\W/.test(joined.slice(prefix.length)))
    ) {
      return { start, end };
    }
    if (!prefix.startsWith(`${joined} `)) return null;
  }
  return null;
}

function findFirstPrefixSpan(
  lines: readonly string[],
  prefix: string,
  minStart = 0,
  maxEnd = lines.length - 1,
): LineSpan | null {
  for (let start = minStart; start <= maxEnd; start += 1) {
    const span = matchPrefixSpanAt(lines, start, prefix);
    if (span !== null && span.end <= maxEnd) return span;
  }
  return null;
}

function startsNumberedItem(line: string, num: number | "2" | "3"): boolean {
  return line === `${num}.` || line.startsWith(`${num}. `);
}

function matchCodexDeny(
  lines: readonly string[],
  end: number,
): { span: LineSpan; count: number } | null {
  for (const count of CODEX_OPTION_COUNTS) {
    const span = matchSpanEndingAt(lines, end, `${count}. ${CODEX_DENY_LABEL}`);
    if (span !== null) return { span, count };
  }
  return null;
}

function isCodexMiddleOption(body: string): boolean {
  if (
    body.startsWith(CODEX_PREFIX_RULE_HEAD) &&
    body.length > CODEX_PREFIX_RULE_HEAD.length + CODEX_PREFIX_RULE_END.length &&
    body.endsWith(CODEX_PREFIX_RULE_END)
  ) {
    return true;
  }
  return CODEX_MIDDLE_LABELS.some(
    (label) =>
      body === label ||
      (body.startsWith(label) && CODEX_SHORTCUT_SUFFIX.test(body.slice(label.length))),
  );
}

// 1 番と末尾の拒否の間にある中間選択肢を連番（2..N-1）で区切り、既知の文言だけを通す。
function hasValidCodexMiddleOptions(lines: readonly string[], count: number): boolean {
  if (count === 2) return lines.length === 0;
  if (lines.length === 0) return false;
  if (lines.some((line) => line.startsWith("›"))) return false;
  const last = count - 1;
  if (!startsNumberedItem(lines[0]!, 2)) return false;

  let current = 2;
  let itemLines: string[] = [lines[0]!];
  const checkItem = (num: number, parts: readonly string[]): boolean => {
    const prefix = `${num}. `;
    const joined = oneLine(parts.join(" "));
    if (!joined.startsWith(prefix)) return false;
    return isCodexMiddleOption(joined.slice(prefix.length));
  };

  for (let index = 1; index < lines.length; index += 1) {
    const line = lines[index]!;
    if (current < last && startsNumberedItem(line, current + 1)) {
      if (!checkItem(current, itemLines)) return false;
      current += 1;
      itemLines = [line];
    } else {
      itemLines.push(line);
    }
  }
  return current === last && checkItem(current, itemLines);
}

// 端末に出ている承認のダイアログを読む。`> 1. Yes, run command` にカーソルがあるときだけ
// 承認として読む（Enter が選ぶのはカーソルのある項目で、2 番以降では別の意味になる）。
export function parseAgyPermissionPrompt(text: string): PermissionPrompt | null {
  const raw = text.split(/\r?\n/);
  const entries = nonEmptyLines(raw);
  const lines = entries.map((entry) => entry.line);
  const title = findLastSpan(lines, TITLE);
  if (title === null) return null;
  const approve = matchSpanAt(lines, title.end + 1, APPROVE);
  if (approve === null) return null;

  const deny = findFirstSpan(lines, DENY, approve.end + 1);
  if (deny === null) return null;
  // 2 番（この会話では常に許可）と 3 番（settings へ保存）は、コマンドのパスが入って
  // 折り返される。行頭だけを確かめ、位置は固定しない。
  const middle = lines.slice(approve.end + 1, deny.start);
  if (!middle.some((line) => startsNumberedItem(line, "2"))) return null;
  if (!middle.some((line) => startsNumberedItem(line, "3"))) return null;

  const footer = findFirstPrefixSpan(lines, FOOTER, deny.end + 1);
  if (footer === null) return null;
  const status = findFirstPrefixSpan(lines, CANCEL, footer.end + 1);
  if (status === null) return null;
  const statusTail = scanAgyStatus(entries, status);
  if (lines.length - statusTail.end - 1 > MAX_LINES_BELOW_STATUS) return null;

  const request = findLastSpan(lines, REQUEST, title.start - 1);
  if (request === null) return null;
  const command = flatText(lines.slice(request.end + 1, title.start).join(" "));
  if (command === "") return null;
  // 同じ描画かは、trim する前の行で比べる。status line の折り返し続きも含めて照合し、
  // 行頭の空白や空行・折り返し位置の変化を同じ key にしない。
  const key = raw
    .slice(entries[request.start]!.index, entries[lines.length - 1]!.index + 1)
    .join("\n");
  return { command, reason: null, key };
}

// Codex の承認のダイアログを読む。フッターから末尾へ遡って選択肢とコマンドを読み、
// コマンド本文に同じ文言が入っていても選択肢とみなさない。1 番以外の位置では読まない。
export function parseCodexPermissionPrompt(text: string): PermissionPrompt | null {
  const raw = text.split(/\r?\n/);
  const entries = nonEmptyLines(raw);
  const lines = entries.map((entry) => entry.line);

  // フッターの下に出力が続くなら、回答済みのダイアログが会話に残っているだけ。
  const footer = matchSpanEndingAt(lines, lines.length - 1, CODEX_FOOTER);
  if (footer === null) return null;
  const deny = matchCodexDeny(lines, footer.start - 1);
  if (deny === null) return null;

  // 実メニューの 1 番は末尾の拒否より手前にある。コマンド本文に同じ行があっても、
  // 後ろから探した最後の候補だけを読む。カーソルが 2 番以降ならここで弾かれる。
  const approve = findLastSpan(lines, CODEX_APPROVE, deny.span.start - 1);
  const approvePlain = findLastSpan(lines, CODEX_APPROVE_PLAIN, deny.span.start - 1);
  if (approve === null) return null;
  if (approvePlain !== null && approvePlain.start > approve.start) return null;

  if (!hasValidCodexMiddleOptions(lines.slice(approve.end + 1, deny.span.start), deny.count)) {
    return null;
  }

  const title = findLastSpan(lines, CODEX_TITLE, approve.start - 1);
  if (title === null) return null;
  const dollarWithSpace: number[] = [];
  const standaloneDollar: number[] = [];
  for (let index = title.end + 1; index < approve.start; index += 1) {
    const line = lines[index]!;
    if (line.startsWith("$ ")) dollarWithSpace.push(index);
    else if (line === "$") standaloneDollar.push(index);
  }
  let dollar = -1;
  if (dollarWithSpace.length > 0) {
    const candidate = dollarWithSpace.at(-1)!;
    // 先行する単独 `$` が折り返し開始マーカーの可能性があるなら、本文と誤認せず端末へ倒す。
    if (standaloneDollar.some((index) => index < candidate)) return null;
    dollar = candidate;
  } else if (standaloneDollar.length === 1) {
    const candidate = standaloneDollar[0]!;
    // 折り返された `$` は直後の生行にコマンド本体が続く。
    const next = entries[candidate + 1];
    if (next !== undefined && next.index === entries[candidate]!.index + 1) {
      dollar = candidate;
    }
  }
  if (dollar <= title.end) return null;
  const command = flatText(
    [lines[dollar]!.slice(1).trim(), ...lines.slice(dollar + 1, approve.start)].join(" "),
  );
  if (command === "") return null;

  const reasonLine = lines.findIndex(
    (line, index) =>
      index > title.end &&
      index < dollar &&
      (line === CODEX_REASON || line.startsWith(`${CODEX_REASON} `)),
  );
  const reason =
    reasonLine === -1
      ? null
      : flatText(
          [
            lines[reasonLine]!.slice(CODEX_REASON.length).trim(),
            ...lines.slice(reasonLine + 1, dollar),
          ].join(" "),
        ) || null;
  const key = raw.slice(entries[title.start]!.index, entries[footer.end]!.index + 1).join("\n");
  return { command, reason, key };
}

// 端末幅で折り返すと、コマンドの途中に空白が入る。空白を全部落とすと、折り返し位置が
// 変わっても同じコマンドとして比べられる（ダイアログが閉じたかの待ちにだけ使う）。
function withoutBreaks(text: string): string {
  return text.replace(/\s+/g, "");
}

type Observation = {
  id: string;
  agent: PermissionAgent;
  command: string;
  reason: string | null;
  key: string;
  submitted: boolean;
};

// カーソル記号は選択中の印。選択肢の存在と末尾の判定では、位置に関係なく同じ選択肢として
// 読む。回答してよいのが選択中の 1 番だけかは parse が決める。
function optionText(line: string): string {
  return line.replace(/^(?:›|>)\s*/, "");
}

// 折り返された既知の中間選択肢（任意のショートカット付き）の完全一致スパンを読む。
function matchCodexMiddleLabelAt(
  lines: readonly string[],
  start: number,
  target: string,
): LineSpan | null {
  let joined = "";
  for (let end = start; end < lines.length; end += 1) {
    const part = oneLine(lines[end]!);
    if (part === "") return null;
    joined = joined === "" ? part : `${joined} ${part}`;
    if (joined === target) {
      if (end + 1 < lines.length) {
        const next = oneLine(lines[end + 1]!);
        if (
          CODEX_SHORTCUT_TOKEN.test(next) ||
          (end + 1 === lines.length - 1 && CODEX_PARTIAL_SHORTCUT_TOKEN.test(next))
        ) {
          return { start, end: end + 1 };
        }
      }
      return { start, end };
    }
    if (joined.startsWith(target) && CODEX_SHORTCUT_SUFFIX.test(joined.slice(target.length))) {
      return { start, end };
    }
    if (!target.startsWith(`${joined} `)) return null;
  }
  return null;
}

function findLastCodexMiddleLabel(
  lines: readonly string[],
  target: string,
  maxEnd: number,
  minStart: number,
): LineSpan | null {
  for (let start = maxEnd; start >= minStart; start -= 1) {
    const span = matchCodexMiddleLabelAt(lines, start, target);
    if (span !== null && span.end <= maxEnd) return span;
  }
  return null;
}

function isPartialCodexMiddle(lines: readonly string[]): boolean {
  if (lines.length === 0) return false;
  const joined = oneLine(lines.join(" "));
  const maxMiddle = CODEX_OPTION_COUNTS.at(-1)! - 1;
  for (let num = 2; num <= maxMiddle; num += 1) {
    const prefixHead = `${num}. ${CODEX_PREFIX_RULE_HEAD}`;
    if (
      isPartialSpan(lines, prefixHead) ||
      (joined.startsWith(prefixHead) && !joined.includes(CODEX_PREFIX_RULE_END))
    ) {
      return true;
    }
    for (const label of CODEX_MIDDLE_LABELS) {
      const full = `${num}. ${label}`;
      if (isPartialSpan(lines, full)) return true;
      if (joined.startsWith(full) && /^ \([a-z]?$/.test(joined.slice(full.length))) return true;
    }
  }
  return false;
}

// 承認のダイアログが出ているのに答えられない画面と、ダイアログが消えた画面を区別する。
// 画面の下端にメニューが残っているものだけを対象にし、回答済みの古いメニューは含めない。
// メニューの末尾は、選択肢の行のうち最後のもの。コマンド本文に同じ行があっても、実メニュー
// の選択肢の方が後ろにあるので、本文の行は使わない。
function looksLikePermission(agent: PermissionAgent, text: string): boolean {
  const entries = nonEmptyLines(text.split(/\r?\n/));
  const lines = entries.map((entry) => entry.line);
  const options = lines.map(optionText);
  if (agent === "agy") {
    const title = findLastSpan(lines, TITLE);
    if (title === null) return false;
    const min = title.end + 1;
    const numbered = options.findLastIndex(
      (line, index) =>
        index >= min && (startsNumberedItem(line, "2") || startsNumberedItem(line, "3")),
    );
    const tail = Math.max(
      findLastSpan(options, APPROVE_PLAIN, options.length - 1, min)?.end ?? -1,
      findLastSpan(options, DENY, options.length - 1, min)?.end ?? -1,
      numbered,
    );
    if (tail === -1) return false;
    const status = findFirstPrefixSpan(lines, CANCEL, tail + 1);
    if (status !== null) {
      const statusTail = scanAgyStatus(entries, status);
      return lines.length - statusTail.end - 1 <= MAX_LINES_BELOW_STATUS || statusTail.partial;
    }
    // status line が欠けた部分描画。選択肢・フッター・未完の status line が画面の末尾にある。
    if (tail === lines.length - 1) return true;
    if (isPartialSpan(options.slice(tail + 1), DENY)) return true;
    const footer = findFirstPrefixSpan(lines, FOOTER, tail + 1);
    if (footer !== null) {
      return (
        lines.length - footer.end - 1 <= MAX_LINES_BELOW_STATUS ||
        isPartialSpan(lines.slice(footer.end + 1), CANCEL)
      );
    }
    return (
      isPartialSpan(lines.slice(tail + 1), FOOTER) || isPartialSpan(lines.slice(tail + 1), CANCEL)
    );
  }
  const title = findLastSpan(lines, CODEX_TITLE);
  if (title === null) return false;
  const min = title.end + 1;
  const alwaysEnd = options.findLastIndex(
    (line, index) =>
      index >= min &&
      (line.endsWith(CODEX_PREFIX_RULE_END) ||
        (index > min && oneLine(`${options[index - 1]!} ${line}`).endsWith(CODEX_PREFIX_RULE_END))),
  );
  let tail = Math.max(
    findLastSpan(options, CODEX_APPROVE_PLAIN, options.length - 1, min)?.end ?? -1,
    alwaysEnd,
  );
  for (const denyOption of CODEX_DENY_OPTIONS) {
    tail = Math.max(tail, findLastSpan(options, denyOption, options.length - 1, min)?.end ?? -1);
  }
  const maxMiddle = CODEX_OPTION_COUNTS.at(-1)! - 1;
  for (let num = 2; num <= maxMiddle; num += 1) {
    for (const label of CODEX_MIDDLE_LABELS) {
      tail = Math.max(
        tail,
        findLastCodexMiddleLabel(options, `${num}. ${label}`, options.length - 1, min)?.end ?? -1,
      );
    }
  }
  if (tail === -1) return false;
  // コマンド本文にあるフッターを、実メニューのフッターと誤認しない。実メニューの選択肢より
  // 後ろのフッターだけを見る。
  const footer = findFirstSpan(lines, CODEX_FOOTER, tail + 1);
  if (footer !== null) return footer.end === lines.length - 1;
  // フッターや末尾・中間選択肢が途中で切れた部分描画は消失とみなさない。
  const rest = options.slice(tail + 1);
  return (
    tail === lines.length - 1 ||
    isPartialSpan(lines.slice(tail + 1), CODEX_FOOTER) ||
    CODEX_DENY_OPTIONS.some((denyOption) => isPartialSpan(rest, denyOption)) ||
    isPartialCodexMiddle(rest)
  );
}

function parsePermission(agent: PermissionAgent, text: string): PermissionPrompt | null {
  return agent === "agy" ? parseAgyPermissionPrompt(text) : parseCodexPermissionPrompt(text);
}

export function createPermissionPrompts(
  panes: Pick<PaneClient, "read" | "sendKeys">,
  options: {
    now?: () => number;
    sleep?: (ms: number) => Promise<void>;
    pollIntervalMs?: number;
    settleTimeoutMs?: number;
  } = {},
) {
  const now = options.now ?? Date.now;
  const sleep =
    options.sleep ?? ((ms: number) => new Promise<void>((done) => setTimeout(done, ms)));
  const pollIntervalMs = options.pollIntervalMs ?? POLL_INTERVAL_MS;
  const settleTimeoutMs = options.settleTimeoutMs ?? SETTLE_TIMEOUT_MS;

  const observations = new Map<string, Observation>();
  const pending = new Map<string, Promise<void>>();

  const serialize = <T>(paneId: string, action: () => Promise<T>): Promise<T> => {
    const result = (pending.get(paneId) ?? Promise.resolve()).then(action);
    const settled = result.then(
      () => {},
      () => {},
    );
    pending.set(paneId, settled);
    void settled.then(() => {
      if (pending.get(paneId) === settled) pending.delete(paneId);
    });
    return result;
  };

  // 画面に承認のダイアログが出ているときだけ、承認待ちとして返す。読めない・読め切れない
  // ときは返さない。入力欄は Herdr の `blocked` が閉じるので、ここで端末へ倒す必要はない。
  const inspect = async (
    pane: PaneState,
    screen: DetectionScreen,
  ): Promise<PermissionInteraction | PaneInteraction | null> => {
    if (!supportsPermission(pane.agent)) {
      observations.delete(pane.id);
      return null;
    }
    const read = await screen();
    // 読み切れない画面は、ダイアログが無いとは言えない。信頼確認と同じく端末へ倒し、
    // 送信も止める（記録は残す。消すと次の読み取りで新しい id と submitted: false が振られる）。
    if (read.truncated) return { kind: "terminal" };
    const parsed = parsePermission(pane.agent, read.text);
    if (parsed === null) {
      // ダイアログらしい画面が読めないときは、消えたとみなさない。記録を残して端末へ倒し、
      // 同じ id で答え直せないようにする（カーソル移動や部分描画で起きる）。
      if (read.text.trim() !== "") {
        if (looksLikePermission(pane.agent, read.text)) return { kind: "terminal" };
        observations.delete(pane.id);
      }
      return null;
    }
    let observation = observations.get(pane.id);
    if (observation === undefined || observation.agent !== pane.agent) {
      observation = {
        id: randomUUID(),
        agent: pane.agent,
        command: parsed.command,
        reason: parsed.reason,
        key: parsed.key,
        submitted: false,
      };
      observations.set(pane.id, observation);
    } else if (observation.key === parsed.key) {
      // 同じ描画が続いている限り id と submitted は保つ。表示に使う値だけを更新する。
      observation.command = parsed.command;
      observation.reason = parsed.reason;
    } else if (withoutBreaks(observation.command) === withoutBreaks(parsed.command)) {
      // 折り返しか、空白だけが違う別のコマンドかを区別できない。古い id では答えさせず、
      // 端末で確かめてもらう。記録は残し、元の描画に戻れば同じ id と submitted を使う。
      return { kind: "terminal" };
    } else {
      // 別のコマンドの承認に変わった。古い id では答えさせない。
      observation = {
        id: randomUUID(),
        agent: pane.agent,
        command: parsed.command,
        reason: parsed.reason,
        key: parsed.key,
        submitted: false,
      };
      observations.set(pane.id, observation);
    }
    return {
      kind: "permission",
      id: observation!.id,
      agent: observation!.agent,
      command: observation!.command,
      reason: observation!.reason,
      submitted: observation!.submitted,
    };
  };

  // ダイアログが画面から消えるまで待つ。消えなければ、キーが届いたか確かめられない。
  // 読み切れない画面は「閉じた」とみなさない（確かめられないままなら unconfirmed）。
  const waitUntilClosed = async (
    paneId: string,
    agent: PermissionAgent,
    command: string,
  ): Promise<boolean> => {
    const answered = withoutBreaks(command);
    const deadline = now() + settleTimeoutMs;
    for (;;) {
      try {
        const read = await panes.read({ paneId, source: "detection" });
        // 空の画面は再描画の途中で、ダイアログが消えたとは限らない。inspect と同じ扱いにする。
        if (!read.truncated && read.text.trim() !== "") {
          const parsed = parsePermission(agent, read.text);
          // ダイアログが消えたか、別の承認に変わった（答えた方のダイアログは閉じている）。
          if (parsed === null || withoutBreaks(parsed.command) !== answered) return true;
        }
      } catch {
        // 読めないままなら、確かめられなかったことにする。
      }
      if (now() >= deadline) return false;
      await sleep(pollIntervalMs);
    }
  };

  return {
    retain(paneIds: readonly string[]) {
      const live = new Set(paneIds);
      for (const id of observations.keys()) {
        if (!live.has(id)) observations.delete(id);
      }
    },
    inspect: (pane: PaneState, screen = detectionScreen(panes, pane.id)) => {
      // 先行する回答の後ろで待つなら、渡された画面は回答より前に読んだもの。その画面で
      // 記録を消すと、まだ出ている承認に新しい id が付き、もう一度答えられてしまう。
      const behind = pending.has(pane.id);
      return serialize(pane.id, () =>
        inspect(pane, behind ? detectionScreen(panes, pane.id) : screen),
      );
    },
    // どちらの画面もカーソルは 1 番（1 回だけの承認）にあるので、Enter が承認、Esc が
    // 取り消しになる。「常に許可」「今後は確認しない」と settings への保存は送らない。
    // 押したあとが分からなくなったら再送しない。
    answer: (pane: PaneState, id: string, decision: PermissionDecision) =>
      serialize(pane.id, async (): Promise<PermissionAnswerResult> => {
        // 回答は自分で画面を読む。別の時点の画面を使うと、閉じたダイアログへキーを送る。
        const interaction = await inspect(pane, detectionScreen(panes, pane.id));
        if (interaction?.kind !== "permission" || interaction.id !== id || interaction.submitted) {
          return "changed";
        }
        observations.get(pane.id)!.submitted = true;
        try {
          await panes.sendKeys({
            paneId: pane.id,
            keys: [decision === "approve" ? "enter" : "esc"],
          });
        } catch {
          return "send_failed";
        }
        return (await waitUntilClosed(pane.id, interaction.agent, interaction.command))
          ? "done"
          : "unconfirmed";
      }),
  };
}

export type PermissionPrompts = ReturnType<typeof createPermissionPrompts>;
