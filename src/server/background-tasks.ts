import type { AgentKind } from "../shared/agents";
import type { PaneRead } from "./herdr/contract";
import type { PaneState, SnapshotState, StateStore } from "./herdr/state";

// CLI はターンを終えても背景タスクだけが走り続けることがある。Herdr はその間も
// ペインを `done`（入力待ち）にするので、hwc からは止まって見える。
// 実行中の数は各 CLI が画面の下に出すので、その行だけを読む（docs/agent-support.md）。
// 文言は CLI ごとに違う。どれも数を含む行末の断片なので、行全体ではなく断片で照合する。
const PATTERNS: Partial<Record<AgentKind, RegExp>> = {
  // `auto · Gemini 4 Hydrogen · low · 1 task(s) · /tasks`
  agy: /· *(\d+) task\(s\) · \/tasks *$/,
  // `⏵⏵ auto mode on · 2 shells · ↓ to manage`。数える対象で語が変わるので、複数形と 4 種類を受ける。
  claude:
    /· *(\d+) (?:shells?|monitors?|background agents?|background tasks?)(?: · ↓ to manage)? *$/,
  // `2 background terminals running · /ps to view · /stop to close`
  codex: /^(\d+) background terminals? running\b/,
  // `↓ 2 shells · 8.6K (1%)  ctrl+p commands`
  opencode: /↓ *(\d+) shells?\b/,
};

// pi は背景実行の機能そのものが無く、状態も画面ではなく pi 自身が Herdr へ報告する。
// 扱うときは画面の文字列ではなく Herdr のメタデータ経由にする（#555）。

function patternFor(agent: string | null): RegExp | null {
  if (agent === null || !Object.hasOwn(PATTERNS, agent)) return null;
  return PATTERNS[agent as AgentKind] ?? null;
}

// 読み取れた画面から実行中の背景タスク数を返す。表示が無ければ 0。
// null は「読めない画面」で、呼び出し側は前回の値を保つ（再描画の途中で消さない）。
export function parseBackgroundTasks(agent: string | null, screen: string): number | null {
  const pattern = patternFor(agent);
  if (pattern === null) return 0;
  // 空の画面は、読めなかったのか本当に空なのか区別できない。
  if (screen.trim() === "") return null;
  const lines = screen.split(/\r?\n/);
  // 下から探す。スクロールバックに残った古い行より、最後に描かれた行が正しい。
  for (let index = lines.length - 1; index >= 0; index -= 1) {
    // 行頭の桁揃えは CLI ごとに違うので、判定は行単体を畳んでから行う。
    const found = pattern.exec(lines[index]!.trim());
    if (found === null) continue;
    const count = Number(found[1]);
    return Number.isSafeInteger(count) && count >= 0 ? count : null;
  }
  return 0;
}

// 背景タスクが走っていても Herdr の状態は `done` のまま変わらないので、状態の変化を
// 待つだけでは表示が消えない。`done` のペインに限って画面を読み直す。`working` の間は
// 読まない（実行中であることは状態が示している）。
export function backgroundTargets(state: SnapshotState): PaneState[] {
  return state.workspaces
    .flatMap((workspace) => workspace.tabs.flatMap((tab) => tab.panes))
    .filter((pane) => pane.agentStatus === "done" && patternFor(pane.agent) !== null);
}

// 対象のペインだけを読む。読めない画面は前回の値を残し、消えたと決めつけない。
export async function readBackgroundTasks(options: {
  panes: readonly PaneState[];
  previous: Readonly<Record<string, number>>;
  read: (paneId: string) => Promise<PaneRead>;
}): Promise<Record<string, number>> {
  const next: Record<string, number> = {};
  await Promise.all(
    options.panes.map(async (pane) => {
      const screen = await options
        .read(pane.id)
        .then((read) => read.text)
        .catch(() => null);
      const parsed = screen === null ? null : parseBackgroundTasks(pane.agent, screen);
      const count = parsed ?? options.previous[pane.id] ?? 0;
      if (count > 0) next[pane.id] = count;
    }),
  );
  return next;
}

export type BackgroundTasksOptions = {
  read: (paneId: string) => Promise<PaneRead>;
  // 読み取りの間隔。CLI の表示は終了と同時に消えるので、短くしておく。
  intervalMs?: number;
};

export type BackgroundTasks = {
  // ペイン id → 実行中の数。0 のペインは載せない。
  get: () => Readonly<Record<string, number>>;
  // store を作った後に呼ぶ。対象のペインが居ない間は読み取りを省く。
  start: (store: BackgroundReader) => () => void;
};

export type BackgroundReader = Pick<StateStore, "get" | "republish">;

const DEFAULT_INTERVAL_MS = 2_000;

// 画面を読み続け、数が変わったときだけ配り直す。Herdr の状態は動かないので、これが
// 唯一の更新の契機になる。
export function createBackgroundTasks(options: BackgroundTasksOptions): BackgroundTasks {
  const intervalMs = options.intervalMs ?? DEFAULT_INTERVAL_MS;
  let counts: Record<string, number> = {};
  let timer: ReturnType<typeof setInterval> | null = null;
  // 読み取りは非同期なので、間隔が短いと重なる。重ねない。
  let reading = false;

  const tick = async (store: BackgroundReader): Promise<void> => {
    if (reading) return;
    const state = store.get();
    if (state === null) return;
    const panes = backgroundTargets(state);
    if (panes.length === 0) {
      // 対象が消えたら、残っていた表示も消す。
      if (Object.keys(counts).length === 0) return;
      counts = {};
      store.republish();
      return;
    }

    reading = true;
    try {
      const next = await readBackgroundTasks({ panes, previous: counts, read: options.read });
      if (equalCounts(counts, next)) return;
      counts = next;
      store.republish();
    } finally {
      reading = false;
    }
  };

  return {
    get: () => counts,
    start: (store) => {
      if (timer !== null) return () => undefined;
      timer = setInterval(() => {
        void tick(store);
      }, intervalMs);
      return () => {
        if (timer === null) return;
        clearInterval(timer);
        timer = null;
      };
    },
  };
}

function equalCounts(left: Record<string, number>, right: Record<string, number>): boolean {
  const keys = Object.keys(left);
  if (keys.length !== Object.keys(right).length) return false;
  return keys.every((key) => left[key] === right[key]);
}
