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
// 窓の長さに足す余裕。これより先のリセットは、日時の読み違いとして捨てる。
const RANGE_MARGIN_MS = HOUR_MS;

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

// モデル別の窓（`Current week (Opus)` など）は読まない。
const FIVE_HOUR = { title: "Current session", lengthMs: 5 * HOUR_MS };
const WEEK = { title: "Current week (all models)", lengthMs: 7 * 24 * HOUR_MS };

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
  const expiresAt =
    typeof record.loginExpiresAt === "string" ? Date.parse(record.loginExpiresAt) : Number.NaN;
  if (Number.isFinite(expiresAt) && expiresAt < now) throw new Error("claude login has expired");
  return "subscription";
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
  const used = /(\d+(?:\.\d+)?)% used/i.exec(line)?.[1];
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
    if (match[3] !== undefined) return zonedTimeToEpoch(Number(match[3]), wall, timeZone);
    const year = zonedParts(now, timeZone).year;
    const thisYear = zonedTimeToEpoch(year, wall, timeZone);
    // 日時は分の精度なので、取得が表示と同じ分の中に当たると、読んだ日時は最大 1 分過去になる。
    // これを過ぎたと見て翌年へ送ると、直前に表示された時刻が 1 年先になる。
    if (thisYear !== null && now - thisYear < MINUTE_MS) return thisYear;
    return zonedTimeToEpoch(year + 1, wall, timeZone);
  } catch {
    // IANA の名前として読めないタイムゾーン。
    return null;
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

// 壁時計の時刻をそのタイムゾーンの瞬間へ直す。オフセットを 2 回引くのは、1 回目の見積もりが
// 夏時間の切り替えを跨ぐと外れるため。2 月 30 日や夏時間で飛ぶ時刻のように、戻して合わないものは null。
function zonedTimeToEpoch(year: number, wall: WallClock, timeZone: string): number | null {
  const asUtc = Date.UTC(year, wall.month, wall.day, wall.hour, wall.minute);
  const epoch = asUtc - offsetMs(asUtc - offsetMs(asUtc, timeZone), timeZone);
  const back = zonedParts(epoch, timeZone);
  return back.year === year &&
    back.month === wall.month + 1 &&
    back.day === wall.day &&
    back.hour === wall.hour &&
    back.minute === wall.minute
    ? epoch
    : null;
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
