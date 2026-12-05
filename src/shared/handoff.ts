// 引継ぎ文を送らなかった理由。起動の失敗はここに含めず、起動 API の従来の失敗で返す。
export type HandoffSkip =
  | "same_pane"
  | "no_chat"
  | "source_working"
  | "not_git"
  | "different_checkout"
  | "empty_chat"
  | "unreadable"
  | "changed"
  | "rejected"
  // 送る前の確認に時間がかかり、応答の予算を使い切った。送っていない。
  | "slow"
  // 利用者が送り直そうとしたときだけ返る。BFF に送り直せる本文が残っていない。
  | "no_pending";

// unknown は送ったか分からない（期限切れなど）。自動で再送しない。
export type HandoffResult =
  | { result: "sent" }
  | { result: "skipped"; reason: HandoffSkip }
  | { result: "unknown" };
