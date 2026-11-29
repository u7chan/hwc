// 架空の Antigravity の承認（permission prompt）。実機（agy 1.5.20）の画面を縮めたもの
// （docs/adr/antigravity-integration.md）。BFF が読む行頭の語（`Run this command?`、
// `> 1. Yes, run command`、`4. No, cancel`、フッター、`esc to cancel`）は実物と同じにする。

// 承認待ちのペインの会話。会話を持つ agy のペインとして扱う（chat が true）。
export const AGY_PERMISSION_SESSION = "3f7a1c92-8d4e-4b51-9c2a-5e6d7f8a9b0c";

export const AGY_PERMISSION_COMMAND =
  "/opt/hwc-demo/bin/gh-demo.sh pr.create /opt/hwc-demo/scratch/pr-create.json";

// 承認すると実行が始まり、ダイアログは消える（この後コマンドの出力に変わる）。
export const AGY_PERMISSION_CLEARED = "> running gh-demo.sh pr.create\n";

export const AGY_PERMISSION_SCREEN = [
  "Command",
  "─────────────────────────────────────────────────────────",
  "",
  "Reason: Creating a pull request uploads an asset that",
  "cannot be deleted and notifies watchers.",
  "Requesting permission for:",
  "   /opt/hwc-demo/bin/gh-demo.sh",
  "pr.create",
  "/opt/hwc-demo/scratch/pr-create.json",
  "",
  "Run this command?",
  "> 1. Yes, run command",
  "  2. Yes, and always allow in this conversation for",
  "commands that start with",
  "'/opt/hwc-demo/bin/gh-demo.sh'",
  "  3. Yes, and always allow for commands that start with",
  "'/opt/hwc-demo/bin/gh-demo.sh' (Persist to",
  "settings.json)",
  "  4. No, cancel",
  "",
  "  ↑/↓ Navigate · tab Amend · ctrl+g edit/expand command",
  "esc to cancel              auto · Gemini 4 Beam · low",
  "",
].join("\n");
