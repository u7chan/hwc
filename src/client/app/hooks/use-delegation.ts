import type { RefObject } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import type { AppState } from "../../../server/herdr/state";
import {
  allAgentPaneIds,
  allPaneIds,
  applyDelegation,
  newAgentPanes,
  type DelegationOutside,
} from "../../delegation";
import type { SplitView } from "../../split-view";

export type UseDelegation = {
  // 分割で入ったセル。次の描画で分割線から広げる。
  entering: string | null;
  // 自動分割しなかった新しいペインの知らせ。1 枚だけ出し、次が来たら差し替える。
  toast: DelegationOutside | null;
  setToast: (next: DelegationOutside | null) => void;
  // hwc から作ったペイン。pendingSelect が開くので、委譲として二重に動かさない。
  noteCreated: (paneId: string) => void;
};

type DelegationOptions = {
  state: AppState | null;
  wide: boolean;
  autoSplit: boolean;
  toastEnabled: boolean;
  pendingSelect: string | null;
  // 意味は use-split-layout の splitRef が持つ。
  splitRef: RefObject<SplitView>;
  showSplit: (split: SplitView) => void;
  // 意味は use-app-stream の resynced が持つ。
  resynced: RefObject<boolean>;
};

// 委譲でエージェントが増えたら、同じグループを表示しているセルの隣へ差し込む。
// 差し込み先が無いときは画面を動かさず、トーストで知らせる。Herdr に委譲のイベントは
// 無いので、前回のスナップショットとの差分で見る。
export function useDelegation(options: DelegationOptions): UseDelegation {
  const { state, wide, autoSplit, toastEnabled, pendingSelect, splitRef, showSplit, resynced } =
    options;
  // 検知は「エージェントが付いたペインが前回のスナップショットに無かった」で行う。
  // シェルとして先に現れるペインを取りこぼさないよう、ペインではなくエージェントで覚える。
  const seenAgents = useRef<Set<string> | null>(null);
  const selfCreated = useRef(new Set<string>());
  const [entering, setEntering] = useState<string | null>(null);
  const [toast, setToast] = useState<DelegationOutside | null>(null);

  useEffect(() => {
    if (state === null) return;
    const present = allPaneIds(state);
    for (const paneId of selfCreated.current) {
      if (!present.has(paneId)) selfCreated.current.delete(paneId);
    }
    const seen = seenAgents.current;
    const agents = allAgentPaneIds(state);
    if (seen === null || resynced.current) {
      resynced.current = false;
      seenAgents.current = agents;
      return;
    }
    // 見ない間の増加は開かない。狭い画面は 1 枚しか見せないので、分割も知らせもしない。
    if (!wide) {
      seenAgents.current = agents;
      return;
    }
    // 作成直後のペインを開く pendingSelect と画面の更新が競合する。この回は見送り、
    // seen を進めずに次のスナップショットで拾い直す。
    if (pendingSelect !== null) return;
    const candidates = newAgentPanes(state, seen).filter((item) => {
      if (!selfCreated.current.has(item.id)) return true;
      // hwc が作ったペインは pendingSelect が開く。委譲として二重に動かさない。
      selfCreated.current.delete(item.id);
      return false;
    });
    seenAgents.current = agents;
    if (candidates.length === 0) return;
    // 木は毎回作り直されるので依存に入れず、イベント時点の最新を ref から読む。
    const result = applyDelegation(state, splitRef.current, candidates);
    if (result === null) return;
    if (autoSplit && result.split !== splitRef.current) {
      setEntering(result.entering);
      showSplit(result.split);
    }
    // 自動分割を切っていても、グループ外で起動したことは知らせる。開くかどうかは
    // 利用者の操作に任せる。
    const notice = result.outside[0];
    if (toastEnabled && notice !== undefined) setToast(notice);
  }, [state, wide, autoSplit, toastEnabled, pendingSelect]);

  // トーストを切ったら、表示中のものも消す。設定を戻したときに古い知らせが戻らない。
  useEffect(() => {
    if (!toastEnabled) setToast(null);
  }, [toastEnabled]);

  // 新しいセルは分割線から広げる。最初の描画では幅 0 にしておき、次のフレームで
  // flex-grow を戻すと、既存セルが縮みながら分割線が走る。
  useLayoutEffect(() => {
    if (entering === null) return;
    const cell = document.querySelector<HTMLElement>(`[data-drop-pane="${entering}"]`);
    if (cell === null) {
      setEntering(null);
      return;
    }
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        cell.style.flexGrow = "1";
        cell.removeAttribute("data-split-enter");
        setEntering(null);
      });
    });
  }, [entering]);

  const noteCreated = (paneId: string) => selfCreated.current.add(paneId);

  return { entering, toast, setToast, noteCreated };
}
