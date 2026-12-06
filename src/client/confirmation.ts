import type { PaneState } from "../server/herdr/state";
import { supportsFolderTrust, supportsPermission } from "../shared/agents";
import type { PaneInteraction } from "../shared/confirmation";

// "changed" は、回答の直前に画面が変わっていて BFF がキーを送っていない状態。
// 結果不明の "failed" と分け、表示を読み直したうえで押し直せるようにする。
export type ConfirmationAttempt = "sending" | "waiting" | "failed" | "changed";

// 画面を占める確認の種類。`confirm` はフォルダ信頼、`permission` はツール実行の承認。
export type ConfirmationView = "confirm" | "permission" | "terminal" | "normal";

export function confirmationView(props: {
  pane: Pick<PaneState, "agent" | "chat" | "agentStatus">;
  interaction: PaneInteraction | null;
  dismissedId: string | null;
  failed: boolean;
  // 会話の末尾に応答待ちのカードがあるか。カードから答えられる pi は端末へ倒さない。
  pending: boolean;
}): ConfirmationView {
  if (!supportsFolderTrust(props.pane.agent)) return "normal";
  // 会話が始まった Claude に信頼確認は出ない。起動時に読んだ interaction が端末出力の取得に
  // 残っていても使わない。使うと、承認待ちから開いた端末で会話へ戻る導線が消える。
  if (props.pane.agent === "claude" && props.pane.chat) return "normal";
  // agy の質問カード。BFF が端末のダイアログと重ねて確かめた待ちだけが pending になり、Herdr の
  // 状態とは独立に出る。カードから「端末出力を見る」で切り替えたとき、端末出力の読み取りは
  // ダイアログを terminal と返すが、ここで normal にしないと会話へ戻る導線（waiting）まで消える。
  // 入力は composerDisabled と BFF の confirmation_pending が止める。
  if (props.pane.agent === "agy" && props.pending) return "normal";
  if (props.interaction?.kind === "terminal") return "terminal";
  if (props.interaction?.kind === "folder-trust") {
    // 読めなかった信頼確認は端末へ倒す。
    if (props.failed) return "terminal";
    return props.interaction.id === props.dismissedId ? "terminal" : "confirm";
  }
  // Claude の質問と承認は会話のカードと「応答待ち」の案内で扱う。端末へ倒すのは信頼確認だけ。
  if (props.pane.agent === "claude") return "normal";
  if (props.interaction?.kind === "permission") {
    // 承認は画面から読めたものだけが interaction になる。読めていれば、端末へ倒さず
    // カードから答えられる。ターミナルへ切り替えた確認は同じ間だけ端末へ倒す。
    // 種別が変わったペインへ、前のエージェントの承認を送らない。
    if (
      props.failed ||
      !supportsPermission(props.pane.agent) ||
      props.interaction.agent !== props.pane.agent
    )
      return "terminal";
    return props.interaction.id === props.dismissedId ? "terminal" : "permission";
  }
  // 質問カードは会話から読める。端末出力の取得に失敗しても、カードがあるなら会話を出す。
  // 信頼確認（confirm）と interaction: terminal は上の判定を変えない。
  if (props.pane.agent === "pi" && props.pane.agentStatus === "blocked" && props.pending) {
    return "normal";
  }
  if (props.failed) return "terminal";
  if (props.pane.agentStatus !== "blocked") return "normal";
  return "terminal";
}
