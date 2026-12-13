import { isAbsolute } from "node:path";
import { endpointResumeReport, recordEndpointSession } from "./chat/claude-endpoint";
import { applyHook } from "./chat/claude-sidecar";
import { applySwitchHook } from "./chat/claude-switch";
import { request } from "./herdr/socket";

// Claude Code の hook として起動され、応答待ちの sidecar を書き、モデルの切り替えを許可・記録する
// （docs/adr/claude-integration.md）。hook の失敗は Claude の操作を止めない。どんな入力でも 0 で
// 終わる。stdout に JSON を出すと hook の判定として解釈されるので、許可を返す PreModelSwitch
// 以外では何も書かない。
const [root, switches, endpointSessions, endpointSettings, endpointModel] = process.argv.slice(2);

try {
  if (root !== undefined && isAbsolute(root)) {
    const input: unknown = JSON.parse(await Bun.stdin.text());
    await applyHook(root, input, Date.now());
    if (switches !== undefined && isAbsolute(switches)) {
      const output = await applySwitchHook(switches, input, Date.now());
      if (output !== null) process.stdout.write(output);
    }
    if (endpointSessions !== undefined && isAbsolute(endpointSessions)) {
      await recordEndpointSession(endpointSessions, input);
    }
    const paneId = process.env.HERDR_PANE_ID;
    // Herdr の外で動く Claude には、差し替える復元が無い。
    if (endpointSettings && endpointModel && paneId && process.env.HERDR_SOCKET_PATH) {
      const report = endpointResumeReport(input, {
        paneId,
        settings: endpointSettings,
        model: endpointModel,
        seq: Date.now(),
      });
      if (report !== null) await request("pane.report_agent", report, { timeoutMs: 2_000 });
    }
  }
} catch {
  // 状態ディレクトリへ書けない・入力が壊れている。カードが出ないだけで、端末出力に戻る。
  // 切り替えは許可されず、CLI の確認ダイアログが開く。Herdr へ届かなければ、再起動後の復元に
  // 起動設定が付かない。
}
