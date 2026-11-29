import { expect, test } from "bun:test";
import type { ChatPending, ChatSnapshot } from "./chat/contract";
import type { AppState, PaneState } from "./herdr/state";
import { createFakeStore, createTestApp, emptyChat, pane, state } from "./app.test-helpers";

const ASK: Extract<ChatPending, { tool: "ask_question" }> = {
  kind: "question",
  toolUseId: "agy:1",
  tool: "ask_question",
  questions: [
    {
      question: "好きな色は？",
      header: null,
      multiSelect: false,
      options: [
        { label: "赤", description: null },
        { label: "青", description: null },
      ],
    },
  ],
};

const DIALOG = [
  "Question",
  "──────────",
  "Question 1/1: 好きな色は？",
  "",
  "> 1. 赤",
  "  2. 青",
  "  3. Write-in...",
  "",
  "  ↑/↓ Navigate · enter Select · esc Skip",
  "esc to cancel              auto · Gemini 4 Beam · low",
].join("\n");

const body = { toolUseId: "agy:1", answers: [{ question: "好きな色は？", labels: ["青"] }] };

function agyPane(overrides: Partial<PaneState> = {}): PaneState {
  // Herdr は 2 ページ目以降の質問を blocked にしない。ここでも blocked にはしない。
  return { ...pane, agent: "agy", agentStatus: "done", chat: true, ...overrides };
}

function fixture(
  options: { screen?: string; pending?: Array<ChatPending | undefined>; source?: boolean } = {},
) {
  const target = agyPane();
  const agentState: AppState = {
    ...state,
    workspaces: [
      {
        ...state.workspaces[0]!,
        tabs: [{ ...state.workspaces[0]!.tabs[0]!, panes: [target] }],
      },
    ],
  };
  const store = createFakeStore(agentState);
  if (options.source !== false) {
    store.setChatSource(target.id, { agent: "agy", sessionId: "session-1" });
  }
  const calls: string[] = [];
  let reads = 0;
  const script = options.pending ?? [ASK];
  const { app } = createTestApp({
    store,
    agy: {
      snapshot: async (): Promise<ChatSnapshot> => {
        // 質問を待っている間は pending を返し、キーが届いたあとは消える。
        const pending = script[Math.min(reads, script.length - 1)];
        reads += 1;
        return { ...emptyChat, ...(pending === undefined ? {} : { pending }) };
      },
    },
    panes: {
      read: async ({ paneId }) => ({
        paneId,
        text: options.screen ?? DIALOG,
        truncated: false,
        revision: 1,
      }),
      sendKeys: async ({ keys }) => {
        calls.push(`keys:${keys.join("+")}`);
      },
      send: async ({ text, submit }) => {
        calls.push(`send:${submit}:${text}`);
      },
    },
  });
  const post = (path: string, payload: unknown) =>
    app.request(`/api/panes/${target.id}/${path}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
    });
  const chat = async () =>
    (await app.request(`/api/panes/${target.id}/chat`)).json() as Promise<
      ChatSnapshot & { pending?: ChatPending }
    >;
  return { post, chat, calls };
}

test("an agy question is answered by operating its dialog, whatever Herdr's status says", async () => {
  const { post, calls } = fixture({ pending: [ASK, ASK, undefined] });

  const response = await post("answer-question", body);

  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ ok: true });
  // Esc も本文も送らない。選択肢を選ぶキーだけ。
  expect(calls).toEqual(["keys:down+enter"]);
});

test("an agy question that is not waiting is a conflict and sends nothing", async () => {
  const { post, calls } = fixture({ pending: [undefined] });

  const response = await post("answer-question", body);

  expect(response.status).toBe(409);
  expect(await response.json()).toEqual({ error: "not_waiting" });
  expect(calls).toEqual([]);
});

test("a dialog that has moved on is left to the terminal", async () => {
  const { post, calls } = fixture({ screen: DIALOG.replace("> 1. 赤", "  1. 赤") });

  const response = await post("answer-question", body);

  expect(response.status).toBe(409);
  expect(await response.json()).toEqual({ error: "dialog_changed" });
  expect(calls).toEqual([]);
});

test("the chat returns the question only while its dialog is on the terminal", async () => {
  const live = fixture();
  const gone = fixture({ screen: "> \n" });

  const waiting = await live.chat();
  const left = await gone.chat();

  expect(waiting.pending?.toolUseId).toBe("agy:1");
  expect(left.pending).toBeUndefined();
  // 待ちを落とした表示は別の中身なので、etag も変わる。
  expect(left.etag).not.toBe(waiting.etag);
});

test("a prompt typed while the dialog is open is refused, not submitted into the dialog", async () => {
  const { post, calls } = fixture();

  const response = await post("input", { text: "hello", submit: true });

  expect(response.status).toBe(409);
  expect(await response.json()).toEqual({ error: "confirmation_pending" });
  expect(calls).toEqual([]);
});

test("a prompt is sent when no dialog is on the terminal", async () => {
  const { post, calls } = fixture({ screen: "> \n" });

  const response = await post("input", { text: "hello", submit: true });

  expect(response.status).toBe(200);
  expect(calls).toEqual(["send:true:hello"]);
});
