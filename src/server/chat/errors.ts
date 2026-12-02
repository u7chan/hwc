// 会話を読めないのは一時的なことが多い（セッション未作成、エージェント未起動、API 停止）。
// 呼び出し側は端末出力へフォールバックする。
export class ChatUnavailableError extends Error {}

// セッションはあるが、まだ transcript が無い。起動直後の Claude と、最初の送信前の会話が
// これにあたる。読めない・壊れているとは違うので、呼び出し側は空の会話として扱える。
export class ChatMissingError extends ChatUnavailableError {}
