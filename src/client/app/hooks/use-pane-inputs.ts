import { useReducer, useRef } from "preact/hooks";
import type { PermissionDecision } from "../../../shared/confirmation";
import type { PaneOutputHandle } from "../../commands";
import type { ConfirmationAttempt } from "../../confirmation";
import {
  clearPaneOutput,
  confirmFolderTrust,
  confirmPermission,
  sendInput,
  stopAgent,
} from "../../requests/panes";

export type UsePaneInputs = {
  send: (paneId: string, text: string, attachments: string[]) => Promise<boolean>;
  stop: (paneId: string) => Promise<boolean>;
  confirmPermission: (paneId: string, id: string, decision: PermissionDecision) => Promise<void>;
  confirmFolderTrust: (paneId: string, id: string) => Promise<void>;
  clearOutput: (paneId: string) => Promise<boolean>;
  // 送信中の集合。正は集合だけにし、描画のきっかけには変更通知を使う。
  inputsInFlight: Set<string>;
  confirmationAttempts: Map<string, ConfirmationAttempt>;
  // クリア後の読み直しのために、表示中の詳細への実行口を預かる。
  outputRef: (paneId: string, handle: PaneOutputHandle | null) => void;
};

// ペインへの入力・停止・確認への回答をまとめる。結果の反映は SSE のスナップショットと
// 詳細（PaneDetail）が持つ。ここは送ったことのある集合と、結果不明の試行だけを残す。
export function usePaneInputs(): UsePaneInputs {
  const outputHandles = useRef(new Map<string, PaneOutputHandle>());
  // メニューや詳細の寿命でロックを失わず、次の描画より前の連打も抑える。
  const inputsInFlight = useRef(new Set<string>());
  const [, inputChanged] = useReducer((revision: number) => revision + 1, 0);
  // 結果不明の回答は再送できない。詳細の付け外しを越えて、この Map だけに試行状態を残す。
  const confirmationAttempts = useRef(new Map<string, ConfirmationAttempt>());
  const [, confirmationChanged] = useReducer((revision: number) => revision + 1, 0);

  // 送れたかどうかを返す。失敗したら入力欄が下書きを残せるようにする。
  // 失敗は送信した入口で伝える。本文は消さず、再試行できるようにする。
  const send = async (paneId: string, text: string, attachments: string[]): Promise<boolean> => {
    if (inputsInFlight.current.has(paneId)) return false;
    inputsInFlight.current.add(paneId);
    inputChanged(undefined);
    try {
      await sendInput(paneId, text, attachments);
    } catch {
      return false;
    } finally {
      inputsInFlight.current.delete(paneId);
      inputChanged(undefined);
    }
    return true;
  };

  // 停止も送信と同じく、結果を画面に反映するのは PaneDetail に任せる。
  const stop = async (paneId: string): Promise<boolean> => {
    try {
      await stopAgent(paneId);
    } catch {
      return false;
    }
    return true;
  };

  const confirmPanePermission = async (
    paneId: string,
    id: string,
    decision: PermissionDecision,
  ) => {
    if (confirmationAttempts.current.has(id)) return;
    const update = (attempt: ConfirmationAttempt) => {
      confirmationAttempts.current.set(id, attempt);
      confirmationChanged(undefined);
    };
    update("sending");
    try {
      await confirmPermission(paneId, id, decision);
      update("waiting");
    } catch {
      update("failed");
    }
  };

  const confirmPaneFolderTrust = async (paneId: string, id: string) => {
    // 画面が変わっただけならキーは送っていない。表示を読み直せば押し直せる。
    const shown = confirmationAttempts.current.get(id);
    if (shown !== undefined && shown !== "changed") return;
    const update = (attempt: ConfirmationAttempt) => {
      confirmationAttempts.current.set(id, attempt);
      confirmationChanged(undefined);
    };
    update("sending");
    try {
      const answer = await confirmFolderTrust(paneId, id);
      if (answer === "changed") {
        update("changed");
        // カードが指す確認と画面がずれている。id と submitted を取り直してから押してもらう。
        outputHandles.current.get(paneId)?.refreshOutput();
        return;
      }
      update("waiting");
    } catch {
      update("failed");
    }
  };

  // 開始時に表示していなくても、応答時点で表示されている詳細には読み直しを伝える。
  // 一覧でクリアを押し、通信待ち中に対象のペインを開く経路があるため。
  const clearOutput = async (paneId: string): Promise<boolean> => {
    const cleared = await clearPaneOutput(paneId);
    if (cleared) outputHandles.current.get(paneId)?.refreshOutput();
    return cleared;
  };

  const outputRef = (paneId: string, handle: PaneOutputHandle | null) => {
    if (handle === null) outputHandles.current.delete(paneId);
    else outputHandles.current.set(paneId, handle);
  };

  return {
    send,
    stop,
    confirmPermission: confirmPanePermission,
    confirmFolderTrust: confirmPaneFolderTrust,
    clearOutput,
    inputsInFlight: inputsInFlight.current,
    confirmationAttempts: confirmationAttempts.current,
    outputRef,
  };
}
