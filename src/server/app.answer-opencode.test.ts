import { expect, test } from "bun:test";
import type { AnswerRequest } from "../shared/answer";
import type { ChatSnapshot, QuestionReply } from "./chat/contract";
import type { AppState, PaneState } from "./herdr/state";
import { createFakeStore, createTestApp, emptyChat, pane, state } from "./app.test-helpers";

const body: AnswerRequest = {
  toolUseId: "frm_1",
  answers: [{ question: "どれにしますか?", labels: ["青"] }],
};

function opencodePane(overrides: Partial<PaneState> = {}): PaneState {
  return { ...pane, agent: "opencode", agentStatus: "blocked", chat: true, ...overrides };
}

function fixture(
  options: { reply?: QuestionReply | Error; source?: boolean; pane?: Partial<PaneState> } = {},
) {
  const target = opencodePane(options.pane);
  const opencodeState: AppState = {
    ...state,
    workspaces: [
      {
        ...state.workspaces[0]!,
        tabs: [{ ...state.workspaces[0]!.tabs[0]!, panes: [target] }],
      },
    ],
  };
  const store = createFakeStore(opencodeState);
  if (options.source !== false) {
    store.setChatSource(target.id, { agent: "opencode", sessionId: "ses_1" });
  }
  const replies: AnswerRequest[] = [];
  const terminal: string[] = [];
  const { app } = createTestApp({
    store,
    opencode: {
      snapshot: async (): Promise<ChatSnapshot> => emptyChat,
      answerQuestion: async (sessionId, asked) => {
        replies.push(asked);
        expect(sessionId).toBe("ses_1");
        const reply = options.reply ?? "answered";
        if (reply instanceof Error) throw reply;
        return reply;
      },
    },
    panes: {
      send: async ({ text }) => {
        terminal.push(`send:${text}`);
      },
      sendKeys: async ({ keys }) => {
        terminal.push(`keys:${keys.join("+")}`);
      },
    },
  });
  const post = (payload: unknown) =>
    app.request(`/api/panes/${target.id}/answer-question`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
    });
  return { post, replies, terminal };
}

test("an OpenCode question is answered through the service and nothing reaches the terminal", async () => {
  const { post, replies, terminal } = fixture();

  const response = await post(body);

  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ ok: true });
  expect(replies).toEqual([body]);
  expect(terminal).toEqual([]);
});

// 待ちかどうかはサービスの form が正。Herdr の状態の更新が遅れても答えられる。
test("an OpenCode question can be answered whatever Herdr's status says", async () => {
  const { post, replies } = fixture({ pane: { agentStatus: "idle" } });

  const response = await post(body);

  expect(response.status).toBe(200);
  expect(replies).toHaveLength(1);
});

test("a question that is no longer pending is a conflict", async () => {
  const { post } = fixture({ reply: "not_waiting" });

  const response = await post(body);

  expect(response.status).toBe(409);
  expect(await response.json()).toEqual({ error: "not_waiting" });
});

test("an answer that does not fit the question is a bad request", async () => {
  const { post } = fixture({ reply: "invalid_answer" });

  const response = await post(body);

  expect(response.status).toBe(400);
  expect(await response.json()).toEqual({ error: "invalid_answer" });
});

test("a service that cannot be reached is a bad gateway", async () => {
  const { post, terminal } = fixture({ reply: new Error("down") });

  const response = await post(body);

  expect(response.status).toBe(502);
  expect(await response.json()).toEqual({ error: "reply_failed" });
  expect(terminal).toEqual([]);
});

test("a pane without an OpenCode conversation has nothing to answer", async () => {
  const { post, replies } = fixture({ source: false });

  const response = await post(body);

  expect(response.status).toBe(409);
  expect(await response.json()).toEqual({ error: "not_waiting" });
  expect(replies).toEqual([]);
});
