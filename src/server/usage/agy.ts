import { asRecord } from "../../shared/json";
import type { UsageWindow } from "../../shared/usage";
import { readInstant } from "./instant";
import {
  runUsageCommand,
  usageDeadline,
  withScratchDir,
  type UsageCommand,
  type UsageCommandResult,
} from "./process";
import type { UsageReader, UsageWindows } from "./service";

// 未ログインの `agy models` が stderr に出す既定の文言。判定にだけ使い、保存もログもしない。
const SIGN_IN_MESSAGE = "Please sign in to view available models.";
// `3p-*`（Antigravity 経由の Claude・GPT の枠）は reset_time が epoch で、枠の意味を持たない。
const GEMINI_PREFIX = "gemini-";
// window を読めなくても捨てない id。既知の枠のラベルが壊れているので、応答全体を失敗にする。
const KNOWN_IDS = ["gemini-5h", "gemini-weekly"];

// (1 - r) * 100 の誤差は 1e-14 程度。
const FLOAT_NOISE = 1e-12;

type LimitedWindow = Extract<UsageWindow, { kind: "limited" }>;

// 読めない bucket は null。同じ window の別の bucket が読めれば、そちらを採る。
type Candidate = LimitedWindow | null;

// `/usage` の JSON は公開された契約ではない。bucket の name と description（自由文）は読まず、
// 状態にも残さない。
export function parseAgyUsage(stdout: string): UsageWindows {
  let body: unknown;
  try {
    body = JSON.parse(stdout);
  } catch {
    throw new Error("agy usage output is not JSON");
  }
  const groups = asRecord(asRecord(asRecord(body)?.command)?.data)?.groups;
  if (!Array.isArray(groups)) throw new Error("agy usage output has no groups");
  const fiveHour: Candidate[] = [];
  const week: Candidate[] = [];
  for (const group of groups) {
    const buckets = asRecord(group)?.buckets;
    // 読めない group を飛ばすと、そこにあった枠が「枠なし」に見える。
    if (!Array.isArray(buckets)) throw new Error("agy usage group has no buckets");
    for (const bucket of buckets) {
      const record = asRecord(bucket);
      const id = record?.id;
      if (record === null || typeof id !== "string" || !id.startsWith(GEMINI_PREFIX)) continue;
      const target = record.window === "5h" ? fiveHour : record.window === "weekly" ? week : null;
      if (target !== null) target.push(readBucket(record));
      else if (KNOWN_IDS.includes(id)) throw new Error("agy usage bucket has an unknown window");
    }
  }
  // どちらの window も無いのは、枠が無いのか形が変わったのか区別できない。
  if (fiveHour.length === 0 && week.length === 0) throw new Error("agy usage has no Gemini window");
  return { fiveHour: pick(fiveHour), week: pick(week) };
}

function readBucket(bucket: Record<string, unknown>): Candidate {
  const remaining = bucket.remaining_fraction;
  if (typeof remaining !== "number" || !Number.isFinite(remaining)) return null;
  const resetsAt = readInstant(bucket.reset_time);
  return {
    kind: "limited",
    percent: usedPercent(remaining),
    // 1970-01-01 は、枠の意味を持たない bucket が入れる値。
    resetsAt: resetsAt !== null && resetsAt > 0 ? resetsAt : null,
  };
}

function usedPercent(remaining: number): number {
  const used = (1 - remaining) * 100;
  const whole = Math.round(used);
  // 1 - 0.9 は 0.0999… になり、client が切り捨てて表示すると 1 ずれる。桁数で丸めると、残りわずかな差まで
  // 100% や同率に潰れるので、整数に誤差の範囲で近い値だけを寄せる。
  const settled = Math.abs(used - whole) < FLOAT_NOISE ? whole : used;
  return Math.min(100, Math.max(0, settled));
}

function pick(candidates: readonly Candidate[]): UsageWindow {
  // bucket が無いのは、その枠が無いアカウント。
  if (candidates.length === 0) return { kind: "unlimited" };
  const readable = candidates.filter((candidate) => candidate !== null);
  // 枠はあるのに値を読めないときは、有無を言えないので unlimited にしない。
  if (readable.length === 0) throw new Error("agy usage bucket has no readable remaining fraction");
  return readable.reduce((highest, next) => (next.percent > highest.percent ? next : highest));
}

// 自動更新を止めるのは、読み取りのたびに agy が自分を書き換えないようにするため。
function agyEnv(): Record<string, string | undefined> {
  return {
    PATH: process.env.PATH,
    HOME: process.env.HOME,
    TZ: "UTC",
    AGY_CLI_DISABLE_AUTO_UPDATE: "1",
  };
}

export function createAgyUsageReader(options: {
  stateRoot: string;
  command?: string;
  run?: (spec: UsageCommand) => Promise<UsageCommandResult>;
}): UsageReader {
  const run = options.run ?? runUsageCommand;
  return () =>
    withScratchDir(options.stateRoot, async (cwd) => {
      const deadline = usageDeadline();
      const exec = (args: readonly string[]) =>
        run({ command: options.command ?? "agy", args, cwd, env: agyEnv(), deadline });
      // 未接続の `agy -p "/usage"` は OAuth のログイン待ちで固まり得る（実機では未確認）。
      // 接続は `agy models` で決め、接続済みのときだけ /usage を起動する。
      const models = await exec(["models"]);
      if (models.exitCode !== 0) {
        if (models.exitCode === 1 && models.stderr.includes(SIGN_IN_MESSAGE)) return null;
        throw new Error("agy models failed");
      }
      const usage = await exec(["-p", "/usage", "--output-format", "json"]);
      if (usage.exitCode !== 0) throw new Error("agy usage failed");
      return parseAgyUsage(usage.stdout);
    });
}
