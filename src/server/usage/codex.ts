import { asRecord } from "../../shared/json";
import type { UsageWindow } from "../../shared/usage";
import { withCodex, type CodexReader } from "../codex";
import { USAGE_DEADLINE_MS, USAGE_OUTPUT_LIMIT, withScratchDir } from "./process";
import type { UsageReader, UsageWindows } from "./service";

const FIVE_HOUR_MAX_MINUTES = 6 * 60;
const WEEK_MAX_MINUTES = 8 * 24 * 60;
// サブスクリプションの枠を持たない認証。未認証と同じく足元に出さない。
const NO_QUOTA_ACCOUNTS = new Set(["apiKey", "amazonBedrock", "gcp"]);

type Slot = "fiveHour" | "week";
type LimitedWindow = Extract<UsageWindow, { kind: "limited" }>;

// 外枠が壊れた応答は、未認証とは区別して失敗にする（前回の値を残す）。
export function parseCodexAccount(result: unknown): "subscription" | "none" {
  const response = asRecord(result);
  if (response === null || typeof response.requiresOpenaiAuth !== "boolean") {
    throw new Error("codex account response is invalid");
  }
  const account = response.account;
  if (account === undefined || account === null) return "none";
  const type = asRecord(account)?.type;
  if (typeof type !== "string") throw new Error("codex account type is invalid");
  if (type === "chatgpt") return "subscription";
  if (NO_QUOTA_ACCOUNTS.has(type)) return "none";
  throw new Error("codex account type is unknown");
}

// primary が 5 時間とは限らない（実機では週次）。窓の種類は期間で決める。
function classify(minutes: number): Slot | null {
  if (minutes <= FIVE_HOUR_MAX_MINUTES) return "fiveHour";
  if (minutes <= WEEK_MAX_MINUTES) return "week";
  return null;
}

function readWindow(value: unknown): { slot: Slot | null; window: LimitedWindow } | null {
  if (value === undefined || value === null) return null;
  const record = asRecord(value);
  const used = record?.usedPercent;
  const minutes = record?.windowDurationMins;
  // 窓があるのに読めないと、枠の有無を言えない。無い扱いにせず、応答全体を失敗にする。
  if (typeof used !== "number" || !Number.isFinite(used))
    throw new Error("codex window is invalid");
  if (typeof minutes !== "number" || !Number.isFinite(minutes) || minutes <= 0) {
    throw new Error("codex window duration is invalid");
  }
  const resetsAt = record?.resetsAt;
  return {
    slot: classify(minutes),
    window: {
      kind: "limited",
      percent: Math.min(100, Math.max(0, used)),
      // Codex は Unix 秒で返す。
      resetsAt: typeof resetsAt === "number" && Number.isFinite(resetsAt) ? resetsAt * 1000 : null,
    },
  };
}

export function parseCodexRateLimits(result: unknown): UsageWindows {
  const snapshot = asRecord(asRecord(result)?.rateLimits);
  if (snapshot === null) throw new Error("codex rate limits response is invalid");
  const found: Partial<Record<Slot, LimitedWindow>> = {};
  for (const key of ["primary", "secondary"]) {
    const read = readWindow(snapshot[key]);
    // 期間が読めて、どちらにも当たらない窓（月など）は対象外として捨てる。
    if (read === null || read.slot === null) continue;
    if (found[read.slot] !== undefined) throw new Error("codex windows are ambiguous");
    found[read.slot] = read.window;
  }
  if (found.fiveHour === undefined && found.week === undefined) {
    throw new Error("codex returned no usable window");
  }
  return {
    fiveHour: found.fiveHour ?? { kind: "unlimited" },
    week: found.week ?? { kind: "unlimited" },
  };
}

export function createCodexUsageReader(options: {
  stateRoot: string;
  read?: CodexReader;
}): UsageReader {
  const read: CodexReader =
    options.read ??
    ((directory, run) =>
      withCodex(directory, run, {
        timeoutMs: USAGE_DEADLINE_MS,
        maxOutputBytes: USAGE_OUTPUT_LIMIT,
        maxStderrBytes: USAGE_OUTPUT_LIMIT,
      }));
  return () =>
    withScratchDir(options.stateRoot, (directory) =>
      read(directory, async (request) => {
        if (parseCodexAccount(await request("account/read", { refreshToken: false })) === "none") {
          return null;
        }
        // rateLimitsByLimitId の追加の limit は読まない。足元は既定の 2 枠だけ。
        return parseCodexRateLimits(
          await request("account/rateLimits/read", { excludeResetCreditDetails: true }),
        );
      }),
    );
}
