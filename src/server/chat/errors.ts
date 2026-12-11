// 会話を読めないのは一時的なことが多い（セッション未作成、エージェント未起動、API 停止）。
// 呼び出し側は端末出力へフォールバックする。
export class ChatUnavailableError extends Error {}

// サービスが HTTP の失敗で答えた。呼び出し側が 404 や 409 を「もう無い」と読み分けられるよう、
// status を持つ。
export class ChatServiceStatusError extends ChatUnavailableError {
  constructor(readonly status: number) {
    super(`opencode service answered ${status}`);
  }
}

// セッションはあるが、まだ transcript が無い。起動直後の Claude と、最初の送信前の会話が
// これにあたる。読めない・壊れているとは違うので、呼び出し側は空の会話として扱える。
export class ChatMissingError extends ChatUnavailableError {}

// セッションのモデルが、切り替えの候補を確かめたモデルと違う。書くと、別のモデルへ戻してしまう。
export class ChatModelChangedError extends Error {}

// ファイルが無いこと（ENOENT）だけを「未作成」として扱う。権限や I/O の失敗は読めない側。
export function isEnoent(error: unknown): boolean {
  return (
    typeof error === "object" && error !== null && (error as { code?: unknown }).code === "ENOENT"
  );
}
