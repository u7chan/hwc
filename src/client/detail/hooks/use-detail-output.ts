import { useLayoutEffect, useState } from "preact/hooks";
import type { Ref, RefObject, TargetedEvent } from "preact";
import type { ChatPending } from "../../../server/chat/contract";
import type { PaneActivity } from "../../../shared/activity";
import type { PaneState } from "../../../server/herdr/state";
import { activityLabel, activitySnippet, activityTarget } from "../../activity";
import type { PaneBody } from "../../chat";
import type { PaneOutputHandle } from "../../commands";
import {
  isLiveOutputAgent,
  liveOutputTurn,
  type LiveOutputAgent,
  type LiveOutputTurn,
} from "../../output";
import type { CompactionEcho, CompactionRun } from "../../pane/use-compaction-echo";
import { useOutputFollow } from "../../pane/use-output-follow";

// 出力のセクションが読む状態。追従はスクロール領域を持ち、会話・入力欄・確認の
// 変化を契機にするので、それらの値は親から受け取る。
type DetailOutputOptions = {
  pane: PaneState;
  // 会話か端末か。追従の契機と、生成中の本文を出すかの判断に使う。
  body: PaneBody;
  // 会話のスナップショットが届いたか。届く前にスクロール位置を戻さない。
  chatLoaded: boolean;
  pendingView: ChatPending | null;
  chatHidden: boolean;
  launching: boolean;
  compact: boolean;
  replying: boolean;
  stopping: boolean;
  failed: boolean;
  output: string | null;
  revealLength: number | undefined;
  pendingCount: number;
  activity: PaneActivity | null;
  compacting: boolean;
  notice: string | null;
  compactionRun: CompactionRun | null;
  compactionEcho: CompactionEcho | null;
  confirmation: { id: string } | null;
  scroller: RefObject<HTMLDivElement | null>;
  quoting: RefObject<boolean>;
  outputRef: Ref<PaneOutputHandle>;
  // クリア後の読み直しを、出力の購読へ伝える。
  requestOutputRefresh: () => void;
};

export type DetailOutput = {
  atBottom: boolean;
  // 送信が通ったときなど、明示的に最新へ戻す。
  setPinned: (next: boolean) => void;
  jumpToLatest: () => void;
  onScroll: (event: TargetedEvent<HTMLDivElement, Event>) => void;
  // 会話を出している間だけ、生成中の端末を下に重ねる。
  previewLiveOutput: boolean;
  outputTurn: LiveOutputTurn | null;
  liveOutputAgent: LiveOutputAgent | null;
  // 手動で畳んだターン。ツリーや質問でプレビューを外しても、同じターンなら選択を保つ。
  collapsedOutputTurn: string | null;
  setCollapsedOutputTurn: (turn: string | null) => void;
  livePhase: string | null;
  liveThought: string;
  liveTarget: string;
  liveTokPerSecond: number | null;
  outputEmpty: boolean;
};

export function useDetailOutput(options: DetailOutputOptions): DetailOutput {
  const {
    pane,
    body,
    chatLoaded,
    pendingView,
    chatHidden,
    launching,
    compact,
    replying,
    stopping,
    failed,
    output,
    revealLength,
    pendingCount,
    activity,
    compacting,
    notice,
    compactionRun,
    compactionEcho,
    confirmation,
    scroller,
    quoting,
    outputRef,
    requestOutputRefresh,
  } = options;
  // 意味は DetailOutput の collapsedOutputTurn が持つ。
  const [collapsedOutputTurn, setCollapsedOutputTurn] = useState<string | null>(null);
  const outputEmpty = output !== null && output.trim() === "";
  const liveOutputAgent = isLiveOutputAgent(pane.agent) ? pane.agent : null;
  const previewLiveOutput =
    liveOutputAgent !== null &&
    body.kind === "chat" &&
    !chatHidden &&
    !launching &&
    pendingView === null;
  const outputTurn = previewLiveOutput && !failed ? liveOutputTurn(pane, body, stopping) : null;
  const content = body.kind === "chat" ? body.snapshot.messages : output;

  // 確認が変わったら、確認カードの先頭から読ませる。
  useLayoutEffect(() => {
    if (confirmation !== null && scroller.current) scroller.current.scrollTop = 0;
  }, [confirmation?.id]);

  const { atBottom, setPinned, jumpToLatest, onScroll } = useOutputFollow({
    scroller,
    paneId: pane.id,
    conversation: body.kind === "chat",
    contentReady: chatLoaded && body.kind === "chat",
    quoting,
    outputRef,
    requestOutputRefresh,
    content,
    replying,
    pendingCount,
    revealLength,
    notice,
    compactionRun,
    compactionEcho,
    confirmation,
  });

  // 圧縮中は hwc のローカル表示が正。拡張の段階と重ねない。
  const livePhase = compacting || activity === null ? null : activityLabel(activity);
  const liveThought = compacting || activity === null ? "" : activitySnippet(activity.text);
  const liveTarget = compacting || activity === null ? "" : activityTarget(pane.agent, activity);
  // 低いセルは会話へ高さを回すので、速度は通常セルでだけ出す。
  const liveTokPerSecond =
    compacting || compact || activity === null ? null : activity.tokPerSecond;

  return {
    atBottom,
    setPinned,
    jumpToLatest,
    onScroll,
    previewLiveOutput,
    outputTurn,
    liveOutputAgent,
    collapsedOutputTurn,
    setCollapsedOutputTurn,
    livePhase,
    liveThought,
    liveTarget,
    liveTokPerSecond,
    outputEmpty,
  };
}
