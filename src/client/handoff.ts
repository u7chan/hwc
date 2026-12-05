import type { HandoffResult } from "../shared/handoff";

// 「送らなかった」と「分からない」を取り違えさせない。分からないときに再送を促すと、
// 同じ引継ぎ文が 2 回届き得る。
export function handoffNotice(result: HandoffResult): string | null {
  if (result.result === "sent") return null;
  if (result.result === "unknown") {
    return "引継ぎ文が届いたか確認できませんでした。重複を避けるため再送はしません。会話を見て、届いていなければ入力欄から伝えてください。";
  }
  if (result.reason === "no_pending") {
    return "引継ぎ文は送りませんでした。送り直せる引継ぎ文が残っていません。もう送られているか、新しいペインの状態が起動のときと変わっています。";
  }
  const why = (() => {
    switch (result.reason) {
      case "rejected":
        return "新しいエージェントが受け付けませんでした。初回の確認画面などで止まっていないか、端末出力を確かめてください。";
      case "not_git":
      case "different_checkout":
        return "引継ぎ元と同じ Git のチェックアウトで開けたことを確かめられませんでした。";
      case "source_working":
      case "changed":
        return "引継ぎ元か新しいペインの状態が、起動のときと変わっています。";
      case "empty_chat":
      case "no_chat":
        return "引継ぎ元に渡せる会話がありませんでした。";
      case "slow":
        return "新しいペインの確認に時間がかかったため、送る前に打ち切りました。時間をおいてもう一度お試しください。";
      default:
        return "会話か作業ツリーを読めませんでした。";
    }
  })();
  return `引継ぎ文は送っていません。${why}エージェントは起動しています。`;
}

// 送っていないと確定した拒否だけ。期限切れなど、届いたか分からない結果では送り直させない
// （重複を避ける）。
export function canRetryHandoff(result: HandoffResult): boolean {
  return result.result === "skipped" && (result.reason === "rejected" || result.reason === "slow");
}
