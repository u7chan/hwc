// 架空の Codex の承認（permission prompt）。実機（Codex CLI 0.173.0 / Herdr 0.9.5）の画面を
// 写したもの（docs/adr/codex-integration.md）。BFF が読む行頭と末尾の語（タイトル、
// `› 1. Yes, proceed (y)`、2 番の選択肢、`3. No, ...`、フッター）は実物と同じにする。

// 承認待ちのペインの会話。会話を持つ Codex のペインとして扱う（chat が true）。
export const CODEX_PERMISSION_THREAD = "thread_permission_demo";

export const CODEX_PERMISSION_COMMAND =
  "/opt/hwc-demo/bin/gh-demo.sh pr.create /opt/hwc-demo/scratch/pr-create.json";

export const CODEX_PERMISSION_REASON = "架空の PR を作成して、Web の通知の表示を確認します。";

// 承認すると実行が始まり、ダイアログは消える（この後コマンドの出力に変わる）。
export const CODEX_PERMISSION_CLEARED =
  "✔ You approved codex to run /opt/hwc-demo/bin/gh-demo.sh this time\n";

// 拒否（Esc）は会話を中断する。実機と同じく、承認済みの行とは別の行になる。
export const CODEX_PERMISSION_REJECTED =
  "✗ You canceled the request to run /opt/hwc-demo/bin/gh-demo.sh\n\n■ Conversation interrupted\n";

// 端末幅でコマンドと 2 番の選択肢が折り返された画面。折り返した続きの行は、
// 実物と同じく字下げしない（2 番の続きだけは選択肢の字下げに揃う）。
export const CODEX_PERMISSION_SCREEN = [
  "• Running /opt/hwc-demo/bin/gh-demo.sh pr.create",
  "",
  "",
  "  Would you like to run the following command?",
  "",
  "  Environment: local",
  "",
  "  Reason: 架空の PR を作成して、Web の通知の表示を確認します。",
  "",
  "  $ /opt/hwc-demo/bin/gh-demo.sh pr.create",
  "  /opt/hwc-demo/scratch/pr-create.json",
  "",
  "",
  "› 1. Yes, proceed (y)",
  "  2. Yes, and don't ask again for commands that start with",
  "     `/opt/hwc-demo/bin/gh-demo.sh pr.create` (p)",
  "  3. No, and tell Codex what to do differently (esc)",
  "",
  "  Press enter to confirm or esc to cancel",
  "",
].join("\n");

// コマンド本文（heredoc）に、承認メニューのフッターと同じ行が入った画面。実メニューの
// フッターは末尾にある。実メニューのフッターだけを欠いた部分描画では、本文のフッターを
// 実メニューのものと誤認しないことを確かめる。
export const CODEX_PERMISSION_BODY_FOOTER_SCREEN = [
  "  Would you like to run the following command?",
  "  Environment: local",
  "  Reason: heredoc の承認",
  "  $ cat <<'EOF'",
  "  Press enter to confirm or esc to cancel",
  "  EOF",
  "",
  "› 1. Yes, proceed (y)",
  "  2. Yes, and don't ask again for commands that start with `cat <<'EOF'` (p)",
  "  3. No, and tell Codex what to do differently (esc)",
  "",
  "  Press enter to confirm or esc to cancel",
].join("\n");
