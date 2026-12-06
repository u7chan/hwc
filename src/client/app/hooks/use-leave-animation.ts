import type { RefObject } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import type { AppState } from "../../../server/herdr/state";
import { paneCloseAction } from "../../../shared/pane-close";
import { closePane } from "../../requests/panes";
import { closeWorkspace, removeWorktree } from "../../requests/workspaces";
import { canCloseSpace } from "../../select";
import { leafOfPane, type SplitView } from "../../split-view";
import type { Closing, ClosingSpace, LeavingTab, Removing, RemovingPhase } from "../types";
import { useConfirmFlow, type ConfirmFlow } from "./use-confirm-flow";

// 一覧の行が消えるアニメーション（PaneList）の完了が届かない場合の保険。
// 待っている間も他の表示は止まるので、アニメーションより少し長い程度に留める。
const REMOVAL_LEAVE_FALLBACK_MS = 800;

// タブのアニメーションの完了が届かない場合の保険。SSE の適用もこの間だけ遅らせる。
const TAB_LEAVE_FALLBACK_MS = 400;

// タブを外した直後の、ブラウザによる自動フォーカス移動を無視する時間。消える
// アニメーション（180ms）とその直後の focusin を覆い、利用者が 350ms 後に
// フォーカスしたら通る長さにする。
const FOCUS_SUPPRESS_MS = 250;

export type UseLeaveAnimation = {
  closing: ConfirmFlow<Closing>;
  removing: ConfirmFlow<Removing, RemovingPhase>;
  closingSpace: ConfirmFlow<ClosingSpace>;
  leavingTab: LeavingTab | null;
  // SSE の購読は 1 度しか張らないので、スナップショットの適用の判定はここから読む。
  leavingTabRef: RefObject<LeavingTab | null>;
  suppressFocusActivation: RefObject<boolean>;
  clearFocusSuppression: () => void;
  beginTabLeave: (paneId: string, successor?: string | null) => void;
  finishTabLeave: (paneId: string) => void;
  beginRemovalLeave: () => void;
  armRemovalFallback: () => void;
  finishRemoval: () => void;
};

type LeaveAnimationOptions = {
  state: AppState | null;
  // タブとして開いているペインだけが縮むアニメーションを出せる。
  splitRef: RefObject<SplitView>;
  // アニメーションが終わってから、葉のタブへ反映する。
  removeTab: (paneId: string, successor?: string | null) => void;
};

// タブ離脱と削除のアニメーションを待つ間は、スナップショットの適用を保留する。
// いつ保留し、いつ解くかは App が持ち、ここは待ちと後始末だけを持つ。
export function useLeaveAnimation(options: LeaveAnimationOptions): UseLeaveAnimation {
  const { state, splitRef, removeTab } = options;
  const [leavingTab, setLeavingTab] = useState<LeavingTab | null>(null);
  const leavingTabRef = useRef<LeavingTab | null>(null);
  leavingTabRef.current = leavingTab;
  const leaveTabTimer = useRef<number | null>(null);
  // 削除の後、一覧の対象が消えるアニメーションの完了を待つタイマー。
  const removalFallbackTimer = useRef<number | null>(null);
  // タブを外した直後、消えたボタンからフォーカスが隣のセルへ移ることがある。
  // その移動で current を変えないよう、短い間だけ focusin を無視する。
  const suppressFocusActivation = useRef(false);
  const suppressFocusTimer = useRef<number | null>(null);

  const clearFocusSuppression = () => {
    suppressFocusActivation.current = false;
    if (suppressFocusTimer.current !== null) {
      window.clearTimeout(suppressFocusTimer.current);
      suppressFocusTimer.current = null;
    }
  };

  // 利用者が自分で pointerdown / keydown したら、そのフォーカス移動は通す。
  // × を押した同じ pointerdown は beginTabLeave より前なので、ここでは解除されない。
  useEffect(() => {
    const release = () => clearFocusSuppression();
    window.addEventListener("pointerdown", release, true);
    window.addEventListener("keydown", release, true);
    return () => {
      window.removeEventListener("pointerdown", release, true);
      window.removeEventListener("keydown", release, true);
      clearFocusSuppression();
    };
  }, []);

  // 確認の操作は 3 つとも同じ形。対象は開いた時点のスナップショットから写し、
  // 違いは対象の条件・実行する要求・応答後の後始末だけに残す。
  const closing = useConfirmFlow<Closing>({
    present: (target) => state !== null && paneCloseAction(state, target.paneId) === target.action,
    request: (target) => closePane(target.paneId, target.action),
    settled: (current, outcome) => {
      // 閉じたペインはローカルで消さない。一覧とタブは SSE のスナップショットで置き換える。
      if (outcome !== "done") return "failed";
      // 選んでいないペインを閉じても、読んでいるペインを動かさない。exit は終了要求で
      // ペインが残るので、履歴は動かさない（消えたらスナップショットで落とす）。
      if (current.target.action === "close") {
        beginTabLeave(current.target.paneId, current.target.next);
      }
      return null;
    },
  });
  const removing = useConfirmFlow<Removing, "leave">({
    // 削除できるのは、Herdr が作った linked worktree だけ。
    present: (target) => {
      const workspace = state?.workspaces.find((item) => item.id === target.workspaceId);
      return workspace?.worktree?.managed === true && workspace.worktree.isLinkedWorktree;
    },
    request: (target) => removeWorktree(target.workspaceId),
    settled: (current, outcome) => {
      // 消えたスペースはローカルで消さない。一覧の置き換えは SSE のスナップショットに任せる。
      if (outcome === "done") {
        // 成功時は確認を閉じ、一覧の対象が消えるアニメーションを先に見せる。
        armRemovalFallback();
        return "leave";
      }
      // 応答より先に対象が消えていた場合は、削除済みとして扱う。
      if (current.phase === "leave") {
        finishRemoval();
        return null;
      }
      return "failed";
    },
  });
  const closingSpace = useConfirmFlow<ClosingSpace>({
    // 最後の 1 つは残す。それ以外は、重複していなくても閉じられる。
    present: (target) => state !== null && canCloseSpace(state, target.workspaceId),
    request: (target) => closeWorkspace(target.workspaceId),
    settled: (_current, outcome) => (outcome === "done" ? null : "failed"),
  });

  // 消える行のアニメーションが終わったら、確認を落として保留したスナップショットを
  // 解かせる（解くのはスナップショットの適用を持つ側）。
  const finishRemoval = () => {
    if (removalFallbackTimer.current !== null) {
      window.clearTimeout(removalFallbackTimer.current);
      removalFallbackTimer.current = null;
    }
    removing.update((current) => (current?.phase === "leave" ? null : current));
  };

  // 削除の後も一覧の行を消えるアニメーションへ渡す間は、スナップショットの適用を
  // 止める。アニメーションの完了が届かない場合の保険を置く。
  const armRemovalFallback = () => {
    removalFallbackTimer.current ??= window.setTimeout(finishRemoval, REMOVAL_LEAVE_FALLBACK_MS);
  };

  // 削除が確定したらダイアログを閉じ、一覧の対象を消えるアニメーションへ渡す。
  const beginRemovalLeave = () => {
    removing.update((current) => (current === null ? null : { ...current, phase: "leave" }));
    armRemovalFallback();
  };

  // タブから外す操作は、対象のタブが縮むアニメーションを見せてから履歴に反映する。
  // 先に別のタブを外したときは、前の対象をすぐ反映して 1 つだけ動かす。
  const finishTabLeave = (paneId: string) => {
    const target = leavingTabRef.current;
    if (target === null || target.paneId !== paneId) return;
    if (leaveTabTimer.current !== null) {
      window.clearTimeout(leaveTabTimer.current);
      leaveTabTimer.current = null;
    }
    leavingTabRef.current = null;
    setLeavingTab(null);
    removeTab(target.paneId, target.successor);
  };

  const beginTabLeave = (paneId: string, successor?: string | null) => {
    const pending = leavingTabRef.current;
    if (pending !== null) {
      if (pending.paneId === paneId) return;
      finishTabLeave(pending.paneId);
    }
    if (leafOfPane(splitRef.current.layout, paneId) === null) return;
    const target = { paneId, successor };
    leavingTabRef.current = target;
    // 外すタブのボタンが消えると、ブラウザが隣のセルの操作要素へフォーカスを
    // 移すことがある。レイアウトの後継で current は決めるので、その短い間だけ
    // focusin を無視する。連続して外すときは期限を引き直す。
    clearFocusSuppression();
    suppressFocusActivation.current = true;
    suppressFocusTimer.current = window.setTimeout(clearFocusSuppression, FOCUS_SUPPRESS_MS);
    setLeavingTab(target);
    leaveTabTimer.current = window.setTimeout(() => finishTabLeave(paneId), TAB_LEAVE_FALLBACK_MS);
  };

  return {
    closing,
    removing,
    closingSpace,
    leavingTab,
    leavingTabRef,
    suppressFocusActivation,
    clearFocusSuppression,
    beginTabLeave,
    finishTabLeave,
    beginRemovalLeave,
    armRemovalFallback,
    finishRemoval,
  };
}
