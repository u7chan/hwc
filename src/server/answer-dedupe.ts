export type AnswerOutcome =
  | { ok: true }
  // 400: 回答が質問と合わない・空。409: 待ちが無い・別の質問・処理中。413: 本文が長い。
  // 502: Herdr か会話の取得に失敗した、または回答が届いたと確かめられなかった。
  | { ok: false; status: 400 | 409 | 413 | 502; error: string };

// 同じ要求の再送（二重タップ、応答を取りこぼした再試行）を 200 にしておく間。
const DONE_TTL_MS = 30_000;

// 質問への回答の二重処理防止。回答の送信・検証・完了判定は CLI ごとに違うので持たず、
// 処理中の要求の共有と、成功の短期保持だけを引き受ける。
export function createAnswerDedupe(options: { now: () => number; doneTtlMs?: number }) {
  const { now } = options;
  const doneTtlMs = options.doneTtlMs ?? DONE_TTL_MS;

  // ペインごとに 1 本。同じ toolUseId の要求は同じ結果を待ち、別の要求は断る。
  const inFlight = new Map<string, { toolUseId: string; result: Promise<AnswerOutcome> }>();
  // 完了した要求を短く覚える。完了後は質問が待ちから消えるので、この記録が無いと再送が
  // 409 になる。待ちの有無とは別に、toolUseId で判定する。失敗は覚えず、同じ要求を試し直せる。
  const done = new Map<string, { toolUseId: string; until: number }>();

  return async (
    paneId: string,
    toolUseId: string,
    run: () => Promise<AnswerOutcome>,
  ): Promise<AnswerOutcome> => {
    const finished = done.get(paneId);
    if (finished !== undefined) {
      if (finished.until > now() && finished.toolUseId === toolUseId) return { ok: true };
      if (finished.until <= now()) done.delete(paneId);
    }

    const running = inFlight.get(paneId);
    if (running !== undefined) {
      if (running.toolUseId === toolUseId) return running.result;
      return { ok: false, status: 409, error: "in_progress" };
    }

    const result = run();
    inFlight.set(paneId, { toolUseId, result });
    try {
      const outcome = await result;
      if (outcome.ok) done.set(paneId, { toolUseId, until: now() + doneTtlMs });
      return outcome;
    } finally {
      if (inFlight.get(paneId)?.result === result) inFlight.delete(paneId);
    }
  };
}
