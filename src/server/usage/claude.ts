import { asRecord } from "../../shared/json";
import type { UsageWindow } from "../../shared/usage";
import {
  runUsageCommand,
  usageDeadline,
  withScratchDir,
  type UsageCommand,
  type UsageCommandResult,
} from "./process";
import type { UsageReader, UsageWindows } from "./service";

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;
// 窓の長さに足す余裕。これより先のリセットは、日時の読み違いとして捨てる。
const RANGE_MARGIN_MS = HOUR_MS;

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

// モデル別の窓（`Current week (Opus)` など）は読まない。
const FIVE_HOUR = { title: "Current session", lengthMs: 5 * HOUR_MS };
const WEEK = { title: "Current week (all models)", lengthMs: 7 * DAY_MS };

// 未接続と、サブスクリプションの枠を持たない認証（API キーなど）は、足元に出さない。
// 読めない出力と認証切れは失敗にして、前回の値を残す。
export function parseClaudeAuth(stdout: string, now: number): "subscription" | "none" {
  let body: unknown;
  try {
    body = JSON.parse(stdout);
  } catch {
    throw new Error("claude auth status is not JSON");
  }
  const record = asRecord(body);
  if (record === null || typeof record.loggedIn !== "boolean") {
    throw new Error("claude auth status is invalid");
  }
  if (!record.loggedIn) return "none";
  // authMethod を読めないときに API キーと決めると、枠のある利用者を黙って隠す。
  if (typeof record.authMethod !== "string") throw new Error("claude auth method is invalid");
  if (record.authMethod !== "claude.ai") return "none";
  // 期限を読めないときは期限切れと決めず、/usage の成否で判断する。
  const expiresAt = readInstant(record.loginExpiresAt);
  if (expiresAt !== null && expiresAt < now) throw new Error("claude login has expired");
  return "subscription";
}

// Date.parse は 2 月 30 日を 3 月 2 日へ繰り上げる。時・分・秒とオフセットの範囲外は NaN にするので、
// 日付だけを自分で確かめ、書かれたとおりに実在するときだけ採る。
function readInstant(value: unknown): number | null {
  if (typeof value !== "string") return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.exec(
    value,
  );
  if (match === null) return null;
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(Date.UTC(Number(match[1]), month - 1, day));
  if (date.getUTCMonth() + 1 !== month || date.getUTCDate() !== day) return null;
  const instant = Date.parse(value);
  return Number.isFinite(instant) ? instant : null;
}

type LimitedWindow = Extract<UsageWindow, { kind: "limited" }>;

// 本文の他の行（利用の傾向・スキル名など）は読まず、状態にも残さない。
export function parseClaudeUsage(result: string, now: number): UsageWindows {
  const lines = result.split("\n").map((line) => line.replace(/\s+/g, " ").trim());
  return {
    fiveHour: readWindow(lines, FIVE_HOUR, now),
    week: readWindow(lines, WEEK, now),
  };
}

function readWindow(
  lines: readonly string[],
  { title, lengthMs }: { title: string; lengthMs: number },
  now: number,
): LimitedWindow {
  const prefix = `${title.toLowerCase()}:`;
  const line = lines.find((candidate) => candidate.toLowerCase().startsWith(prefix));
  // 片方が無いのは、枠が無いのか文面が変わったのか区別できない。unlimited にせず失敗にする。
  if (line === undefined) throw new Error(`claude usage has no ${title} line`);
  // 行内のどこかではなく見出しの直後から読む。`1,5% used` の末尾の 5 を採ると、形式の変化に気づけない。
  const used = /^\s*(\d+(?:\.\d+)?)% used(?:\s|$)/i.exec(line.slice(prefix.length))?.[1];
  if (used === undefined) throw new Error(`claude usage has no percent for ${title}`);
  return {
    kind: "limited",
    percent: Math.min(100, Math.max(0, Number(used))),
    resetsAt: readResetsAt(line, now, lengthMs),
  };
}

function readResetsAt(line: string, now: number, lengthMs: number): number | null {
  const match = /\bresets\s+(.+?)\s*\(([^()]+)\)\s*$/i.exec(line);
  if (match === null) return null;
  const at = parseClaudeResetDate(match[1] ?? "", match[2] ?? "", now);
  return at !== null && at <= now + lengthMs + RANGE_MARGIN_MS ? at : null;
}

type WallClock = { month: number; day: number; hour: number; minute: number };

// `Nov 19, 12:50am` / `Nov 25, 6am` / `Jan 2, 2027, 3am` を、括弧内のタイムゾーンで解釈する。
// 年と時刻の区切りは `, ` と ` at ` のどちらも受ける。読めなければ null。
export function parseClaudeResetDate(text: string, timeZone: string, now: number): number | null {
  const match = text
    .trim()
    .replace(/\s+at\s+/i, ", ")
    .match(/^([A-Za-z]{3})\s+(\d{1,2})(?:,\s*(\d{4}))?,\s*(\d{1,2})(?::(\d{2}))?\s*(am|pm)$/i);
  if (match === null) return null;
  const month = MONTHS.indexOf((match[1] ?? "").toLowerCase());
  const hour12 = Number(match[4]);
  const minute = match[5] === undefined ? 0 : Number(match[5]);
  if (month < 0 || hour12 < 1 || hour12 > 12 || minute > 59) return null;
  const pm = (match[6] ?? "").toLowerCase() === "pm";
  const wall: WallClock = {
    month,
    day: Number(match[2]),
    hour: (hour12 % 12) + (pm ? 12 : 0),
    minute,
  };
  try {
    if (match[3] !== undefined) {
      const candidates = zonedCandidates(Number(match[3]), wall, timeZone);
      return candidates.find(isAhead) ?? candidates.at(-1) ?? null;
    }
    const year = zonedParts(now, timeZone).year;
    const thisYear = zonedCandidates(year, wall, timeZone).find(isAhead);
    if (thisYear !== undefined) return thisYear;
    return zonedCandidates(year + 1, wall, timeZone)[0] ?? null;
  } catch {
    // IANA の名前として読めないタイムゾーン。
    return null;
  }

  // 日時は分の精度なので、取得が表示と同じ分の中に当たると、読んだ日時は最大 1 分過去になる。
  // これを過ぎたと見て翌年へ送ると、直前に表示された時刻が 1 年先になる。
  function isAhead(candidate: number): boolean {
    return now - candidate <= MINUTE_MS;
  }
}

type ZonedParts = { year: number; month: number; day: number; hour: number; minute: number };

function zonedParts(instant: number, timeZone: string): ZonedParts & { second: number } {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "numeric",
    day: "numeric",
    hour: "numeric",
    minute: "numeric",
    second: "numeric",
  }).formatToParts(new Date(instant));
  const read = (type: Intl.DateTimeFormatPartTypes) =>
    Number(parts.find((part) => part.type === type)?.value);
  return {
    year: read("year"),
    month: read("month"),
    day: read("day"),
    hour: read("hour"),
    minute: read("minute"),
    second: read("second"),
  };
}

function offsetMs(instant: number, timeZone: string): number {
  const p = zonedParts(instant, timeZone);
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - instant;
}

// 壁時計の時刻をそのタイムゾーンの瞬間へ直す。夏時間の終わりでは同じ時刻が 2 回あるので、
// 前後 1 日のオフセットから候補を全部作り、戻して合うものだけを昇順で返す。2 月 30 日や
// 夏時間で飛ぶ時刻のように、戻して合うものが無ければ空。
function zonedCandidates(year: number, wall: WallClock, timeZone: string): number[] {
  const asUtc = Date.UTC(year, wall.month, wall.day, wall.hour, wall.minute);
  const offsets = new Set([offsetMs(asUtc - DAY_MS, timeZone), offsetMs(asUtc + DAY_MS, timeZone)]);
  return [...offsets]
    .map((offset) => asUtc - offset)
    .filter((epoch) => {
      const back = zonedParts(epoch, timeZone);
      return (
        back.year === year &&
        back.month === wall.month + 1 &&
        back.day === wall.day &&
        back.hour === wall.hour &&
        back.minute === wall.minute
      );
    })
    .toSorted((a, b) => a - b);
}

// 呼び出し元の ANTHROPIC_API_KEY などを渡すと、認証方式が変わり得る。
function claudeEnv(): Record<string, string | undefined> {
  const env: Record<string, string | undefined> = {
    PATH: process.env.PATH,
    HOME: process.env.HOME,
    TZ: "UTC",
  };
  if (process.env.CLAUDE_CONFIG_DIR !== undefined) {
    env.CLAUDE_CONFIG_DIR = process.env.CLAUDE_CONFIG_DIR;
  }
  return env;
}

function readUsageResult(stdout: string): string {
  let body: unknown;
  try {
    body = JSON.parse(stdout);
  } catch {
    throw new Error("claude usage output is not JSON");
  }
  const result = asRecord(body)?.result;
  if (typeof result !== "string") throw new Error("claude usage output has no result");
  return result;
}

export function createClaudeUsageReader(options: {
  stateRoot: string;
  command?: string;
  run?: (spec: UsageCommand) => Promise<UsageCommandResult>;
  now?: () => number;
}): UsageReader {
  const run = options.run ?? runUsageCommand;
  const now = options.now ?? Date.now;
  return () =>
    withScratchDir(options.stateRoot, async (cwd) => {
      const deadline = usageDeadline();
      const exec = (args: readonly string[]) =>
        run({ command: options.command ?? "claude", args, cwd, env: claudeEnv(), deadline });
      // 未ログインでも /usage はエラーにならず、セッションのコスト統計を返す。接続は auth status で決める。
      // 未接続のときは終了コードが非 0 でも JSON を返すので、終了コードは見ない。
      const auth = await exec(["auth", "status", "--json"]);
      if (parseClaudeAuth(auth.stdout, now()) === "none") return null;
      // --safe-mode は、ユーザーの hook やプラグインが読み取りのたびに動かないようにする。
      const usage = await exec([
        "--safe-mode",
        "-p",
        "/usage",
        "--output-format",
        "json",
        "--no-session-persistence",
      ]);
      if (usage.exitCode !== 0) throw new Error("claude usage failed");
      return parseClaudeUsage(readUsageResult(usage.stdout), now());
    });
}
