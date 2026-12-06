import { useEffect, useState } from "preact/hooks";
import type { PaneState } from "../server/herdr/state";
import type { PaneBody } from "./chat";
import type { OutputRead } from "./requests/panes-decode";
import { OUTPUT_POLL_MS, readOutput } from "./requests/panes-read";
import { startPoll } from "./poll";

// 隠れている間に読み続けても、見る人はいない。復帰したらその場で 1 回取り直す。
export function pollDelay(visibility: DocumentVisibilityState): number | null {
  return visibility === "hidden" ? null : OUTPUT_POLL_MS;
}

// agy と Codex は、生成中の本文が会話の保存先に無い。画面にだけ出る。
const LIVE_OUTPUT_AGENTS = ["agy", "codex"] as const;

export type LiveOutputAgent = (typeof LIVE_OUTPUT_AGENTS)[number];

export function isLiveOutputAgent(agent: string | null): agent is LiveOutputAgent {
  return agent !== null && (LIVE_OUTPUT_AGENTS as readonly string[]).includes(agent);
}

export type LiveOutputTurn = { key: string; prompt: string };

export function liveOutputTurn(
  pane: Pick<PaneState, "id" | "agent" | "agentStatus">,
  body: PaneBody,
  stopping: boolean,
): LiveOutputTurn | null {
  if (!isLiveOutputAgent(pane.agent) || pane.agentStatus !== "working" || stopping) return null;
  if (body.kind !== "chat") return null;
  if (body.snapshot.pending !== undefined) return null;
  // ツールへ進む途中にも応答は履歴に載るため、末尾が assistant でも完了とはみなさない。
  const prompt = body.snapshot.messages.findLast((row) => row.role === "user" && !row.synthetic);
  // 添付のパス注記は履歴から除かれるため、入力の末尾を照合できない。
  if (prompt === undefined || prompt.attachments?.length) return null;
  // /new でステップ番号が再利用されるので、開閉の鍵には利用者の発言時刻も使う。
  return { key: `${pane.id}:${prompt.id}:${prompt.at}`, prompt: prompt.text };
}

// 出力を持たないペインは何もしない。null を渡すと取得も止まる。
// version は、クリアのようにポーリングを待たずに読み直したいときだけ変える。
export function usePaneOutput(
  paneId: string | null,
  version = 0,
): {
  read: OutputRead | null;
  failed: boolean;
} {
  const [latest, setLatest] = useState<OutputRead | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (paneId === null) {
      // 購読していない間の失敗は表示に使わない。古い failed が次の表示を端末のまま固定
      // しないようにする。
      setFailed(false);
      return;
    }
    const id = paneId;

    const poll = startPoll({
      delay: () => pollDelay(document.visibilityState),
      read: (signal) => readOutput(id, signal),
      apply: (read) => {
        setLatest(read);
        setFailed(false);
      },
      failed: () => setFailed(true),
    });
    return poll.stop;
  }, [paneId, version]);

  // ペインを切り替えた直後に、前のペインの出力を出さない。
  return { read: latest?.paneId === paneId ? latest : null, failed };
}
