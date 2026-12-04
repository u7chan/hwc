import { Database } from "bun:sqlite";
import { stat } from "node:fs/promises";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";
import { asRecord, nonEmptyText } from "../../shared/json";
import type { UsageWindow } from "../../shared/usage";
import { isLoopback } from "../chat/opencode";
import { readInstant } from "./instant";
import type { UsageReader, UsageWindows } from "./service";

const USAGE_URL = "https://opencode.ai/inference/go/v1/usage";
const REQUEST_TIMEOUT_MS = 8_000;
// 版・ホスト名・ユーザー名を含めない固定の文字列。
const USER_AGENT = "hwc-usage";

type LimitedWindow = Extract<UsageWindow, { kind: "limited" }>;

// 取得先とキーの置き場（OpenCode の opencode.db）。差し替えは E2E 専用で、2 つがそろって loopback の
// http のときだけ有効。片方だけ・空文字・loopback でない・読めない fixture のときに本物へ戻ると、
// 本物のキーを E2E が送り得るので、設定の不備として失敗にする。未設定は undefined だけで、空文字は
// 設定とみなす。
type Target = { url: string; dbPath: string; overridden: boolean };

function resolveTarget(env: Record<string, string | undefined>, home: string): Target {
  if (env.HWC_OPENCODE_USAGE_URL === undefined && env.HWC_OPENCODE_DB === undefined) {
    const dataHome = env.XDG_DATA_HOME;
    const root =
      dataHome !== undefined && isAbsolute(dataHome) ? dataHome : join(home, ".local", "share");
    return { url: USAGE_URL, dbPath: join(root, "opencode", "opencode.db"), overridden: false };
  }
  const urlText = nonEmptyText(env.HWC_OPENCODE_USAGE_URL);
  const dbPath = nonEmptyText(env.HWC_OPENCODE_DB);
  if (urlText === null || dbPath === null) {
    throw new Error("opencode go usage override is incomplete");
  }
  let url: URL;
  try {
    url = new URL(urlText);
  } catch {
    throw new Error("opencode go usage override url is invalid");
  }
  if (url.protocol !== "http:" || !isLoopback(url.hostname)) {
    throw new Error("opencode go usage override is not on loopback");
  }
  return { url: url.href, dbPath, overridden: true };
}

// 同じ integration に active が複数あっても、最後に更新された 1 件だけを使う。
const CREDENTIAL_SQL =
  "select value from credential where active = 1 and integration_id = 'opencode' order by time_updated desc limit 1";

// null は未認証。読み出しの失敗は未認証と決めず reject にして、前回の値を残す。
// 例外の文言は固定の分類だけにして、キーも JSON の中身も sqlite のエラー文も含めない。
async function readKey(target: Target): Promise<string | null> {
  try {
    await stat(target.dbPath);
  } catch (error) {
    // 差し替え中の欠落は、未ログインではなく fixture の不備。
    if (!target.overridden && asRecord(error)?.code === "ENOENT") return null;
    throw new Error("opencode credential store could not be read");
  }
  let row: { value: unknown } | null;
  try {
    // OpenCode が書き込み中でも、読み取り専用なら WAL の読み手として並行できる。
    const db = new Database(target.dbPath, { readonly: true });
    try {
      row = db.query<{ value: unknown }, []>(CREDENTIAL_SQL).get();
    } finally {
      db.close();
    }
  } catch {
    throw new Error("opencode credential store could not be read");
  }
  if (row === null) return null;
  let body: unknown;
  try {
    body = JSON.parse(String(row.value));
  } catch {
    throw new Error("opencode credential is not JSON");
  }
  const entry = asRecord(body);
  if (entry === null) throw new Error("opencode credential is not an object");
  if (entry.type !== "key") return null;
  const key = nonEmptyText(entry.key);
  return key !== null && key.trim() !== "" ? key : null;
}

// percent は百分率のまま（0.5 は 0.5%）。status は意味が実機で確かめられるまで読まない。
function readWindow(value: unknown): LimitedWindow | null {
  // キーが無いことと null は、どちらも枠が無いことを表す（#568）。
  if (value === undefined || value === null) return null;
  const record = asRecord(value);
  const percent = record?.percent;
  // 窓があるのに読めないと、枠の有無を言えない。無い扱いにせず、応答全体を失敗にする。
  if (record === null || typeof percent !== "number" || !Number.isFinite(percent)) {
    throw new Error("opencode go usage window is invalid");
  }
  return {
    kind: "limited",
    percent: Math.min(100, Math.max(0, percent)),
    resetsAt: readInstant(record.resetsAt),
  };
}

// 上流の endpoint は公開された契約ではない。monthly だけを持つ応答は、形が変わったとみなして失敗にする。
export function parseOpencodeGoUsage(body: unknown): UsageWindows {
  const usage = asRecord(asRecord(body)?.usage);
  if (usage === null) throw new Error("opencode go usage has no usage");
  const fiveHour = readWindow(usage.rolling);
  const week = readWindow(usage.weekly);
  const month = readWindow(usage.monthly);
  if (fiveHour === null && week === null) throw new Error("opencode go usage has no window");
  return {
    fiveHour: fiveHour ?? { kind: "unlimited" },
    week: week ?? { kind: "unlimited" },
    ...(month === null ? {} : { month }),
  };
}

// Bun の `curl` は、送信ヘッダーを素の Authorization ごと標準エラー出力へ出す。トレースを止める手段が
// 呼び出し側に無いので、有効なあいだは、キーを読んだあとでも送らない。
function fetchTraceEnabled(env: Record<string, string | undefined>): boolean {
  const value = env.BUN_CONFIG_VERBOSE_FETCH;
  return value !== undefined && !["", "0", "false"].includes(value);
}

export function createOpencodeGoUsageReader(
  options: {
    env?: Record<string, string | undefined>;
    home?: string;
    fetch?: (url: string, init: RequestInit) => Promise<Response>;
    timeoutMs?: number;
  } = {},
): UsageReader {
  const send = options.fetch ?? fetch;
  return async () => {
    const target = resolveTarget(options.env ?? process.env, options.home ?? homedir());
    const key = await readKey(target);
    if (key === null) return null;
    if (fetchTraceEnabled(options.env ?? process.env)) {
      throw new Error("opencode go usage is not sent while fetch tracing is on");
    }
    let response: Response;
    try {
      response = await send(target.url, {
        method: "GET",
        // OpenCode Go は素のキーを受ける。`Bearer` を付けると 401 になる。
        headers: { Authorization: key, Accept: "application/json", "User-Agent": USER_AGENT },
        // 追うと、キーを付けたまま別のパスへ進む。
        redirect: "manual",
        signal: AbortSignal.timeout(options.timeoutMs ?? REQUEST_TIMEOUT_MS),
      });
    } catch {
      throw new Error("opencode go usage request failed");
    }
    if (response.status !== 200) {
      // 200 以外の本文は読まない。
      await response.body?.cancel().catch(() => {});
      // 契約が無い・期限切れは一時的な失敗ではなく、足元に出す理由が無い。
      if (response.status === 403) return null;
      throw new Error(`opencode go usage request failed with HTTP ${response.status}`);
    }
    let body: unknown;
    try {
      body = await response.json();
    } catch {
      throw new Error("opencode go usage response is not JSON");
    }
    return parseOpencodeGoUsage(body);
  };
}
