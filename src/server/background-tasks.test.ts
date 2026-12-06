import { DEFAULT_USAGE_PROVIDERS } from "../shared/usage-providers";
import { DEFAULT_MCP_SETTINGS } from "../shared/mcp";
import { expect, test } from "bun:test";
import {
  type BackgroundTasks,
  backgroundTargets,
  createBackgroundTasks,
  parseBackgroundTasks,
  readBackgroundTasks,
} from "./background-tasks";
import type { PaneRead } from "./herdr/contract";
import { type AppState, NO_TIMES, type PaneState } from "./herdr/state";

const read = (text: string): PaneRead => ({ paneId: "w1:p1", text, truncated: false, revision: 1 });

// tmux / Herdr の実機で撮った画面の末尾をそのまま使う（2026-12-02、各 CLI の最新版）。
const AGY_RUNNING = [
  "> sleep 240 を1回だけ実行して。",
  "",
  "● Running (sleep 240) (ctrl+o to expand)",
  "",
  "  sleep 240 をバックグラウンドタスクとして開始しました。",
  "",
  "────────────────────────────────────────────────────────────",
  ">",
  "────────────────────────────────────────────────────────────",
  "  ● [23:21:07] sleep 240 running",
  "────────────────────────────────────────────────────────────",
  "? for shortcuts                          auto · Gemini 4 Hydrogen · low · 1 task(s) · /tasks",
].join("\n");

const AGY_IDLE = "? for shortcuts                                   auto · Gemini 4 Hydrogen · low";

const CLAUDE_RUNNING = [
  "● sleep 240 をバックグラウンドで起動しました（ID: b939f5of7）。完了は待たずにターンを終えます。",
  "✻ Brewed for 2s · done 11:23 PM · 1 shell still running",
  "────────────────────────────────────────────────────────────",
  "❯",
  "────────────────────────────────────────────────────────────",
  "  Sonnet 5.5 xhigh │ 󰍛 ▏░░░░ 3% │ 󰔟 59m33s │ 5h ██▎░░ 45% (3h36m)",
  "  ⏵⏵ auto mode on · 1 shell · ↓ to manage",
].join("\n");

const CLAUDE_IDLE = [
  "❯",
  "────────────────────────────────────────────────────────────",
  "  Sonnet 5.5 xhigh │ 󰍛 ▏░░░░ 3% │ 󰔟 59m47s │ 5h ██▎░░ 45% (3h35m)",
  "  ⏵⏵ auto mode on (shift+tab to cycle)",
].join("\n");

const CODEX_RUNNING = [
  "• sleep 240 をバックグラウンドで1回起動しました。完了は待っていません。",
  "  Worked for 6s • 23:21",
  "  1 background terminal running · /ps to view · /stop to close",
  "› Ask Codex to do anything",
  "  GPT-6-Luna medium · /tmp/hwc-bg-probe · sleep 240をバックグラウンド起動",
  "  ← for agents · ? for shortcuts",
].join("\n");

const CODEX_IDLE = [
  "  Worked for 6s • 23:21",
  "› Ask Codex to do anything",
  "  GPT-6-Luna medium · /tmp/hwc-bg-probe",
  "  ← for agents · ? for shortcuts",
].join("\n");

const OPENCODE_RUNNING = [
  "  Build auto · DeepSeek V4.1 Flash 1017 OpenCode Go · max",
  "  /tmp/hwc-bg-probe:main            ↓ 1 shell · 8.3K (1%)  ctrl+p commands    /tmp/hwc-bg-probe:main",
].join("\n");

const OPENCODE_IDLE = [
  "  Build auto · DeepSeek V4.1 Flash 1017 OpenCode Go · max",
  "  /tmp/hwc-bg-probe:main                                 8.6K (1%)  ctrl+p commands    /tmp/hwc-bg-probe:main",
].join("\n");

test("agy の status line から実行中の背景タスク数を読む", () => {
  expect(parseBackgroundTasks("agy", AGY_RUNNING)).toBe(1);
  expect(parseBackgroundTasks("agy", AGY_IDLE)).toBe(0);
});

test("claude は footer の shell 数だけを読む（本文の '1 shell still running' は履歴）", () => {
  expect(parseBackgroundTasks("claude", CLAUDE_RUNNING)).toBe(1);
  expect(parseBackgroundTasks("claude", CLAUDE_IDLE)).toBe(0);
  const history = "✻ Worked for 3s · done 11:02 PM · 1 shell still running\n❯";
  expect(parseBackgroundTasks("claude", history)).toBe(0);
});

test("claude は対象の種類と複数形で語が変わる", () => {
  // 実機（2.1.334）で 2 つ走らせたときの footer。
  const twoShells = "  ⏵⏵ bypass permissions on · 2 shells · ↓ to manage";
  expect(parseBackgroundTasks("claude", twoShells)).toBe(2);
  expect(parseBackgroundTasks("claude", "  ⏵⏵ auto mode on · 1 monitor")).toBe(1);
  expect(
    parseBackgroundTasks("claude", "  ⏵⏵ auto mode on · 3 background agents · ↓ to manage"),
  ).toBe(3);
  expect(parseBackgroundTasks("claude", "  ⏵⏵ auto mode on · 2 background tasks")).toBe(2);
});

test("claude は種類が混ざるとき、区切って並んだ数を合計する", () => {
  // バイナリの footer は種類ごとの pill を ", " でつなぐ。シェルとモニターが同時に走ると
  // `2 shells, 1 monitor` になり、片方だけの形では読めない。
  expect(
    parseBackgroundTasks("claude", "  ⏵⏵ auto mode on · 2 shells, 1 monitor · ↓ to manage"),
  ).toBe(3);
  expect(parseBackgroundTasks("claude", "  ⏵⏵ auto mode on · 1 shell, 1 monitor")).toBe(2);
  expect(
    parseBackgroundTasks(
      "claude",
      "  ⏵⏵ auto mode on · 2 background agents, 1 background task · ↓ to manage",
    ),
  ).toBe(3);
});

test("codex の background terminal の行から読む", () => {
  expect(parseBackgroundTasks("codex", CODEX_RUNNING)).toBe(1);
  // 実機（0.173.0）で 2 つ走らせたときの行。数に合わせて複数形になる。
  expect(
    parseBackgroundTasks(
      "codex",
      "  2 background terminals running · /ps to view · /stop to close",
    ),
  ).toBe(2);
  expect(parseBackgroundTasks("codex", CODEX_IDLE)).toBe(0);
});

test("opencode の footer の shell 数から読む", () => {
  expect(parseBackgroundTasks("opencode", OPENCODE_RUNNING)).toBe(1);
  // 実機（2.4.3）で 2 つ走らせたときの footer。
  expect(
    parseBackgroundTasks(
      "opencode",
      "  /tmp/hwc-bg2:main      ↓ 2 shells · 8.6K (1%)  ctrl+p commands    /tmp/hwc-bg2:main",
    ),
  ).toBe(2);
  expect(parseBackgroundTasks("opencode", OPENCODE_IDLE)).toBe(0);
});

test("スクロールバックに残った古い表示より、最後の行を優先する", () => {
  const screen = [
    "? for shortcuts     auto · Gemini 4 Hydrogen · low · 2 task(s) · /tasks",
    ">",
    "? for shortcuts     auto · Gemini 4 Hydrogen · low · 1 task(s) · /tasks",
  ].join("\n");
  expect(parseBackgroundTasks("agy", screen)).toBe(1);
});

test("狭い幅で切れた status line は 0（読めないものは出さない）", () => {
  expect(parseBackgroundTasks("agy", "? for shortcuts")).toBe(0);
  expect(parseBackgroundTasks("claude", "  ⏵⏵ auto mode on")).toBe(0);
});

test("空の画面は読めなかったものとして null を返す", () => {
  expect(parseBackgroundTasks("agy", "")).toBeNull();
  expect(parseBackgroundTasks("agy", "\n \n")).toBeNull();
});

test("pi のように背景実行を持たないエージェントは対象にしない", () => {
  expect(parseBackgroundTasks("pi", AGY_RUNNING)).toBe(0);
  expect(parseBackgroundTasks(null, AGY_RUNNING)).toBe(0);
});

const paneState = (overrides: Partial<PaneState>): PaneState => ({
  id: "w1:p1",
  title: null,
  label: null,
  agent: null,
  agentStatus: "idle",
  focused: false,
  chat: false,
  ...overrides,
});

function appState(panes: PaneState[]): AppState {
  return {
    focusedWorkspaceId: "w1",
    focusedTabId: "w1:t1",
    focusedPaneId: panes[0]?.id ?? null,
    activeOrder: [],
    usageProviders: DEFAULT_USAGE_PROVIDERS,
    mcp: DEFAULT_MCP_SETTINGS,
    usage: [],
    version: 1,
    times: NO_TIMES,
    workspaces: [
      {
        id: "w1",
        label: "hwc",
        agentStatus: "idle",
        focused: true,
        worktree: null,
        tabs: [{ id: "w1:t1", label: "main", agentStatus: "idle", focused: true, panes }],
      },
    ],
  };
}

test("読むのは完了していて背景実行を持つエージェントのペインだけ", () => {
  const targets = backgroundTargets(
    appState([
      paneState({ id: "done-agy", agent: "agy", agentStatus: "done" }),
      paneState({ id: "working-agy", agent: "agy", agentStatus: "working" }),
      paneState({ id: "done-pi", agent: "pi", agentStatus: "done" }),
      paneState({ id: "done-shell" }),
    ]),
  );
  expect(targets.map((pane) => pane.id)).toEqual(["done-agy"]);
});

test("読めない画面では前回の値を残し、表示が消えたら 0 にする", async () => {
  const panes = [
    paneState({ id: "p1", agent: "agy", agentStatus: "done" }),
    paneState({ id: "p2", agent: "claude", agentStatus: "done" }),
    paneState({ id: "p3", agent: "codex", agentStatus: "done" }),
  ];
  const screens: Record<string, string> = {
    p1: "",
    p2: CLAUDE_IDLE,
    p3: CODEX_RUNNING,
  };
  const next = await readBackgroundTasks({
    panes,
    previous: { p1: 2, p2: 1 },
    read: async (paneId) => read(screens[paneId] ?? ""),
  });
  // p1 は読めないので 2 のまま。p2 は消えたので落ちる。p3 は新しく 1。
  expect(next).toEqual({ p1: 2, p3: 1 });
});

test("読み取りが失敗しても、前回の値を消さない", async () => {
  const next = await readBackgroundTasks({
    panes: [paneState({ id: "p1", agent: "agy", agentStatus: "done" })],
    previous: { p1: 1 },
    read: async () => {
      throw new Error("herdr is down");
    },
  });
  expect(next).toEqual({ p1: 1 });
});

function fakeStore(state: AppState | null) {
  const published: (AppState | null)[] = [];
  return {
    published,
    get: () => state,
    republish: () => {
      published.push(state);
      return state;
    },
  };
}

async function waitUntil(check: () => boolean, timeoutMs = 1_000): Promise<void> {
  const started = Date.now();
  while (!check()) {
    if (Date.now() - started > timeoutMs) throw new Error("timed out");
    await Bun.sleep(2);
  }
}

test("数が変わったときだけ配り直す", async () => {
  const store = fakeStore(appState([paneState({ id: "p1", agent: "agy", agentStatus: "done" })]));
  let screen = AGY_RUNNING;
  const background = createBackgroundTasks({
    read: async () => read(screen),
    intervalMs: 2,
  });
  const stop = background.start(store);
  await waitUntil(() => store.published.length > 0);
  expect(background.get()).toEqual({ p1: 1 });

  const afterFirst = store.published.length;
  await Bun.sleep(20);
  // 同じ値が続く間は配らない。
  expect(store.published.length).toBe(afterFirst);

  screen = AGY_IDLE;
  await waitUntil(() => store.published.length > afterFirst);
  expect(background.get()).toEqual({});
  stop();
});

test("対象が居なくなったら表示を消す（読まない）", async () => {
  const idle = appState([paneState({ id: "p1", agent: "agy", agentStatus: "done" })]);
  const store = fakeStore(idle);
  let reads = 0;
  const background: BackgroundTasks = createBackgroundTasks({
    read: async () => {
      reads += 1;
      return read(AGY_RUNNING);
    },
    intervalMs: 2,
  });
  const stop = background.start(store);
  await waitUntil(() => store.published.length > 0);
  idle.workspaces[0]!.tabs[0]!.panes[0]!.agentStatus = "working";
  const readsBefore = reads;
  await waitUntil(() => store.published.length > 1);
  expect(background.get()).toEqual({});
  expect(reads).toBe(readsBefore);
  stop();
});

test("stop の後に読み続けない", async () => {
  const store = fakeStore(appState([paneState({ id: "p1", agent: "agy", agentStatus: "done" })]));
  let reads = 0;
  const background = createBackgroundTasks({
    read: async () => {
      reads += 1;
      return read(AGY_RUNNING);
    },
    intervalMs: 2,
  });
  const stop = background.start(store);
  await waitUntil(() => reads > 0);
  stop();
  const stoppedAt = reads;
  await Bun.sleep(20);
  expect(reads).toBe(stoppedAt);
});
