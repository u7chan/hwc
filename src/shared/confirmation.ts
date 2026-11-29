import type { FolderTrustAgent } from "./agents";

export type FolderTrustInteraction = {
  kind: "folder-trust";
  id: string;
  agent: FolderTrustAgent;
  directory: string;
  submitted: boolean;
};

// Web から答えられる承認の操作。承認は Enter、拒否は Esc を 1 回だけ送る。
export type PermissionDecision = "approve" | "reject";

// ツールの実行前に出る承認（permission prompt）。フォルダ信頼確認と同じく、BFF が画面から
// 読めたものだけを載せる。id は同じ画面が続く間だけ変わらない。
export type PermissionInteraction = {
  kind: "permission";
  id: string;
  // Web から答えられるエージェント。今は agy だけ（docs/adr/antigravity-integration.md）。
  agent: "agy";
  // 実行しようとしているコマンド。画面の `Requesting permission for:` から読んだ、
  // 折り返しを 1 行にしたもの。表示専用で、送るキーはここから作らない。
  command: string;
  submitted: boolean;
};

export type PaneInteraction = FolderTrustInteraction | PermissionInteraction | { kind: "terminal" };
