import type { RefObject } from "preact";
import { ArrowDownIcon } from "../icons";
import type { LiveOutputAgent, LiveOutputTurn } from "../output";
import { LiveOutput } from "../pane/live-output";
import { LiveStatus } from "../pane/live-status";
import { TerminalOutput } from "../pane/terminal-output";
import type { MessageReveal } from "../reveal";
import { SelectionToolbar, type SelectionToolbarState } from "../SelectionToolbar";
import { selectionCopyText } from "../selection-copy";

// 会話を持たないペイン（シェル・起動前・閲覧のみ）の端末出力。
export function TerminalSection(props: {
  waiting: boolean;
  onBack: () => void;
  truncated: boolean;
  failed: boolean;
  output: string | null;
  empty: boolean;
  scheme: "light" | "dark";
}) {
  return (
    <TerminalOutput
      waiting={props.waiting}
      onBack={props.onBack}
      truncated={props.truncated}
      failed={props.failed}
      output={props.output}
      empty={props.empty}
      scheme={props.scheme}
    />
  );
}

// 生成中の端末と、実行中の段階。会話の下に重ねる。
export function LiveSection(props: {
  paneId: string;
  liveOutputAgent: LiveOutputAgent | null;
  previewLiveOutput: boolean;
  screen: string | null;
  turn: LiveOutputTurn | null;
  scheme: "light" | "dark";
  collapsedTurn: string | null;
  onCollapseChange: (turnKey: string | null) => void;
  // 会話を出しているか。端末出力の間は段階の行を出さない。
  chatOpen: boolean;
  replying: boolean;
  compacting: boolean;
  divider: boolean;
  phase: string | null;
  thought: string;
  target: string;
  elapsedMs: number | null;
  stopping: boolean;
  showThought: boolean;
  tokPerSecond: number | null;
  onCancelCompaction: () => void;
}) {
  return (
    <>
      {props.previewLiveOutput && props.liveOutputAgent !== null ? (
        <LiveOutput
          key={props.paneId}
          agent={props.liveOutputAgent}
          screen={props.screen}
          turn={props.turn}
          scheme={props.scheme}
          collapsedTurn={props.collapsedTurn}
          onCollapseChange={props.onCollapseChange}
        />
      ) : null}
      {props.chatOpen ? (
        <LiveStatus
          open={props.replying || props.compacting}
          divider={props.divider}
          phase={props.phase}
          thought={props.thought}
          target={props.target}
          elapsedMs={props.elapsedMs}
          compacting={props.compacting}
          stopping={props.stopping}
          showThought={props.showThought}
          tokPerSecond={props.tokPerSecond}
          onCancelCompaction={props.onCancelCompaction}
        />
      ) : null}
    </>
  );
}

// スクロール領域に重ねる、追従の見た目と操作。初期表示・差し替え・確認の間は出さない。
export function ScrollOverlay(props: {
  // ツリーの重なりかプレビューを出しているか。
  hidden: boolean;
  reveal: MessageReveal | null;
  atBottom: boolean;
  jumpToLatest: () => void;
  // 確認を出している間は、最新へのボタンを出さない。
  confirmation: boolean;
  selection: SelectionToolbarState | null;
  canQuote: boolean;
  onQuote: () => void;
  onExited: () => void;
  scroller: RefObject<HTMLDivElement | null>;
}) {
  return (
    <>
      {/* 逐次表示の先端を背景へ溶かす。読み返しで上へ離れたら出さない。 */}
      {props.hidden || props.reveal === null || !props.atBottom ? null : (
        <div class="hwc-output-fade" aria-hidden="true" />
      )}
      {props.hidden || props.confirmation ? null : (
        <button
          type="button"
          class="hwc-jump"
          data-visible={!props.atBottom}
          aria-label="最新へ"
          aria-hidden={props.atBottom}
          tabIndex={props.atBottom ? -1 : 0}
          onClick={props.jumpToLatest}
        >
          <ArrowDownIcon />
        </button>
      )}
      {props.hidden ? null : (
        <SelectionToolbar
          state={props.selection}
          canQuote={props.canQuote}
          onQuote={props.onQuote}
          onCopy={() => {
            const selection = document.getSelection();
            const element = props.scroller.current;
            if (selection === null || selection.rangeCount === 0 || element === null) return "";
            return selectionCopyText(element, selection.getRangeAt(0));
          }}
          onExited={props.onExited}
        />
      )}
    </>
  );
}
