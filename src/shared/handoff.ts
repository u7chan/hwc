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
  | "rejected";

// unknown は送ったか分からない（期限切れなど）。自動で再送しない。
export type HandoffResult =
  | { result: "sent" }
  | { result: "skipped"; reason: HandoffSkip }
  | { result: "unknown" };
