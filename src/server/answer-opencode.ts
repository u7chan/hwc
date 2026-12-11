import type { AnswerRequest } from "../shared/answer";
import { type AnswerOutcome, createAnswerDedupe } from "./answer-dedupe";
import type { SessionChatClient } from "./chat/contract";

export type OpencodeAnswerInput = {
  paneId: string;
  sessionId: string;
  request: AnswerRequest;
};

export type OpencodeAnswerer = ReturnType<typeof createOpencodeAnswerer>;

// OpenCode の question には、サービスの API で答える（docs/adr/opencode-integration.md）。キーも
// 本文も端末へ送らない。Herdr の blocked は見ない。待ちかどうかは、サービスが保留にしている
// form が正で、blocked の更新の遅れで答えられなくなる分だけ損になる。
export function createOpencodeAnswerer(
  clients: { chat: Required<Pick<SessionChatClient, "answerQuestion">> },
  options: { now?: () => number; doneTtlMs?: number } = {},
) {
  const dedupe = createAnswerDedupe({ now: options.now ?? Date.now, doneTtlMs: options.doneTtlMs });

  const run = async (input: OpencodeAnswerInput): Promise<AnswerOutcome> => {
    let reply;
    try {
      reply = await clients.chat.answerQuestion(input.sessionId, input.request);
    } catch {
      // 届いたかどうか分からない。再送せず、カードに失敗を出して読み直させる。
      return { ok: false, status: 502, error: "reply_failed" };
    }
    if (reply === "answered") return { ok: true };
    if (reply === "invalid_answer") return { ok: false, status: 400, error: "invalid_answer" };
    return { ok: false, status: 409, error: "not_waiting" };
  };

  return {
    answer: (input: OpencodeAnswerInput): Promise<AnswerOutcome> =>
      dedupe(input.paneId, input.request.toolUseId, () => run(input)),
  };
}
