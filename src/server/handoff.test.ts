import { expect, test } from "bun:test";
import { createFakeStore, emptyChat, pane, state } from "./app.test-helpers";
import { ChatMissingError } from "./chat/errors";
import { createHandoff, HANDOFF_RESPONSE_BUDGET_MS } from "./handoff";
import { HerdrError } from "./herdr/socket";
import type { AppState, PaneState } from "./herdr/state";

const RESPONSE_BUDGET_MS = HANDOFF_RESPONSE_BUDGET_MS;
const TARGET_SESSION = "session-b";

// 引継ぎ元 w1:p1（会話を持つ Claude）と、起動したばかりの送り先 w1:p2。
function handoffState(): AppState {
  const source: PaneState = { ...pane, agent: "claude", agentStatus: "idle", chat: true };
  const target: PaneState = { ...pane, id: "w1:p2", focused: false, agent: "claude", chat: true };
  return {
    ...state,
    workspaces: [
      {
        ...state.workspaces[0]!,
        tabs: [{ ...state.workspaces[0]!.tabs[0]!, panes: [source, target] }],
      },
    ],
  };
}

type Setup = {
  now: () => number;
  // 送り先の会話を読んだときに呼ぶ。予算を使い切る状況を作る。
  onTargetChat?: () => void;
  // 作業ツリーを読んだときに呼ぶ。予算を使い切る状況を作る。
  onWorkingTree?: () => void;
  // 送り先への送信。既定は成功。
  prompt?: () => Promise<void>;
};

function setup(options: Setup) {
  const store = createFakeStore(handoffState());
  store.setChatSource("w1:p1", { agent: "claude", sessionId: "session-a" });
  store.setChatSource("w1:p2", { agent: "claude", sessionId: TARGET_SESSION });
  const prompts: Array<{ text: string; expectName: string; budgetMs?: number }> = [];
  const directories: Record<string, string> = {
    "w1:p1": "/work/acme/src",
    "w1:p2": "/work/acme",
  };
  const handoff = createHandoff({
    store,
    now: options.now,
    panes: {
      directory: async ({ paneId }) => directories[paneId] ?? "/",
      prompt: async ({ text, expectName, budgetMs }) => {
        await options.prompt?.();
        prompts.push({ text, expectName, budgetMs });
      },
    },
    git: {
      readToplevel: async (path) => (path.startsWith("/work/acme") ? "/work/acme" : null),
      readWorkingTree: async () => {
        options.onWorkingTree?.();
        return { status: "", diffStat: null };
      },
    },
    chats: {
      claude: {
        snapshot: async (sessionId) => {
          if (sessionId === TARGET_SESSION) {
            options.onTargetChat?.();
            return { ...emptyChat, messages: [] };
          }
          return {
            ...emptyChat,
            messages: [{ id: "u1", role: "user", text: "ログイン画面を直して", at: 1 }],
          };
        },
      },
    },
    newSessions: { waiting: () => false },
  });
  return { handoff, prompts };
}

test("a handoff that runs out of the response budget keeps the text for another try", async () => {
  let clock = 0;
  const { handoff, prompts } = setup({
    now: () => clock,
    // 作業ツリーを読むところで予算を使い切る。
    onWorkingTree: () => {
      clock = RESPONSE_BUDGET_MS;
    },
  });

  const baseline = await handoff.baseline("w1:p1", "w1:p2");
  expect(await handoff.send("w1:p2", baseline, "claude", "hwc-w1-p2-ab12")).toEqual({
    result: "skipped",
    reason: "slow",
  });
  expect(prompts).toHaveLength(0);

  // 預かった本文は、予算の外でも次の要求で送れる。
  expect(await handoff.retry("w1:p2")).toEqual({ result: "sent" });
  expect(prompts).toHaveLength(1);
});

test("a state refresh that never settles stops the retry instead of blocking it", async () => {
  let clock = 0;
  const base = createFakeStore(handoffState());
  base.setChatSource("w1:p1", { agent: "claude", sessionId: "session-a" });
  base.setChatSource("w1:p2", { agent: "claude", sessionId: TARGET_SESSION });
  let refreshes = 0;
  const store = {
    ...base,
    refresh: () => {
      refreshes += 1;
      // 送り直しの最初の再取得（3 回目）から返らない。
      if (refreshes >= 3) return new Promise<never>(() => {});
      return base.refresh();
    },
  };
  let refused = false;
  const handoff = createHandoff({
    store,
    now: () => clock,
    // 打ち切りが効いていることを、短い上限で確かめる。
    refreshWaitMs: 20,
    panes: {
      directory: async ({ paneId }) => (paneId === "w1:p1" ? "/work/acme/src" : "/work/acme"),
      prompt: async () => {
        if (refused) return;
        refused = true;
        throw new HerdrError("agent_not_ready", "first screen");
      },
    },
    git: {
      readToplevel: async (path) => (path.startsWith("/work/acme") ? "/work/acme" : null),
      readWorkingTree: async () => ({ status: "", diffStat: null }),
    },
    chats: {
      claude: {
        snapshot: async (sessionId) =>
          sessionId === TARGET_SESSION
            ? { ...emptyChat, messages: [] }
            : {
                ...emptyChat,
                messages: [{ id: "u1", role: "user", text: "ログイン画面を直して", at: 1 }],
              },
      },
    },
    newSessions: { waiting: () => false },
  });

  const baseline = await handoff.baseline("w1:p1", "w1:p2");
  expect(await handoff.send("w1:p2", baseline, "claude", "hwc-w1-p2-ab12")).toEqual({
    result: "skipped",
    reason: "rejected",
  });

  // 再取得が返らなくても、打ち切って「送っていない」を返す（預かりは残る）。
  expect(await handoff.retry("w1:p2")).toEqual({ result: "skipped", reason: "slow" });
});

test("a handoff without room for the last check is not sent", async () => {
  let clock = 0;
  const { handoff, prompts } = setup({
    now: () => clock,
    // 予算の内側でも、最後の照合に要る時間を残さない。
    onWorkingTree: () => {
      clock = RESPONSE_BUDGET_MS - 5_000;
    },
  });

  const baseline = await handoff.baseline("w1:p1", "w1:p2");
  expect(await handoff.send("w1:p2", baseline, "claude", "hwc-w1-p2-ab12")).toEqual({
    result: "skipped",
    reason: "slow",
  });
  expect(prompts).toHaveLength(0);
});

test("the wait gets what is left of the response budget", async () => {
  let clock = 0;
  const { handoff, prompts } = setup({
    now: () => clock,
    // 事前照合で 17 秒使う。待ちには残りの 13 秒だけを渡す。
    onWorkingTree: () => {
      clock = 17_000;
    },
  });

  const baseline = await handoff.baseline("w1:p1", "w1:p2");
  expect(await handoff.send("w1:p2", baseline, "claude", "hwc-w1-p2-ab12")).toEqual({
    result: "sent",
  });
  expect(prompts).toHaveLength(1);
  expect(prompts[0]!.expectName).toBe("hwc-w1-p2-ab12");
  expect(prompts[0]!.budgetMs).toBe(RESPONSE_BUDGET_MS - 17_000);
});

test("a slow retry stops before the next lookup and keeps the text", async () => {
  let clock = 0;
  let reads = 0;
  let refused = false;
  const { handoff, prompts } = setup({
    now: () => clock,
    onTargetChat: () => {
      reads += 1;
      // 最初の送り直しの照会で予算を使い切る。
      if (reads === 1) clock = RESPONSE_BUDGET_MS;
    },
    prompt: async () => {
      if (refused) return;
      refused = true;
      throw new HerdrError("agent_not_ready", "first screen");
    },
  });

  const baseline = await handoff.baseline("w1:p1", "w1:p2");
  expect(await handoff.send("w1:p2", baseline, "claude", "hwc-w1-p2-ab12")).toEqual({
    result: "skipped",
    reason: "rejected",
  });

  // 最初の送り直しは、照会の途中で予算を切らして「送らなかった」を返す。
  expect(await handoff.retry("w1:p2")).toEqual({ result: "skipped", reason: "slow" });
  expect(prompts).toHaveLength(0);

  // 預かりは残っているので、もう一度送り直せる。
  expect(await handoff.retry("w1:p2")).toEqual({ result: "sent" });
  expect(prompts).toHaveLength(1);
});

test("a retry of a pane with a conversation that cannot be read stops", async () => {
  const { handoff } = setup({ now: () => 0 });
  const store = createFakeStore(handoffState());
  store.setChatSource("w1:p1", { agent: "claude", sessionId: "session-a" });
  store.setChatSource("w1:p2", { agent: "claude", sessionId: TARGET_SESSION });
  const failing = createHandoff({
    store,
    panes: {
      directory: async ({ paneId }) => (paneId === "w1:p1" ? "/work/acme/src" : "/work/acme"),
      prompt: async () => {
        throw new HerdrError("agent_not_ready", "first screen");
      },
    },
    git: {
      readToplevel: async (path) => (path.startsWith("/work/acme") ? "/work/acme" : null),
      readWorkingTree: async () => ({ status: "", diffStat: null }),
    },
    chats: {
      claude: {
        snapshot: async (sessionId) => {
          if (sessionId === TARGET_SESSION) throw new ChatMissingError(TARGET_SESSION);
          return {
            ...emptyChat,
            messages: [{ id: "u1", role: "user", text: "続けて", at: 1 }],
          };
        },
      },
    },
    newSessions: { waiting: () => false },
  });

  expect(handoff).toBeDefined();
  const baseline = await failing.baseline("w1:p1", "w1:p2");
  expect(await failing.send("w1:p2", baseline, "claude", "hwc-w1-p2-ab12")).toEqual({
    result: "skipped",
    reason: "rejected",
  });
});
