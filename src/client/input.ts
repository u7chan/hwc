import type { PaneState } from "../server/herdr/state";
import { AGENT_LABELS } from "../shared/agents";

// ソフトキーボードには Shift が無い。Enter を送信に固定すると、タッチ端末では改行できない。
// 送信はボタンに任せ、Enter は 1 行足すだけにする。
export function enterInsertsNewline(match: (query: string) => boolean): boolean {
  return match("(pointer: coarse)");
}

// Enter を主ボタン（送信・次へ）に使うか。修飾キー付きは改行に残し、変換確定中の Enter は
// 押させない（日本語入力の確定で送信してしまう）。タッチ端末はソフトキーボードに Shift が
// 無いので、enterInsertsNewline に従って改行のままにする。
export function enterSubmits(
  event: Pick<KeyboardEvent, "shiftKey" | "isComposing" | "keyCode">,
  touchNewline: boolean,
): boolean {
  if (event.isComposing || event.keyCode === 229) return false;
  return !event.shiftKey && !touchNewline;
}

// `@` の候補は ↑↓ / Tab / Enter で選ぶ前提で、主ポインタが粗い端末には出さない。
// 指でタップすると本文がフォーカスを失い、ソフトキーボードが閉じてしまう。
export function projectMentionAllowed(match: (query: string) => boolean): boolean {
  return !match("(pointer: coarse)");
}

// 入力欄を閉じるか。Claude は質問・承認の待ちで、pi は質問の待ちで blocked になり、
// その間の TUI はダイアログが入力を受け取る。hwc の本文がダイアログへ流れないよう、
// 入力欄ごと閉じる。readOnly（folder trust）と違い、本文は端末出力のままにする
// （Issue #335、docs/adr/pi-integration.md）。agy の質問は Herdr の blocked に頼れないので、
// カードが出ている間（waiting）を閉じる条件にする（docs/adr/antigravity-integration.md）。
export function composerDisabled(pane: PaneState, readOnly: boolean, waiting = false): boolean {
  return (
    readOnly ||
    waiting ||
    ((pane.agent === "claude" || pane.agent === "pi") && pane.agentStatus === "blocked")
  );
}

// 応答待ちの表示に使うエージェント名。pi は CLI の名前のまま、小文字で出す。
export function waitingAgentName(agent: PaneState["agent"]): string {
  if (agent === "pi") return "pi";
  return agent === "agy" ? AGENT_LABELS.agy : AGENT_LABELS.claude;
}

// + メニュー・添付（貼り付け・ドロップ）・`@` のプロジェクト候補を使えるか。
// Antigravity と Codex は最初のターンまで会話 ID が付かず pane.chat が false のままなので、
// 会話の有無ではなくエージェントの有無で判定する（シェルには添付やプロジェクト候補を出さない）。
export function canUseComposerTools(
  pane: PaneState,
  options: { launchBlocked: boolean; inputDisabled: boolean; editing: boolean },
): boolean {
  return (
    pane.agent !== null && !options.launchBlocked && !options.inputDisabled && !options.editing
  );
}

export type Insertion = {
  text: string;
  caret: number;
};

// 選択範囲を置き換え、前後の語とくっつかないよう必要なら空白を足す。キャレットは
// 入れた文字列の直後（後ろに足した空白の手前）に置く。範囲の検証は呼び出し側で行う。
export function insertAtSelection(
  draft: string,
  start: number,
  end: number,
  inserted: string,
): Insertion {
  const before = draft.slice(0, start);
  const after = draft.slice(end);
  const lead = before !== "" && !/\s$/.test(before) ? " " : "";
  const trail = after !== "" && !/^\s/.test(after) ? " " : "";
  return {
    text: `${before}${lead}${inserted}${trail}${after}`,
    caret: before.length + lead.length + inserted.length,
  };
}
