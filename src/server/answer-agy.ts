import type { AnswerRequest } from "../shared/answer";
import {
  type AgyStep,
  agyAnswerPlan,
  agyDialogAtStart,
  parseAgyQuestionDialog,
} from "./agy-dialog";
import type { AnswerOutcome } from "./answer-question";
import type { ChatPending, SessionChatClient } from "./chat/contract";
import { MAX_TEXT_BYTES, type PaneClient, type PaneOutput } from "./herdr/panes";

// キーを送ってから agy が結果を transcript に書くまでの読み間隔と、待つ上限。実機では送って
// すぐ書かれる。上限までに質問が消えなければ、答えが届いたと確かめられなかったことにする。
const POLL_INTERVAL_MS = 100;
const SETTLE_TIMEOUT_MS = 3_000;
// キーと本文を別のリクエストで送る間。TUI が Write-in の入力欄を開いてから本文を受ける。
const STEP_GAP_MS = 100;

// 同じ要求の再送（二重タップ、応答を取りこぼした再試行）を 200 にしておく間。
const DONE_TTL_MS = 30_000;

export type AgyAnswerInput = {
  paneId: string;
  sessionId: string;
  request: AnswerRequest;
};

type Clients = {
  panes: Pick<PaneClient, "read" | "send" | "sendKeys">;
  chat: SessionChatClient;
};

export type AgyAnswerer = ReturnType<typeof createAgyAnswerer>;

// agy の ask_question には、ダイアログをキーで操作して答える（docs/adr/antigravity-integration.md /
// docs/adr/agent-input.md）。Esc は「スキップ」という結果になり、モデルが次のターンを続けて
// しまうので使わない。Herdr の状態は 2 ページ目以降や Write-in の入力中に blocked にならない
// ので当てにせず、transcript の質問と端末の画面を重ねて、先頭から操作できる状態だけを答える。
export function createAgyAnswerer(
  clients: Clients,
  options: {
    now?: () => number;
    sleep?: (ms: number) => Promise<void>;
    pollIntervalMs?: number;
    settleTimeoutMs?: number;
    stepGapMs?: number;
    doneTtlMs?: number;
  } = {},
) {
  const now = options.now ?? Date.now;
  const sleep =
    options.sleep ?? ((ms: number) => new Promise<void>((done) => setTimeout(done, ms)));
  const pollIntervalMs = options.pollIntervalMs ?? POLL_INTERVAL_MS;
  const settleTimeoutMs = options.settleTimeoutMs ?? SETTLE_TIMEOUT_MS;
  const stepGapMs = options.stepGapMs ?? STEP_GAP_MS;
  const doneTtlMs = options.doneTtlMs ?? DONE_TTL_MS;

  // ペインごとに 1 本。同じ toolUseId の要求は同じ結果を待ち、別の要求は断る。
  const inFlight = new Map<string, { toolUseId: string; result: Promise<AnswerOutcome> }>();
  // 完了した要求を短く覚える。完了後は質問が消えているので、この記録が無いと再送が 409 になる。
  const done = new Map<string, { toolUseId: string; until: number }>();

  const run = async (input: AgyAnswerInput): Promise<AnswerOutcome> => {
    const { paneId, sessionId, request } = input;

    const first = await readPending(clients.chat, sessionId);
    if (first === "failed") return failure("pending_unavailable");
    const question = questionOf(first, request.toolUseId);
    if (question === null) return conflict("not_waiting");

    // 質問文と選択肢は pending のものを使い、クライアントの改変を防ぐ。
    const plan = agyAnswerPlan(question.questions, request.answers);
    if (plan === null) return { ok: false, status: 400, error: "invalid_answer" };
    if (plan.some((step) => "text" in step && byteLength(step.text) > MAX_TEXT_BYTES)) {
      return { ok: false, status: 413, error: "answer_too_long" };
    }

    // 操作の途中のダイアログへキー列を送ると、別の項目を選んでしまう。
    let screen: PaneOutput;
    try {
      screen = await clients.panes.read({ paneId, source: "detection" });
    } catch {
      return failure("screen_unavailable");
    }
    const dialog = screen.truncated ? null : parseAgyQuestionDialog(screen.text);
    if (!agyDialogAtStart(dialog, question.questions.length)) return conflict("dialog_changed");

    try {
      await play(paneId, plan);
    } catch {
      // どこまで届いたか分からない。再送せず、端末で続きを答えてもらう。
      return failure("send_failed");
    }

    const settled = await waitUntilResolved(sessionId, request.toolUseId);
    return settled === "resolved" ? { ok: true } : failure(settled);
  };

  const play = async (paneId: string, plan: readonly AgyStep[]): Promise<void> => {
    for (const [index, step] of plan.entries()) {
      if (index > 0) await sleep(stepGapMs);
      if ("keys" in step) await clients.panes.sendKeys({ paneId, keys: step.keys });
      else await clients.panes.send({ paneId, text: step.text, submit: false });
    }
  };

  // pending から toolUseId が消えるまで待つ。結果の中身は見ない。すぐ次の質問が出ても、
  // 今の質問には答えが届いている。
  const waitUntilResolved = async (
    sessionId: string,
    toolUseId: string,
  ): Promise<"resolved" | "pending_unavailable" | "unconfirmed"> => {
    const deadline = now() + settleTimeoutMs;
    for (;;) {
      await sleep(pollIntervalMs);
      const pending = await readPending(clients.chat, sessionId);
      if (pending === "failed") return "pending_unavailable";
      if (pending?.toolUseId !== toolUseId) return "resolved";
      if (now() >= deadline) return "unconfirmed";
    }
  };

  return {
    async answer(input: AgyAnswerInput): Promise<AnswerOutcome> {
      const { paneId, request } = input;
      const finished = done.get(paneId);
      if (finished !== undefined) {
        if (finished.until > now() && finished.toolUseId === request.toolUseId) return { ok: true };
        if (finished.until <= now()) done.delete(paneId);
      }

      const running = inFlight.get(paneId);
      if (running !== undefined) {
        return running.toolUseId === request.toolUseId ? running.result : conflict("in_progress");
      }

      const result = run(input);
      inFlight.set(paneId, { toolUseId: request.toolUseId, result });
      try {
        const outcome = await result;
        if (outcome.ok)
          done.set(paneId, { toolUseId: request.toolUseId, until: now() + doneTtlMs });
        return outcome;
      } finally {
        if (inFlight.get(paneId)?.result === result) inFlight.delete(paneId);
      }
    },
  };
}

async function readPending(
  chat: SessionChatClient,
  sessionId: string,
): Promise<ChatPending | undefined | "failed"> {
  try {
    return (await chat.snapshot(sessionId)).pending;
  } catch {
    return "failed";
  }
}

function questionOf(
  pending: ChatPending | undefined | "failed",
  toolUseId: string,
): Extract<ChatPending, { kind: "question"; tool: "ask_question" }> | null {
  if (pending === undefined || pending === "failed") return null;
  if (pending.kind !== "question" || pending.tool !== "ask_question") return null;
  return pending.toolUseId === toolUseId ? pending : null;
}

function byteLength(text: string): number {
  return new TextEncoder().encode(text).length;
}

function conflict(error: string): AnswerOutcome {
  return { ok: false, status: 409, error };
}

function failure(error: string): AnswerOutcome {
  return { ok: false, status: 502, error };
}
