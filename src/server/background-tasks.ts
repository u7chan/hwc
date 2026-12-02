import type { AgentKind } from "../shared/agents";
import type { PaneRead } from "./herdr/contract";
import type { PaneState, SnapshotState, StateStore } from "./herdr/state";

// CLI はターンを終えても背景タスクだけが走り続けることがある。Herdr はその間も
// ペインを `done`（入力待ち）にするので、hwc からは止まって見える。
// 実行中の数は各 CLI が画面の下に出すので、その行だけを読む（docs/agent-support.md）。
// 文言は CLI ごとに違う。どれも数を含む行末の断片なので、行全体ではなく断片で照合する。
type LineProbe = (line: string) => number | null;

const PROBES: Partial<Record<AgentKind, LineProbe>> = {
  // `auto · Gemini 4 Hydrogen · low · 1 task(s) · /tasks`
  agy: (line) => firstCount(line, /· *(\d+) task\(s\) · \/tasks *$/),
  claude: claudeCount,
  // `2 background terminals running · /ps to view · /stop to close`
  codex: (line) => firstCount(line, /^(\d+) background terminals? running\b/),
  // `↓ 2 shells · 8.6K (1%)  ctrl+p commands`
  opencode: (line) => firstCount(line, /↓ *(\d+) shells?\b/),
};

// pi は背景実行の機能そのものが無く、状態も画面ではなく pi 自身が Herdr へ報告する。
// 扱うときは画面の文字列ではなく Herdr のメタデータ経由にする（#555）。

// footer の数える対象は種類ごとにあり、同時に走ると `2 shells, 1 monitor` のように ", " で
// つながる。合計を出すため、行末の区切られた並びだけを読む（本文の履歴行は読まない）。
const CLAUDE_ITEM = /^\d+ (?:shells?|monitors?|background agents?|background tasks?)$/;

function claudeCount(line: string): number | null {
  const footer = line.replace(/ · ↓ to manage$/, "");
  const start = footer.lastIndexOf(" · ");
  const tail = start === -1 ? footer : footer.slice(start + 3);
  const items = tail.split(", ");
  if (!items.every((item) => CLAUDE_ITEM.test(item))) return null;
  const counts = items.map((item) => Number(item.slice(0, item.indexOf(" "))));
  // 数が壊れている行は読めなかったものとして扱い、ほかの行に任せる。
  if (!counts.every((count) => Number.isSafeInteger(count) && count >= 0)) return null;
  return counts.reduce((sum, count) => sum + count, 0);
}

function firstCount(line: string, pattern: RegExp): number | null {
  const found = pattern.exec(line);
  if (found === null) return null;
  const count = Number(found[1]);
  return Number.isSafeInteger(count) && count >= 0 ? count : null;
}

function probeFor(agent: string | null): LineProbe | null {
  if (agent === null || !Object.hasOwn(PROBES, agent)) return null;
  return PROBES[agent as AgentKind] ?? null;
}

// 読み取れた画面から実行中の背景タスク数を返す。表示が無ければ 0。
// null は「読めない画面」で、呼び出し側は前回の値を保つ（再描画の途中で消さない）。
export function parseBackgroundTasks(agent: string | null, screen: string): number | null {
  const probe = probeFor(agent);
  if (probe === null) return 0;
  // 空の画面は、読めなかったのか本当に空なのか区別できない。
  if (screen.trim() === "") return null;
  const lines = screen.split(/\r?\n/);
  // 下から探す。スクロールバックに残った古い行より、最後に描かれた行が正しい。
  for (let index = lines.length - 1; index >= 0; index -= 1) {
    // 行頭の桁揃えは CLI ごとに違うので、判定は行単体を畳んでから行う。
    const count = probe(lines[index]!.trim());
    if (count !== null) return count;
  }
  return 0;
}

// 背景タスクが走っていても Herdr の状態は `done` のまま変わらないので、状態の変化を
// 待つだけでは表示が消えない。`done` のペインに限って画面を読み直す。`working` の間は
// 読まない（実行中であることは状態が示している）。
export function backgroundTargets(state: SnapshotState): PaneState[] {
  return state.workspaces
    .flatMap((workspace) => workspace.tabs.flatMap((tab) => tab.panes))
    .filter((pane) => pane.agentStatus === "done" && probeFor(pane.agent) !== null);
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
