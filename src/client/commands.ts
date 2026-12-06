import {
  type AgentCommandId,
  commandText,
  isCompactCommand,
  isNewSessionCommand,
  isOpencodeCommand,
} from "../shared/agent-commands";
import type { ChatContext, ChatSnapshot } from "../server/chat/contract";
import type { PaneState } from "../server/herdr/state";
import { agentGlyph } from "./labels";

export type CommandId = AgentCommandId;

export { commandText, isCompactCommand, isNewSessionCommand };

type AgentCommand = { label: string; text: string };

// ペインへ送る文字列は shared が持つ。ここは画面に出すラベルだけを足す。
export const AGENT_COMMANDS: Readonly<Record<CommandId, AgentCommand>> = {
  new: { label: "新しい会話", text: commandText("new") },
  compact: { label: "会話を圧縮", text: commandText("compact") },
};

const COMMAND_IDS: readonly CommandId[] = ["new", "compact"];

// /new は 5 つの CLI が持つ（agy では /clear も同じ会話を始め直す）。/compact は、圧縮の
// 区切りを会話から読めない agy だけ出さない。読めないと、圧縮済みの判定も完了の表示も
// 作れない。generic とシェル（agent が null）はどちらも持たない。
const NEW_SESSION_AGENTS: ReadonlySet<string> = new Set([
  "pi",
  "claude",
  "codex",
  "opencode",
  "agy",
]);
const COMPACT_AGENTS: ReadonlySet<string> = new Set(["pi", "claude", "codex", "opencode"]);

// pi の keepRecentTokens の既定値の写し。pi 側が変われば追随が要る。
// 履歴が小さいと /compact は失敗し、hwc には結果が来ない。
const COMPACT_MIN_TOKENS = 20000;

// セルの外にあるメニューから、ポーリングを待たず出力を読み直す。
export type PaneOutputHandle = {
  refreshOutput: () => void;
};

export function supportsCommand(id: CommandId, pane: PaneState): boolean {
  const agents = id === "new" ? NEW_SESSION_AGENTS : COMPACT_AGENTS;
  return agents.has(agentGlyph(pane.agent));
}

export function startsNewSession(
  pane: PaneState,
  snapshot: ChatSnapshot | null,
  text: string,
  attachments: readonly string[],
): boolean {
  const agent = agentGlyph(pane.agent);
  return (
    (pane.chat || snapshot !== null) &&
    attachments.length === 0 &&
    supportsCommand("new", pane) &&
    isNewSessionCommand(text) &&
    (agent !== "opencode" || isOpencodeCommand(text, attachments.length))
  );
}

// pi は直前のエントリが compaction のとき、手動 /compact を Already compacted で即失敗する。
// 返ってきた messages の後ろに compaction がある（後ろに発話がない）状態を圧縮済みとみなす。
export function compactAlreadyDone(snapshot: ChatSnapshot): boolean {
  return snapshot.compaction !== null && snapshot.compaction.index === snapshot.messages.length;
}

export const COMPACTED_NOTICE = "会話は圧縮済みです";

export type CommandBlockReason = "empty" | "history" | "compacted";

export const COMMAND_BLOCK_NOTES: Readonly<Record<CommandBlockReason, string>> = {
  empty: "会話が始まると使えます",
  history: "会話が小さいうちは圧縮できません",
  compacted: COMPACTED_NOTICE,
};

export function compactHistoryBlocked(context: ChatContext | null): boolean {
  const tokens = context === null ? null : context.tokens;
  return tokens !== null && tokens < COMPACT_MIN_TOKENS;
}

// 会話のスナップショットが読めていて、まだ何も無い状態。空の会話では /new は同じ空の
// セッションを作り直すだけで、/compact は対象が無い。snapshot が無いとき（読み込み前、
// 会話を持たない CLI）は空かどうか分からないので、空とは扱わない。
export function conversationEmpty(snapshot: ChatSnapshot | null): boolean {
  return snapshot !== null && snapshot.messages.length === 0 && snapshot.compaction === null;
}

export function commandLabel(id: CommandId): string {
  return AGENT_COMMANDS[id].label;
}

// 送信は { text, keys: ["enter"] } の 1 回なので、途中の改行は TUI の途中送信に
// なり得る。指示は 1 行に畳んでから渡す。
function singleLine(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

export function commandSendText(id: CommandId, draft: string): string {
  const base = commandText(id);
  if (id !== "compact") return base;
  const instructions = singleLine(draft);
  return instructions === "" ? base : `${base} ${instructions}`;
}

// compact のチップ中は入力欄が指示の入力になるので、打っても解除しない。
export function chipOnInput(chip: CommandId | null): CommandId | null {
  return chip === "compact" ? chip : null;
}

// tokens が null（compaction 直後など）は判定できないので押せる側に倒す。
export function commandAvailable(
  id: CommandId,
  pane: PaneState,
  snapshot: ChatSnapshot | null,
): boolean {
  if (pane.agentStatus === "working") return false;
  if (!supportsCommand(id, pane)) return false;
  if (conversationEmpty(snapshot)) return false;
  if (id !== "compact") return true;
  if (snapshot !== null && compactAlreadyDone(snapshot)) return false;
  return !compactHistoryBlocked(snapshot?.context ?? null);
}

// メニューの項目ごとに、押せない理由を返す。空の会話では 2 つとも使えないので、
// compact だけの理由より先に返す。new は履歴の大きさに依存しない。
export function commandBlockReasonFor(
  id: CommandId,
  snapshot: ChatSnapshot | null,
): CommandBlockReason | null {
  if (conversationEmpty(snapshot)) return "empty";
  if (id !== "compact") return null;
  if (snapshot !== null && compactAlreadyDone(snapshot)) return "compacted";
  if (compactHistoryBlocked(snapshot?.context ?? null)) return "history";
  return null;
}

// 空白が入った時点でコマンドではなく本文（`/compact 指示` など）。iOS が先頭を
// 大文字にしても候補が出るよう、比較は小文字で行う。
function matchCommands(draft: string): readonly CommandId[] {
  const typed = draft.toLowerCase();
  if (!typed.startsWith("/") || /\s/.test(typed)) return [];
  return COMMAND_IDS.filter((id) => commandText(id).startsWith(typed));
}

// 実行中は候補を出さない。走っている会話へ割り込ませない。
export function commandCandidates(
  pane: PaneState,
  draft: string,
  snapshot: ChatSnapshot | null,
): readonly CommandId[] {
  return matchCommands(draft).filter((id) => commandAvailable(id, pane, snapshot));
}
