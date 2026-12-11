import type { PaneState } from "../server/herdr/state";
import { isAgentEffort, isAgentModel } from "../shared/agents";
import { type EffortChoices, supportsEffortSwitch } from "../shared/effort-switch";
import { waitingBlockReason } from "./model-switch";

// 切り替えられるのは、会話を読める pi と OpenCode のペインが待機しているときだけ。
export function effortSwitchBlockReason(pane: PaneState): string | null {
  if (!supportsEffortSwitch(pane.agent) || !pane.chat) return "このペインでは使えません";
  return waitingBlockReason(pane);
}

// 形が合わなければ null。選べる値が空のモデル（effort に対応しない）は、そのまま返す。
export function toEffortChoices(value: unknown): EffortChoices | null {
  if (typeof value !== "object" || value === null) return null;
  const { model, effort, efforts } = value as {
    model?: unknown;
    effort?: unknown;
    efforts?: unknown;
  };
  if (!isAgentModel(model)) return null;
  if (effort !== null && !isAgentEffort(effort)) return null;
  if (!Array.isArray(efforts) || !efforts.every(isAgentEffort)) return null;
  return {
    model: { provider: model.provider, id: model.id },
    effort,
    efforts: [...new Set(efforts)],
  };
}

// 選べる effort を読めなかったときの案内。409 は、会話にまだモデルが載っていない（pi は最初の
// 発言までセッションを書かない）。
export function effortChoicesNote(status: number): string {
  return status === 409
    ? "会話が始まっていないため、まだ切り替えられません。最初の発言を送ってから、もう一度お試しください。"
    : "エフォートを取得できませんでした。";
}

// pi は、端末の入力欄に文字が残っていると `/thinking` がその文字の続きになるので送らない。
export function effortFailureNotice(status: number, error: string | null): string {
  if (status === 400) return "選んだ内容は使えません。選び直してください。";
  if (status === 409 && error === "input_not_empty") {
    return "端末の入力欄に文字が残っています。消してから、もう一度お試しください。";
  }
  // 候補はダイアログを開いたときのモデルのもの。選び直しは開き直して読み直す。
  if (status === 409 && error === "model_changed") {
    return "モデルが変わっていました。開き直してから、もう一度お試しください。";
  }
  if (status === 409) return "今は切り替えられません。応答が終わってから、もう一度お試しください。";
  if (error === "start_too_late")
    return "時間がかかり、切り替えを始められませんでした。もう一度お試しください。";
  // 状態や画面を確かめられず、何も送っていない。「端末で確かめる」とは言わない。
  if (error === "herdr_unavailable" || error === "screen_unreadable") {
    return "状態を確認できず、切り替えを始めていません。もう一度お試しください。";
  }
  return "切り替えを確認できませんでした。端末で確かめてください。";
}
