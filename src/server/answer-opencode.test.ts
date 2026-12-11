import { expect, test } from "bun:test";
import { createOpencodeAnswerer } from "./answer-opencode";
import type { QuestionReply } from "./chat/contract";

const request = {
  toolUseId: "frm_1",
  answers: [{ question: "どれにしますか?", labels: ["青"] }],
};

function setup(reply: QuestionReply | Error) {
  const calls: Array<{ sessionId: string; toolUseId: string }> = [];
  const answerer = createOpencodeAnswerer({
    chat: {
      answerQuestion: async (sessionId, asked) => {
        calls.push({ sessionId, toolUseId: asked.toolUseId });
        if (reply instanceof Error) throw reply;
        return reply;
      },
    },
  });
  const answer = () => answerer.answer({ paneId: "w1:p1", sessionId: "ses_1", request });
  return { answer, calls };
}

test("an answer the service accepted is a success", async () => {
  const { answer, calls } = setup("answered");

  expect(await answer()).toEqual({ ok: true });
  expect(calls).toEqual([{ sessionId: "ses_1", toolUseId: "frm_1" }]);
});

test("a question that is no longer pending is a conflict", async () => {
  const { answer } = setup("not_waiting");

  expect(await answer()).toEqual({ ok: false, status: 409, error: "not_waiting" });
});

test("an answer that does not fit the question is a bad request", async () => {
  const { answer } = setup("invalid_answer");

  expect(await answer()).toEqual({ ok: false, status: 400, error: "invalid_answer" });
});

test("a service that cannot be reached is a bad gateway, not a conflict", async () => {
  const { answer } = setup(new Error("down"));

  expect(await answer()).toEqual({ ok: false, status: 502, error: "reply_failed" });
});

// 二重タップや応答を取りこぼした再送で、同じ質問へ 2 回目の reply を送らない（409 に見えない）。
test("a repeated request for an answered question succeeds without answering again", async () => {
  const { answer, calls } = setup("answered");

  await answer();
  const again = await answer();

  expect(again).toEqual({ ok: true });
  expect(calls).toHaveLength(1);
});
