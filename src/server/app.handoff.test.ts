import { expect, test } from "bun:test";
import type { ChatMessage, ChatSnapshot } from "./chat/contract";
import { ChatMissingError } from "./chat/errors";
import type { GitClient } from "./git";
import { HANDOFF_NOTE } from "./handoff-text";
import type { AgentStatus, AppState, PaneState } from "./herdr/state";
import { HerdrError } from "./herdr/socket";
import { createFakeStore, createTestApp, emptyChat, pane, state } from "./app.test-helpers";

// 引継ぎ元 w1:p1（会話を持つ Claude）と、分割したばかりのシェル w1:p2。
function handoffState(
  status: AgentStatus = "idle",
  agent: "claude" | "opencode" = "claude",
): AppState {
  const source: PaneState = { ...pane, agent, agentStatus: status, chat: true };
  const target: PaneState = { ...pane, id: "w1:p2", focused: false };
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

const conversation: ChatMessage[] = [
  { id: "u1", role: "user", text: "ログイン画面を直して", at: 1 },
  { id: "a1", role: "agent", text: "フォームを直しています", at: 2 },
  { id: "e1", role: "error", text: "usage limit reached", at: 3 },
];

type Setup = {
  agent?: "claude" | "opencode";
  status?: AgentStatus;
  directories?: Record<string, string>;
  toplevels?: Record<string, string | null>;
  messages?: ChatMessage[];
  // 新しいペインの会話。送り直しのときに読む。
  targetMessages?: ChatMessage[];
  targetSnapshot?: () => Promise<ChatSnapshot>;
  targetForgetMissing?: (sessionId: string) => void;
  snapshot?: () => Promise<ChatSnapshot>;
  prompt?: (options: {
    paneId: string;
    text: string;
    expectName: string;
    budgetMs?: number;
  }) => Promise<void>;
  // agent.start の間に起きたことを写す。
  duringStart?: (store: ReturnType<typeof createFakeStore>) => void;
  duringGit?: () => Promise<void>;
  // ディレクトリを読むたびに呼ぶ。送信直前の再取得で会話が変わる状況を作る。
  onDirectory?: (paneId: string) => void;
  // 指定した toplevel の読み取りを、返した Promise が解決するまで待たせる。
  readToplevelGate?: (path: string) => Promise<void> | null;
  startFails?: boolean;
};

function setup(options: Setup = {}) {
  const agent = options.agent ?? "claude";
  const store = createFakeStore(handoffState(options.status, agent));
  store.setChatSource("w1:p1", { agent, sessionId: "session-a" });
  const calls: string[] = [];
  const prompts: Array<{
    paneId: string;
    text: string;
    expectName: string;
    budgetMs?: number;
  }> = [];
  const directories = { "w1:p1": "/work/acme/src", "w1:p2": "/work/acme", ...options.directories };
  const defaults: Record<string, string> = {
    "/work/acme/src": "/work/acme",
    "/work/acme": "/work/acme",
  };
  // テストが起動の途中で差し替えられるよう、読むたびに引く。
  const toplevelOf = (path: string) =>
    options.toplevels !== undefined && path in options.toplevels
      ? options.toplevels[path]
      : defaults[path];
  const git: GitClient = {
    read: async () => null,
    readRepo: async () => null,
    invalidate: () => {},
    fetch: async () => {},
    pull: async () => {},
    switchToDefaultBranch: async () => ({ ok: true }),
    readToplevel: async (path) => {
      const wait = options.readToplevelGate?.(path);
      if (wait !== null && wait !== undefined) await wait;
      return toplevelOf(path) ?? null;
    },
    readWorkingTree: async (toplevel) => {
      calls.push(`git:${toplevel}`);
      await options.duringGit?.();
      return { status: " M src/login.ts\n", diffStat: " src/login.ts | 4 ++--\n" };
    },
  };
  const { app } = createTestApp({
    store,
    git,
    [agent]: {
      snapshot:
        options.snapshot ??
        (async () => ({ ...emptyChat, messages: options.messages ?? conversation })),
    },
    // 送信先は codex。送り直しで、新しいペインの会話が空かを読む。
    codex: {
      forgetMissing: options.targetForgetMissing,
      snapshot:
        options.targetSnapshot ??
        (async () => ({ ...emptyChat, messages: options.targetMessages ?? [] })),
    },
    panes: {
      directory: async ({ paneId }) => {
        options.onDirectory?.(paneId);
        return directories[paneId as keyof typeof directories] ?? "/";
      },
      startAgent: async () => {
        calls.push("start");
        options.duringStart?.(store);
        if (options.startFails) throw new HerdrError("agent_spawn_failed", "codex");
      },
      prompt: async (input) => {
        calls.push("prompt");
        prompts.push(input);
        await options.prompt?.(input);
      },
      send: async () => {
        calls.push("send");
      },
    },
  });
  const start = (body: Record<string, unknown> = { handoffFrom: "w1:p1" }) =>
    app.request("/api/panes/w1:p2/agent", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ agent: "codex", waitForShell: true, ...body }),
    });
  const input = (text: string) =>
    app.request("/api/panes/w1:p1/input", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text, submit: true }),
    });
  const chat = () => app.request("/api/panes/w1:p1/chat");
  const inputToTarget = (text: string) =>
    app.request("/api/panes/w1:p2/input", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text, submit: true }),
    });
  const retry = () =>
    app.request("/api/panes/w1:p2/retry-handoff", {
      method: "POST",
      headers: { "content-type": "application/json" },
    });
  return { store, dirs: directories, calls, prompts, start, input, inputToTarget, chat, retry };
}

test("the handoff is sent once to the new agent after it starts", async () => {
  const { calls, prompts, start } = setup();

  const response = await start();

  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ ok: true, handoff: { result: "sent" } });
  expect(calls).toEqual(["start", "git:/work/acme", "prompt"]);
  expect(prompts).toHaveLength(1);
  const { paneId, text, expectName, budgetMs } = prompts[0]!;
  expect(paneId).toBe("w1:p2");
  // 起動に使った名前の相手にだけ送る。
  expect(expectName).toMatch(/^hwc-w1-p2(-[0-9a-z]{4})?$/);
  // 応答の予算（30 秒）の内側で、起動待ちを残している。
  expect(budgetMs).toBeGreaterThan(0);
  expect(budgetMs).toBeLessThanOrEqual(30_000);
  expect(text.startsWith(HANDOFF_NOTE)).toBe(true);
  expect(text).toContain(" M src/login.ts");
  expect(text).toContain(" src/login.ts | 4 ++--");
  expect(text).toContain("ログイン画面を直して");
  expect(text).toContain("フォームを直しています");
  expect(text).not.toContain("usage limit reached");
});

test("a start without a handoff source behaves as before", async () => {
  const { calls, start } = setup();

  const response = await start({});

  expect(await response.json()).toEqual({ ok: true });
  expect(calls).toEqual(["start"]);
});

test("a failed start reports the start failure and sends nothing", async () => {
  const { calls, start } = setup({ startFails: true });

  const response = await start();

  expect(response.status).toBe(502);
  expect(await response.json()).toEqual({ error: "agent_start_failed" });
  expect(calls).toEqual(["start"]);
});

test.each<[string, Setup, string]>([
  ["the source is outside git", { toplevels: { "/work/acme/src": null } }, "not_git"],
  [
    "the new pane opened in another checkout",
    {
      directories: { "w1:p2": "/work/acme-feat" },
      toplevels: { "/work/acme-feat": "/work/acme-feat" },
    },
    "different_checkout",
  ],
  [
    "the new pane is outside git",
    { toplevels: { "/work/acme": null, "/work/acme/src": "/work/acme" } },
    "not_git",
  ],
  ["the source is still working", { status: "working" }, "source_working"],
  [
    "the conversation cannot be read",
    {
      snapshot: async () => {
        throw new Error("transcript missing");
      },
    },
    "unreadable",
  ],
  [
    "the conversation has nothing to hand over",
    { messages: [{ id: "e1", role: "error", text: "usage limit reached", at: 1 }] },
    "empty_chat",
  ],
  [
    "the source started working while the agent launched",
    {
      duringStart: (store) => store.push(handoffState("working"), true),
    },
    "changed",
  ],
  [
    "the source moved to another session while the agent launched",
    {
      duringStart: (store) =>
        store.setChatSource("w1:p1", { agent: "claude", sessionId: "session-b" }),
    },
    "changed",
  ],
])("nothing is sent when %s", async (_name, options, reason) => {
  const { calls, start } = setup(options);

  const response = await start();

  expect(response.status).toBe(200);
  const body = (await response.json()) as { handoff: unknown };
  expect(body.handoff).toEqual({ result: "skipped", reason });
  expect(calls).toContain("start");
  expect(calls).not.toContain("prompt");
  expect(calls).not.toContain("send");
});

test("a source that changed checkout before the send is not handed over", async () => {
  const toplevels: Record<string, string> = {
    "/work/acme/src": "/work/acme",
    "/work/acme": "/work/acme",
  };
  const { calls, start } = setup({
    toplevels,
    duringStart: () => {
      // 起動を待つ間に、引継ぎ元のシェルが別のチェックアウトへ移った。新しいペインは元のまま。
      toplevels["/work/acme/src"] = "/work/other";
    },
  });

  const response = await start();

  expect(await response.json()).toEqual({
    ok: true,
    handoff: { result: "skipped", reason: "changed" },
  });
  expect(calls).not.toContain("prompt");
});

test("the new pane that moved to another checkout while the text was built is not handed over", async () => {
  const toplevels: Record<string, string> = { "/work/acme": "/work/acme" };
  const { calls, start } = setup({
    toplevels,
    snapshot: async () => {
      // 会話を読む間に、新しいペインのシェルが別のチェックアウトへ移った。
      toplevels["/work/acme"] = "/work/other";
      return { ...emptyChat, messages: conversation };
    },
  });

  expect(await (await start()).json()).toEqual({
    ok: true,
    handoff: { result: "skipped", reason: "changed" },
  });
  expect(calls).not.toContain("prompt");
});

test("the old conversation is not handed over after /new, before the new session is reported", async () => {
  const { calls, start, input } = setup({ agent: "opencode" });
  expect((await input("/new")).status).toBe(200);

  expect(await (await start()).json()).toEqual({
    ok: true,
    handoff: { result: "skipped", reason: "empty_chat" },
  });
  expect(calls).not.toContain("prompt");
});

test("a /new in the source while the working tree is read stops the handoff", async () => {
  let current: ReturnType<typeof setup> | null = null;
  const handoff = setup({
    agent: "opencode",
    duringGit: async () => void (await current!.input("/new")),
  });
  current = handoff;

  expect(await (await handoff.start()).json()).toEqual({
    ok: true,
    handoff: { result: "skipped", reason: "changed" },
  });
  expect(handoff.calls).not.toContain("prompt");
});

test("a handoff that read an older session keeps the /new wait of the current one", async () => {
  let current: ReturnType<typeof setup> | null = null;
  const handoff = setup({
    agent: "opencode",
    snapshot: async () => {
      // 旧セッションを読む間に、同じペインが新しいセッションへ移り、そこでも /new が通った。
      current!.store.setChatSource("w1:p1", { agent: "opencode", sessionId: "session-b" });
      await current!.input("/new");
      return { ...emptyChat, messages: conversation };
    },
  });
  current = handoff;

  expect(await (await handoff.start()).json()).toEqual({
    ok: true,
    handoff: { result: "skipped", reason: "changed" },
  });
  expect(await (await handoff.chat()).json()).toMatchObject({ messages: [] });
});

test("a source without a conversation is not handed over", async () => {
  const { store, calls, start } = setup();
  store.setChatSource("w1:p1", null);

  expect(await (await start()).json()).toEqual({
    ok: true,
    handoff: { result: "skipped", reason: "no_chat" },
  });
  expect(calls).toEqual(["start"]);
});

test("the source cannot be the new pane itself", async () => {
  const { calls, start } = setup();

  const response = await start({ handoffFrom: "w1:p2" });

  expect(await response.json()).toEqual({
    ok: true,
    handoff: { result: "skipped", reason: "same_pane" },
  });
  expect(calls).toEqual(["start"]);
});

test("a refusal from the new agent is reported once and never falls back to plain input", async () => {
  const { calls, start } = setup({
    prompt: async () => {
      throw new HerdrError("agent_not_ready", "first screen");
    },
  });

  const response = await start();

  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({
    ok: true,
    handoff: { result: "skipped", reason: "rejected" },
  });
  expect(calls.filter((call) => call === "prompt")).toHaveLength(1);
  expect(calls).not.toContain("send");
});

test("a handoff whose new pane got another agent is not sent and not kept", async () => {
  const { calls, start, retry } = setup({
    prompt: async () => {
      throw new HerdrError("agent_changed", "pane w1:p2 has another agent");
    },
  });

  const response = await start();

  expect(await response.json()).toEqual({
    ok: true,
    handoff: { result: "skipped", reason: "changed" },
  });
  // 相手が変わった本文は、送り直せる預かりとして残さない。
  expect(await (await retry()).json()).toEqual({
    ok: true,
    handoff: { result: "skipped", reason: "no_pending" },
  });
  expect(calls.filter((call) => call === "prompt")).toHaveLength(1);
  expect(calls).not.toContain("send");
});

test("an unknown outcome is reported as unknown and not retried", async () => {
  const { calls, start } = setup({
    prompt: async () => {
      throw new Error("agent.prompt: timed out after 8000ms");
    },
  });

  const response = await start();

  expect(await response.json()).toEqual({ ok: true, handoff: { result: "unknown" } });
  expect(calls.filter((call) => call === "prompt")).toHaveLength(1);
  expect(calls).not.toContain("send");
});

// 起動が終わったばかりの新しいペイン。会話はまだ空。
function startedTarget(change: Partial<PaneState> = {}): AppState {
  const base = handoffState();
  const tab = base.workspaces[0]!.tabs[0]!;
  const panes = tab.panes.map((item) =>
    item.id === "w1:p2" ? { ...item, agent: "codex" as const, chat: true, ...change } : item,
  );
  return {
    ...base,
    workspaces: [{ ...base.workspaces[0]!, tabs: [{ ...tab, panes }] }],
  };
}

// 断られたあと、新しいペインが起動のときのまま（会話は空）なら、同じ本文を送り直せる。
test("a refused handoff is sent again by hand, with the same text", async () => {
  let refused = true;
  const { store, calls, prompts, start, retry } = setup({
    prompt: async () => {
      if (!refused) return;
      refused = false;
      throw new HerdrError("agent_not_ready", "first screen");
    },
  });

  store.setChatSource("w1:p2", { agent: "codex", sessionId: "session-b" });
  expect(await (await start()).json()).toEqual({
    ok: true,
    handoff: { result: "skipped", reason: "rejected" },
  });
  store.push(startedTarget(), true);

  const response = await retry();

  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ ok: true, handoff: { result: "sent" } });
  expect(prompts).toHaveLength(2);
  // 本文は同じ。起動待ちの予算は要求ごとに測り直すので、そこだけは違い得る。
  expect({ paneId: prompts[1]!.paneId, text: prompts[1]!.text }).toEqual({
    paneId: prompts[0]!.paneId,
    text: prompts[0]!.text,
  });
  expect(calls.filter((call) => call === "prompt")).toHaveLength(2);
  expect(calls).not.toContain("send");
});

test("a refused handoff is dropped once the new pane got another agent", async () => {
  let refused = true;
  const { store, prompts, start, retry } = setup({
    prompt: async () => {
      if (!refused) throw new HerdrError("agent_changed", "pane w1:p2 has another agent");
      refused = false;
      throw new HerdrError("agent_not_ready", "first screen");
    },
  });

  store.setChatSource("w1:p2", { agent: "codex", sessionId: "session-b" });
  expect(await (await start()).json()).toEqual({
    ok: true,
    handoff: { result: "skipped", reason: "rejected" },
  });
  store.push(startedTarget(), true);

  expect(await (await retry()).json()).toEqual({
    ok: true,
    handoff: { result: "skipped", reason: "changed" },
  });
  // 送り先が入れ替わったら、もう一度送れる預かりには戻さない。
  expect(await (await retry()).json()).toEqual({
    ok: true,
    handoff: { result: "skipped", reason: "no_pending" },
  });
  expect(prompts).toHaveLength(2);
});

test("the handoff is not sent again once the new pane has its own conversation", async () => {
  const { store, prompts, start, retry } = setup({
    prompt: async () => {
      throw new HerdrError("agent_not_ready", "first screen");
    },
    targetMessages: [{ id: "u1", role: "user", text: "こんにちは", at: 1 }],
  });
  store.setChatSource("w1:p2", { agent: "codex", sessionId: "session-b" });
  await start();
  store.push(startedTarget(), true);

  expect(await (await retry()).json()).toEqual({
    ok: true,
    handoff: { result: "skipped", reason: "changed" },
  });
  expect(prompts).toHaveLength(1);
});

test("the pending handoff is dropped once another agent takes the new pane", async () => {
  const { store, prompts, start, retry } = setup({
    prompt: async () => {
      throw new HerdrError("agent_not_ready", "first screen");
    },
  });
  await start();
  store.push(startedTarget(), true);
  store.push(startedTarget({ agent: "pi" }), true);

  expect(await (await retry()).json()).toEqual({
    ok: true,
    handoff: { result: "skipped", reason: "no_pending" },
  });
  expect(prompts).toHaveLength(1);
});

test("the pending handoff is dropped once the new pane returns to a shell", async () => {
  const { store, prompts, start, retry } = setup({
    prompt: async () => {
      throw new HerdrError("agent_not_ready", "first screen");
    },
  });
  await start();
  store.push(startedTarget(), true);
  store.setChatSource("w1:p2", { agent: "codex", sessionId: "session-b" });
  store.push(startedTarget({ agent: null, agentStatus: "unknown", chat: false }), true);
  // 同じ種別で起動し直されても、拒否した起動の本文は送らない。
  store.push(startedTarget(), true);
  store.setChatSource("w1:p2", { agent: "codex", sessionId: "session-b" });

  expect(await (await retry()).json()).toEqual({
    ok: true,
    handoff: { result: "skipped", reason: "no_pending" },
  });
  expect(prompts).toHaveLength(1);
});

test("a new session in the new pane stops the retry", async () => {
  const { store, prompts, start, retry } = setup({
    prompt: async () => {
      throw new HerdrError("agent_not_ready", "first screen");
    },
  });
  store.setChatSource("w1:p2", { agent: "codex", sessionId: "session-b" });
  await start();
  store.push(startedTarget(), true);
  store.setChatSource("w1:p2", { agent: "codex", sessionId: "session-c" });
  store.push(startedTarget(), true);

  expect(await (await retry()).json()).toEqual({
    ok: true,
    handoff: { result: "skipped", reason: "changed" },
  });
  expect(prompts).toHaveLength(1);
});

test("a session that appears in the new pane after the refusal stops the retry", async () => {
  const { store, prompts, start, retry } = setup({
    prompt: async () => {
      throw new HerdrError("agent_not_ready", "first screen");
    },
  });
  await start();
  store.push(startedTarget(), true);
  store.setChatSource("w1:p2", { agent: "codex", sessionId: "session-b" });

  expect(await (await retry()).json()).toEqual({
    ok: true,
    handoff: { result: "skipped", reason: "changed" },
  });
  expect(prompts).toHaveLength(1);
});

test("a conversation that changed while the retry re-read the pane stops the send", async () => {
  let armed = false;
  const { store, prompts, start, retry } = setup({
    prompt: async () => {
      throw new HerdrError("agent_not_ready", "first screen");
    },
    onDirectory: (paneId) => {
      // 送信直前の show-toplevel の読み取りで、送り先の会話 ID が変わったことを観測する。
      if (armed && paneId === "w1:p2") {
        store.setChatSource("w1:p2", { agent: "codex", sessionId: "session-b" });
      }
    },
  });
  await start();
  store.push(startedTarget(), true);
  armed = true;

  expect(await (await retry()).json()).toEqual({
    ok: true,
    handoff: { result: "skipped", reason: "changed" },
  });
  expect(prompts).toHaveLength(1);
});

test("an old retry does not take the pending text of a newer launch", async () => {
  let sourceText = "A の依頼";
  let armed = false;
  let release: (() => void) | null = null;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const firstRetry = { done: false };
  const { store, prompts, start, retry } = setup({
    snapshot: async () => ({
      ...emptyChat,
      messages: [{ id: "u1", role: "user", text: sourceText, at: 1 }],
    }),
    prompt: async () => {
      if (prompts.length === 1 || prompts.length === 2) {
        throw new HerdrError("agent_not_ready", "first screen");
      }
    },
    readToplevelGate: (path) => {
      if (!armed || path !== "/work/acme") return null;
      armed = false;
      firstRetry.done = true;
      return gate;
    },
  });
  await start();
  store.push(startedTarget(), true);
  store.setChatSource("w1:p2", null);

  // A の再送を、送り先の show-toplevel を読むところで止める。
  armed = true;
  const oldRetry = retry();
  while (!firstRetry.done) await Bun.sleep(5);

  // その間に A の起動が終わり、同じペインで引継ぎ付きの起動 B が拒否される。
  store.push(startedTarget({ agent: null, agentStatus: "unknown", chat: false }), true);
  sourceText = "B の依頼";
  const launched = await start();
  expect(await launched.json()).toEqual({
    ok: true,
    handoff: { result: "skipped", reason: "rejected" },
  });
  store.push(startedTarget(), true);
  store.setChatSource("w1:p2", null);

  release!();
  expect(await (await oldRetry).json()).toEqual({
    ok: true,
    handoff: { result: "skipped", reason: "no_pending" },
  });

  // 残っているのは B の預かり。A の本文は送られない。
  expect(await (await retry()).json()).toEqual({ ok: true, handoff: { result: "sent" } });
  expect(prompts).toHaveLength(3);
  expect(prompts[2]?.text).toContain("B の依頼");
  expect(prompts[2]?.text).not.toContain("A の依頼");
});

test("a late refusal from an older retry does not clear a newer send", async () => {
  let sourceText = "A の依頼";
  let releaseA: (() => void) | null = null;
  let releaseB: (() => void) | null = null;
  const { store, prompts, start, retry } = setup({
    snapshot: async () => ({
      ...emptyChat,
      messages: [{ id: "u1", role: "user", text: sourceText, at: 1 }],
    }),
    prompt: async () => {
      const call = prompts.length;
      if (call === 1 || call === 3) throw new HerdrError("agent_not_ready", "first screen");
      if (call === 2) {
        await new Promise<void>((resolve) => {
          releaseA = resolve;
        });
      }
      if (call === 4) {
        await new Promise<void>((resolve) => {
          releaseB = resolve;
        });
      }
      if (call <= 4) throw new HerdrError("agent_not_ready", "refused");
    },
  });
  store.setChatSource("w1:p2", { agent: "codex", sessionId: "session-b" });
  await start();
  store.push(startedTarget(), true);

  const oldRetry = retry();
  while (prompts.length < 2) await Bun.sleep(5);
  // A の応答待ちに、ペインがシェルへ戻って起動 B が拒否される。
  store.push(startedTarget({ agent: null, agentStatus: "unknown", chat: false }), true);
  sourceText = "B の依頼";
  await start();
  store.push(startedTarget(), true);

  const newRetry = retry();
  while (prompts.length < 4) await Bun.sleep(5);

  releaseA!();
  expect(await (await oldRetry).json()).toEqual({
    ok: true,
    handoff: { result: "skipped", reason: "rejected" },
  });
  releaseB!();
  expect(await (await newRetry).json()).toEqual({
    ok: true,
    handoff: { result: "skipped", reason: "rejected" },
  });

  // B の預かりは残っている。A の後処理が消していない。
  expect(await (await retry()).json()).toEqual({ ok: true, handoff: { result: "sent" } });
  expect(prompts[4]?.text).toContain("B の依頼");
  expect(prompts[4]?.text).not.toContain("A の依頼");
});

test("the new pane that starts working while the retry reads the conversation is not sent again", async () => {
  let markWorking: (() => void) | null = null;
  const { store, prompts, start, retry } = setup({
    prompt: async () => {
      throw new HerdrError("agent_not_ready", "first screen");
    },
    targetSnapshot: async () => {
      markWorking?.();
      return { ...emptyChat, messages: [] };
    },
  });
  store.setChatSource("w1:p2", { agent: "codex", sessionId: "session-b" });
  await start();
  store.push(startedTarget(), true);
  markWorking = () => store.push(startedTarget({ agentStatus: "working" }), true);

  expect(await (await retry()).json()).toEqual({
    ok: true,
    handoff: { result: "skipped", reason: "changed" },
  });
  expect(prompts).toHaveLength(1);
});

test("a stale missing cache does not make an answered conversation look empty", async () => {
  let stale = true;
  const { store, prompts, start, retry } = setup({
    prompt: async () => {
      throw new HerdrError("agent_not_ready", "first screen");
    },
    targetForgetMissing: () => {
      stale = false;
    },
    targetSnapshot: async () => {
      if (stale) throw new ChatMissingError("claude session was not found");
      return {
        ...emptyChat,
        messages: [{ id: "u1", role: "user", text: "TUI で入力", at: 1 }],
      };
    },
  });
  store.setChatSource("w1:p2", { agent: "codex", sessionId: "session-b" });
  await start();
  store.push(startedTarget(), true);

  expect(await (await retry()).json()).toEqual({
    ok: true,
    handoff: { result: "skipped", reason: "changed" },
  });
  expect(prompts).toHaveLength(1);
});

test("a late refusal does not restore the text after the pane restarted", async () => {
  let release: (() => void) | null = null;
  const { store, prompts, start, retry } = setup({
    prompt: async () => {
      if (prompts.length === 1) throw new HerdrError("agent_not_ready", "first screen");
      await new Promise<void>((resolve) => {
        release = resolve;
      });
      throw new HerdrError("agent_not_ready", "restarted");
    },
  });
  store.setChatSource("w1:p2", { agent: "codex", sessionId: "session-b" });
  await start();
  store.push(startedTarget(), true);

  const attempt = retry();
  while (prompts.length < 2) await Bun.sleep(5);
  // 送信の応答待ちに、エージェントが終わって同じ種別で起動し直される。
  store.push(startedTarget({ agent: null, agentStatus: "unknown", chat: false }), true);
  store.push(startedTarget(), true);
  store.setChatSource("w1:p2", { agent: "codex", sessionId: "session-b" });

  release!();
  expect(await (await attempt).json()).toEqual({
    ok: true,
    handoff: { result: "skipped", reason: "rejected" },
  });
  expect(await (await retry()).json()).toEqual({
    ok: true,
    handoff: { result: "skipped", reason: "no_pending" },
  });
  expect(prompts).toHaveLength(2);
});

test("a late refusal does not restore the text after a manual input", async () => {
  let release: (() => void) | null = null;
  const { store, prompts, start, inputToTarget, retry } = setup({
    prompt: async () => {
      if (prompts.length === 1) throw new HerdrError("agent_not_ready", "first screen");
      await new Promise<void>((resolve) => {
        release = resolve;
      });
      throw new HerdrError("agent_not_ready", "input arrived");
    },
  });
  store.setChatSource("w1:p2", { agent: "codex", sessionId: "session-b" });
  await start();
  store.push(startedTarget(), true);

  const attempt = retry();
  while (prompts.length < 2) await Bun.sleep(5);
  expect((await inputToTarget("手で送る")).status).toBe(200);

  release!();
  expect(await (await attempt).json()).toEqual({
    ok: true,
    handoff: { result: "skipped", reason: "rejected" },
  });
  expect(await (await retry()).json()).toEqual({
    ok: true,
    handoff: { result: "skipped", reason: "no_pending" },
  });
  expect(prompts).toHaveLength(2);
});

test("overlapping retries send the text only once", async () => {
  let release: (() => void) | null = null;
  const { store, prompts, start, retry } = setup({
    prompt: async () => {
      if (prompts.length === 1) throw new HerdrError("agent_not_ready", "first screen");
      await new Promise<void>((resolve) => {
        release = resolve;
      });
    },
  });
  store.setChatSource("w1:p2", { agent: "codex", sessionId: "session-b" });
  await start();
  store.push(startedTarget(), true);

  const first = retry();
  while (prompts.length < 2) await Bun.sleep(5);
  const second = await retry();

  expect(await second.json()).toEqual({
    ok: true,
    handoff: { result: "skipped", reason: "no_pending" },
  });
  release!();
  expect(await (await first).json()).toEqual({ ok: true, handoff: { result: "sent" } });
  expect(prompts).toHaveLength(2);
});

test("a new pane that moved to another checkout before the retry is not sent again", async () => {
  const { dirs, store, prompts, start, retry } = setup({
    prompt: async () => {
      throw new HerdrError("agent_not_ready", "first screen");
    },
    toplevels: {
      "/work/acme/src": "/work/acme",
      "/work/acme": "/work/acme",
      "/work/other": "/work/other",
    },
  });
  store.setChatSource("w1:p2", { agent: "codex", sessionId: "session-b" });
  await start();
  store.push(startedTarget(), true);
  dirs["w1:p2"] = "/work/other";

  expect(await (await retry()).json()).toEqual({
    ok: true,
    handoff: { result: "skipped", reason: "different_checkout" },
  });
  expect(prompts).toHaveLength(1);
});

test("the source that started working after the refusal is not handed over again", async () => {
  const { store, prompts, start, retry } = setup({
    prompt: async () => {
      throw new HerdrError("agent_not_ready", "first screen");
    },
  });
  store.setChatSource("w1:p2", { agent: "codex", sessionId: "session-b" });
  await start();
  store.push(startedTarget(), true);
  const state = store.get()!;
  const tab = state.workspaces[0]!.tabs[0]!;
  store.push(
    {
      ...state,
      workspaces: [
        {
          ...state.workspaces[0]!,
          tabs: [
            {
              ...tab,
              panes: tab.panes.map((item) =>
                item.id === "w1:p1" ? { ...item, agentStatus: "working" } : item,
              ),
            },
          ],
        },
      ],
    },
    true,
  );

  expect(await (await retry()).json()).toEqual({
    ok: true,
    handoff: { result: "skipped", reason: "changed" },
  });
  expect(prompts).toHaveLength(1);
});

test("the source that moved to another session after the refusal is not handed over again", async () => {
  const { store, prompts, start, retry } = setup({
    prompt: async () => {
      throw new HerdrError("agent_not_ready", "first screen");
    },
  });
  store.setChatSource("w1:p2", { agent: "codex", sessionId: "session-b" });
  await start();
  store.push(startedTarget(), true);
  store.setChatSource("w1:p1", { agent: "claude", sessionId: "session-b" });

  expect(await (await retry()).json()).toEqual({
    ok: true,
    handoff: { result: "skipped", reason: "changed" },
  });
  expect(prompts).toHaveLength(1);
});

test("a manual input to the new pane stops the retry before the conversation catches up", async () => {
  const { store, prompts, start, inputToTarget, retry } = setup({
    prompt: async () => {
      throw new HerdrError("agent_not_ready", "first screen");
    },
  });
  await start();
  store.push(startedTarget(), true);
  store.setChatSource("w1:p2", { agent: "codex", sessionId: "session-b" });

  expect((await inputToTarget("手で送る")).status).toBe(200);
  expect(await (await retry()).json()).toEqual({
    ok: true,
    handoff: { result: "skipped", reason: "no_pending" },
  });
  expect(prompts).toHaveLength(1);
});

test("a session that has no transcript yet counts as an empty conversation", async () => {
  const { store, prompts, start, retry } = setup({
    prompt: async (input) => {
      if (prompts.length === 1) throw new HerdrError("agent_not_ready", "first screen");
      void input;
    },
    targetSnapshot: async () => {
      throw new ChatMissingError("claude session was not found");
    },
  });
  store.setChatSource("w1:p2", { agent: "codex", sessionId: "session-b" });
  await start();
  store.push(startedTarget(), true);

  expect(await (await retry()).json()).toEqual({ ok: true, handoff: { result: "sent" } });
  expect(prompts).toHaveLength(2);
});

test("the handoff is not sent again while the new agent is working", async () => {
  const { store, prompts, start, retry } = setup({
    prompt: async () => {
      throw new HerdrError("agent_not_ready", "first screen");
    },
  });
  await start();
  store.push(startedTarget({ agentStatus: "working" }), true);
  store.setChatSource("w1:p2", { agent: "codex", sessionId: "session-b" });

  expect(await (await retry()).json()).toEqual({
    ok: true,
    handoff: { result: "skipped", reason: "changed" },
  });
  expect(prompts).toHaveLength(1);
});

test("a retry without a refused handoff says there is nothing left", async () => {
  const { prompts, retry } = setup();

  expect(await (await retry()).json()).toEqual({
    ok: true,
    handoff: { result: "skipped", reason: "no_pending" },
  });
  expect(prompts).toHaveLength(0);
});

test("a sent handoff leaves nothing to retry", async () => {
  const { store, start, retry } = setup();
  expect(await (await start()).json()).toEqual({ ok: true, handoff: { result: "sent" } });
  store.push(startedTarget(), true);
  store.setChatSource("w1:p2", { agent: "codex", sessionId: "session-b" });

  expect(await (await retry()).json()).toEqual({
    ok: true,
    handoff: { result: "skipped", reason: "no_pending" },
  });
});

test("an unknown retry is reported as unknown and not sent again", async () => {
  let refused = true;
  const { store, prompts, start, retry } = setup({
    prompt: async () => {
      if (refused) {
        refused = false;
        throw new HerdrError("agent_not_ready", "first screen");
      }
      throw new Error("agent.prompt: timed out after 8000ms");
    },
  });
  store.setChatSource("w1:p2", { agent: "codex", sessionId: "session-b" });
  await start();
  store.push(startedTarget(), true);

  expect(await (await retry()).json()).toEqual({ ok: true, handoff: { result: "unknown" } });
  expect(await (await retry()).json()).toEqual({
    ok: true,
    handoff: { result: "skipped", reason: "no_pending" },
  });
  expect(prompts).toHaveLength(2);
});

test("a conversation that cannot be read stops the retry", async () => {
  const { store, prompts, start, retry } = setup({
    prompt: async () => {
      throw new HerdrError("agent_not_ready", "first screen");
    },
    targetSnapshot: async () => {
      throw new Error("transcript missing");
    },
  });
  store.setChatSource("w1:p2", { agent: "codex", sessionId: "session-b" });
  await start();
  store.push(startedTarget(), true);

  expect(await (await retry()).json()).toEqual({
    ok: true,
    handoff: { result: "skipped", reason: "unreadable" },
  });
  expect(prompts).toHaveLength(1);
});
