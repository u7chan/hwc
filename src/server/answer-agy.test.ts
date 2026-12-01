import { expect, test } from "bun:test";
import { createAgyAnswerer } from "./answer-agy";
import type { ChatPending, ChatSnapshot } from "./chat/contract";
import { MAX_TEXT_BYTES } from "./herdr/panes";

const PANE = "w1:p1";
const SESSION = "session-1";

const ask = (toolUseId: string): Extract<ChatPending, { tool: "ask_question" }> => ({
  kind: "question",
  toolUseId,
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
    {
      question: "好きな動物は？",
      header: null,
      multiSelect: true,
      options: [
        { label: "犬", description: null },
        { label: "猫", description: null },
      ],
    },
  ],
});

const request = (toolUseId = "agy:1") => ({
  toolUseId,
  answers: [
    { question: "好きな色は？", labels: ["青"] },
    { question: "好きな動物は？", labels: ["犬", "猫"] },
  ],
});

const dialog = (page: number, cursor: number, footer = "↑/↓ Navigate · enter Select · esc Skip") =>
  [
    "Question",
    "──────────",
    `Question ${page}/2: 好きな色は？`,
    "",
    ...[1, 2, 3].map((item) => `${item === cursor ? ">" : " "} ${item}. 項目`),
    "",
    `  ${footer}`,
    "esc to cancel              auto · Gemini 4 Beam · low",
  ].join("\n");

const START = dialog(1, 1);

type Read = ChatPending | undefined | Error;

function setup(
  reads: Read[],
  options: { screen?: string | Error; keys?: Error; send?: Error; truncated?: boolean } = {},
) {
  const calls: string[] = [];
  let clock = 0;
  let index = 0;
  const answerer = createAgyAnswerer(
    {
      panes: {
        read: async ({ paneId, source }) => {
          calls.push(`read:${paneId}:${source}`);
          const screen = options.screen ?? START;
          if (screen instanceof Error) throw screen;
          return { paneId, text: screen, truncated: options.truncated ?? false, revision: 1 };
        },
        sendKeys: async ({ paneId, keys }) => {
          calls.push(`keys:${paneId}:${keys.join("+")}`);
          if (options.keys) throw options.keys;
        },
        send: async ({ paneId, text, submit }) => {
          calls.push(`text:${paneId}:${text}:${submit}`);
          if (options.send) throw options.send;
        },
      },
      chat: {
        snapshot: async () => {
          calls.push("chat");
          const value = reads[Math.min(index, reads.length - 1)];
          index += 1;
          if (value instanceof Error) throw value;
          return { pending: value } as ChatSnapshot;
        },
      },
    },
    {
      now: () => clock,
      sleep: async (ms) => {
        clock += ms;
      },
      pollIntervalMs: 100,
      settleTimeoutMs: 1_000,
      stepGapMs: 10,
      doneTtlMs: 30_000,
    },
  );
  return {
    answerer,
    calls,
    advance: (ms: number) => {
      clock += ms;
    },
  };
}

const answer = (
  answerer: ReturnType<typeof setup>["answerer"],
  overrides: Partial<Parameters<typeof answerer.answer>[0]> = {},
) => answerer.answer({ paneId: PANE, sessionId: SESSION, request: request(), ...overrides });

test("answers by replaying keys from the start of the dialog until the question is gone", async () => {
  const { answerer, calls } = setup([ask("agy:1"), ask("agy:1"), undefined]);

  expect(await answer(answerer)).toEqual({ ok: true });

  // 画面を確かめてからキーを送り、答えが transcript に書かれて質問が消えるまで読む。
  expect(calls).toEqual([
    "chat",
    `read:${PANE}:detection`,
    `keys:${PANE}:down+enter+space+down+space+enter`,
    "chat",
    "chat",
  ]);
});

test("a Write-in answer types the text between the keys without submitting it as a prompt", async () => {
  const { answerer, calls } = setup([ask("agy:1"), undefined]);

  const outcome = await answer(answerer, {
    request: {
      toolUseId: "agy:1",
      answers: [
        { question: "好きな色は？", text: "紫" },
        { question: "好きな動物は？", labels: ["猫"] },
      ],
    },
  });

  expect(outcome).toEqual({ ok: true });
  expect(calls.filter((call) => !call.startsWith("chat") && !call.startsWith("read"))).toEqual([
    // 1 問目の選択肢は 2 つ。Write-in はその次の項目。
    `keys:${PANE}:down+down+enter`,
    `text:${PANE}:紫:false`,
    `keys:${PANE}:enter+down+space+enter`,
  ]);
});

test("a question that is no longer waiting is not answered", async () => {
  for (const reads of [[undefined], [ask("agy:2")], [new Error("gone")]]) {
    const { answerer, calls } = setup(reads);
    const outcome = await answer(answerer);
    expect(outcome.ok).toBe(false);
    expect(calls.some((call) => call.startsWith("keys:"))).toBe(false);
  }
  expect(await answer(setup([undefined]).answerer)).toEqual({
    ok: false,
    status: 409,
    error: "not_waiting",
  });
  expect(await answer(setup([new Error("gone")]).answerer)).toEqual({
    ok: false,
    status: 502,
    error: "pending_unavailable",
  });
});

test("an answer that does not fit the question sends nothing", async () => {
  const { answerer, calls } = setup([ask("agy:1")]);

  const outcome = await answer(answerer, {
    request: { toolUseId: "agy:1", answers: [{ question: "好きな色は？", labels: ["黄"] }] },
  });

  expect(outcome).toEqual({ ok: false, status: 400, error: "invalid_answer" });
  expect(calls).toEqual(["chat"]);
});

test("a Write-in text that is too long is refused before the screen is touched", async () => {
  const { answerer, calls } = setup([ask("agy:1")]);

  const outcome = await answer(answerer, {
    request: {
      toolUseId: "agy:1",
      answers: [
        { question: "好きな色は？", text: "あ".repeat(MAX_TEXT_BYTES) },
        { question: "好きな動物は？", labels: ["犬"] },
      ],
    },
  });

  expect(outcome).toEqual({ ok: false, status: 413, error: "answer_too_long" });
  expect(calls).toEqual(["chat"]);
});

test("a dialog that is not at its start is left to the terminal", async () => {
  const screens = [
    // カーソルを動かした後
    dialog(1, 2),
    // 2 ページ目
    dialog(2, 1, "↑/↓ Navigate · ← Back · space Toggle · enter Submit All"),
    // Write-in の入力中
    START.replace("↑/↓ Navigate · enter Select · esc Skip", "enter Submit · esc Back"),
    // ダイアログが無い
    "> \n",
  ];
  for (const screen of screens) {
    const { answerer, calls } = setup([ask("agy:1")], { screen });
    expect(await answer(answerer)).toEqual({ ok: false, status: 409, error: "dialog_changed" });
    expect(calls.some((call) => call.startsWith("keys:"))).toBe(false);
  }
});

test("a screen that cannot be read or is cut off is not answered", async () => {
  const unreadable = setup([ask("agy:1")], { screen: new Error("socket") });
  expect(await answer(unreadable.answerer)).toEqual({
    ok: false,
    status: 502,
    error: "screen_unavailable",
  });
  const truncated = setup([ask("agy:1")], { truncated: true });
  expect(await answer(truncated.answerer)).toEqual({
    ok: false,
    status: 409,
    error: "dialog_changed",
  });
  expect(unreadable.calls.some((call) => call.startsWith("keys:"))).toBe(false);
  expect(truncated.calls.some((call) => call.startsWith("keys:"))).toBe(false);
});

test("a send that fails is not retried, because how far it got is unknown", async () => {
  const { answerer, calls } = setup([ask("agy:1")], { keys: new Error("socket") });

  expect(await answer(answerer)).toEqual({ ok: false, status: 502, error: "send_failed" });
  expect(calls.filter((call) => call.startsWith("keys:"))).toHaveLength(1);
});

test("an answer that never shows up in the transcript is reported as unconfirmed", async () => {
  const { answerer } = setup([ask("agy:1")]);

  expect(await answer(answerer)).toEqual({ ok: false, status: 502, error: "unconfirmed" });
});

test("the next question appearing right away still counts as answered", async () => {
  const { answerer } = setup([ask("agy:1"), ask("agy:5")]);

  expect(await answer(answerer)).toEqual({ ok: true });
});

const keysSent = (calls: string[]) => calls.filter((call) => call.startsWith("keys:"));

test("a double tap while the first request runs shares its result and sends the keys once", async () => {
  const { answerer, calls } = setup([ask("agy:1"), ask("agy:1"), undefined]);

  const [first, again] = await Promise.all([answer(answerer), answer(answerer)]);

  expect(first).toEqual({ ok: true });
  expect(again).toEqual({ ok: true });
  expect(keysSent(calls)).toHaveLength(1);
});

test("a different question on the same pane is refused while one is running", async () => {
  const { answerer, calls } = setup([ask("agy:1"), ask("agy:1"), undefined]);

  const [first, other] = await Promise.all([
    answer(answerer),
    answer(answerer, { request: request("agy:9") }),
  ]);

  expect(first).toEqual({ ok: true });
  expect(other).toEqual({ ok: false, status: 409, error: "in_progress" });
  expect(keysSent(calls)).toHaveLength(1);
});

test("panes do not wait for each other", async () => {
  const { answerer, calls } = setup([ask("agy:1"), ask("agy:1"), undefined]);

  const [first, second] = await Promise.all([
    answer(answerer),
    answer(answerer, { paneId: "w1:p2" }),
  ]);

  expect(first).toEqual({ ok: true });
  expect(second).toEqual({ ok: true });
  expect(keysSent(calls)).toHaveLength(2);
});

test("a repeat of a finished request is answered 200 without touching the pane again", async () => {
  const { answerer, calls } = setup([ask("agy:1"), undefined]);
  await answer(answerer);
  const before = calls.length;

  expect(await answer(answerer)).toEqual({ ok: true });
  expect(calls).toHaveLength(before);
});

test("a finished request is forgotten after its lifetime", async () => {
  const { answerer, advance } = setup([ask("agy:1"), undefined]);
  await answer(answerer);

  advance(30_001);

  expect(await answer(answerer)).toEqual({ ok: false, status: 409, error: "not_waiting" });
});

test("a different question after a finished one is not mistaken for a repeat", async () => {
  const { answerer } = setup([ask("agy:1"), undefined]);
  await answer(answerer);

  expect(await answer(answerer, { request: request("agy:9") })).toEqual({
    ok: false,
    status: 409,
    error: "not_waiting",
  });
});

test("a failed attempt is not remembered as done, and each request sends only once", async () => {
  const { answerer, calls } = setup([ask("agy:1")], { keys: new Error("socket") });

  expect(await answer(answerer)).toEqual({ ok: false, status: 502, error: "send_failed" });
  expect(await answer(answerer)).toEqual({ ok: false, status: 502, error: "send_failed" });

  expect(keysSent(calls)).toHaveLength(2);
});
