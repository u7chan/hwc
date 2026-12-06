import { useEffect, useRef, useState } from "preact/hooks";
import type { ChatSnapshot } from "../../server/chat/contract";
import type { AgentStatus } from "../../server/herdr/state";
import { chatPollDelay, pollOnStatusChange } from "../chat";
import { startPoll } from "../poll";
import { readChat } from "../requests/chat";

type ChatEntry = { paneId: string; snapshot: ChatSnapshot };

export function usePaneChat(
  paneId: string,
  chat: boolean,
  enabled: boolean,
  status: AgentStatus,
): { snapshot: ChatSnapshot | null; failed: boolean; refresh: () => void } {
  const [latest, setLatest] = useState<ChatEntry | null>(null);
  // 失敗したペインを覚える。切り替えた直後に前のペインの失敗を出さない。
  const [failedPane, setFailedPane] = useState<string | null>(null);

  // エージェントが終了したペインは会話を持たない。最後に読んだスナップショットを残すと、
  // シェルに戻ったペインの入力欄へモデル名とコンテキストが残る。
  useEffect(() => {
    if (chat) return;
    setLatest(null);
    setFailedPane(null);
  }, [chat]);

  // 間隔や nudge の判断だけを描画のたびに更新する。effect の依存に入れると、状態が変わる
  // たびに張り直して etag を失い、同じ本文を取り直すことになる。
  const statusRef = useRef(status);
  statusRef.current = status;
  // 直近の予約が前提にした状態。状態変化を拾うためだけに持つ。
  const lastStatus = useRef(status);
  // effect の外から「今すぐ 1 回読む」を呼ぶための口。effect の寿命と一致させる。
  const nudge = useRef<(() => void) | null>(null);
  const reload = useRef<(() => void) | null>(null);

  useEffect(() => {
    if (!enabled) return;
    const id = paneId;
    // 経過は effect の中で持ち回る。304 のときは本文を捨てて、この値を保つ。
    let etag: string | null = null;
    lastStatus.current = statusRef.current;

    const poll = startPoll({
      delay: () => {
        lastStatus.current = statusRef.current;
        return chatPollDelay(statusRef.current, document.visibilityState);
      },
      // 状態変化の読み直しに追い越された要求は打ち切る。結果は使わない。
      replace: true,
      // 開いた直後に隠れている場合も読まない。見えるようになったときの 1 回で追いつく。
      resume: (poll) => {
        if (document.visibilityState !== "hidden") poll.load();
      },
      read: (signal) => readChat(id, etag, signal),
      // 304 のときは本文を捨て、条件付き取得の etag を保つ。
      apply: (read) => {
        if (read.kind === "snapshot") {
          etag = read.snapshot.etag;
          setLatest({ paneId: id, snapshot: read.snapshot });
        }
        setFailedPane(read.kind === "unavailable" ? id : null);
      },
      failed: () => setFailedPane(id),
    });

    // 状態が変わったら、予約済みのタイマーを捨ててその場で読む。取得中の要求は打ち切る。
    nudge.current = () => {
      const change = pollOnStatusChange({
        last: lastStatus.current,
        next: statusRef.current,
        visible: document.visibilityState !== "hidden",
      });
      if (change === "load") poll.load();
    };
    reload.current = () => {
      if (document.visibilityState !== "hidden") poll.load();
    };

    return () => {
      nudge.current = null;
      reload.current = null;
      poll.stop();
    };
  }, [paneId, enabled]);

  useEffect(() => {
    nudge.current?.();
  }, [status]);

  // ペインを切り替えた直後に、前のペインの会話を出さない。
  return {
    snapshot: latest?.paneId === paneId ? latest.snapshot : null,
    failed: failedPane === paneId,
    refresh: () => reload.current?.(),
  };
}
