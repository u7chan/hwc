import type { AgentInstalls } from "../../shared/agents";
import type { ProviderUsage, UsageRefreshMode, UsageWindow } from "../../shared/usage";
import { USAGE_AGENTS, type UsageAgent, type UsageProviders } from "../../shared/usage-providers";

export type UsageWindows = { fiveHour: UsageWindow; week: UsageWindow; month?: UsageWindow };

// null は未認証（足元に出さず、前回の値も捨てる）。取得の失敗は reject で表す。
export type UsageReader = () => Promise<UsageWindows | null>;

// 規約上の扱いを確かめていない CLI を機械的に起動し続けないための間隔（docs/adr/usage-sources.md）。
export const AUTO_INTERVAL_MS = 15 * 60_000;
export const MANUAL_INTERVAL_MS = 60_000;

export type UsageService = {
  get: () => readonly ProviderUsage[];
  // 取得の完了を待てる。待たなくても今までどおり投げっぱなしで、結果は onChange から状態に載る。
  refresh: (mode: UsageRefreshMode) => Promise<void>;
};

export function createUsageService(options: {
  readers: Partial<Record<UsageAgent, UsageReader>>;
  enabled: () => UsageProviders;
  installed: () => AgentInstalls;
  onChange: () => void;
  // 取得時刻は壁時計、間隔の計測は単調時計。時計の巻き戻りで間隔が空かなくならないようにする。
  now?: () => number;
  tick?: () => number;
}): UsageService {
  const now = options.now ?? Date.now;
  const tick = options.tick ?? (() => performance.now());
  const entries = new Map<UsageAgent, ProviderUsage>();
  // 取得の成否に関わらず、前回の試行の開始時刻から数える。未認証や失敗も間隔に含める。
  const attemptedAt = new Map<UsageAgent, number>();
  // 取得中の試行。合流した要求は、この Promise で完了を待つ。
  const running = new Map<UsageAgent, Promise<void>>();
  // 未導入として値を取り下げた回数。取り下げの前に始まった取得の結果は、あとで届いても載せない。
  const withdrawals = new Map<UsageAgent, number>();

  const store = (agent: UsageAgent, next: ProviderUsage | null) => {
    const before = JSON.stringify(entries.get(agent) ?? null);
    if (next === null) entries.delete(agent);
    else entries.set(agent, next);
    if (JSON.stringify(next) !== before) options.onChange();
  };

  const run = (agent: UsageAgent, read: UsageReader): Promise<void> => {
    const started = withdrawals.get(agent) ?? 0;
    // 完了は後から解決する。本体の戻り値をそのまま登録すると、読み取りが同期的に失敗した回で
    // 完了済みの Promise が残り、その agent は二度と取得されなくなる。
    let finish!: () => void;
    const done = new Promise<void>((resolve) => {
      finish = resolve;
    });
    running.set(agent, done);
    void (async () => {
      let next: ProviderUsage | null;
      try {
        const windows = await read();
        next =
          windows === null
            ? null
            : { agent, failed: false, reading: { ...windows, fetchedAt: now() } };
      } catch {
        next = { agent, failed: true, reading: entries.get(agent)?.reading ?? null };
      } finally {
        // store より前に取得中の印を外す。store は同期なので、待つ側は store のあとに再開する。
        running.delete(agent);
        finish();
      }
      const withdrawn = (withdrawals.get(agent) ?? 0) !== started || !options.installed()[agent];
      store(agent, withdrawn ? null : next);
    })().catch((error) => {
      console.error(`usage ${agent}: ${error instanceof Error ? error.message : "failed"}`);
    });
    return done;
  };

  return {
    get: () => USAGE_AGENTS.flatMap((agent) => entries.get(agent) ?? []),
    refresh: (mode) => {
      const enabled = options.enabled();
      const installed = options.installed();
      const interval = mode === "auto" ? AUTO_INTERVAL_MS : MANUAL_INTERVAL_MS;
      // この呼び出しが待つもの。取らなかった agent は何も足さず、待たずに返る。
      const settling: Promise<void>[] = [];
      for (const agent of USAGE_AGENTS) {
        const read = options.readers[agent];
        // オフにしたプロバイダーは取らない。値と試行時刻は残し、足元は client が隠す。
        if (read === undefined || !enabled[agent]) continue;
        if (!installed[agent]) {
          withdrawals.set(agent, (withdrawals.get(agent) ?? 0) + 1);
          store(agent, null);
          continue;
        }
        // 取得中の要求は、新しい取得を予約せず実行中の取得に合流する。
        const inflight = running.get(agent);
        if (inflight !== undefined) {
          settling.push(inflight);
          continue;
        }
        const last = attemptedAt.get(agent);
        if (last !== undefined && tick() - last < interval) continue;
        attemptedAt.set(agent, tick());
        settling.push(run(agent, read));
      }
      return Promise.all(settling).then(() => {});
    },
  };
}
