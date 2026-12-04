import { join } from "node:path";
import { startFakeHerdr } from "./fake-herdr";
import { e2eStateDir } from "./fixtures/scenario";
import { opencodeUsageEnv } from "./opencode-usage-env";

const fake = await startFakeHerdr();

// 実 Herdr・実 pi セッション・実ホームへ行かないよう、BFF の継ぎ目をすべて架空側へ向ける。
process.env.HERDR_SOCKET_PATH = fake.socketPath;
process.env.HWC_E2E_GIT_STATE = join(fake.root, "git-state.json");
process.env.HWC_STATE_DIR = e2eStateDir(fake.root);
process.env.HWC_OPENCODE_SERVICE = join(fake.root, "opencode", "service.json");
// 通知のテストは実 Discord へ送らない。送信内容は架空の一時ファイルに記録される。
process.env.HWC_E2E_DISCORD_WEBHOOK_SINK = join(fake.root, "discord-webhook.jsonl");
process.env.HWC_REVISION = "e2e";
process.env.HWC_NO_OPEN = "1";
process.env.PATH = `${join(fake.root, "bin")}:${process.env.PATH ?? ""}`;
process.env.PI_CODING_AGENT_DIR = join(fake.root, "agent");
process.env.CODEX_HOME = join(fake.root, "codex");
// Antigravity の会話も架空の root だけを読む。実ホームの ~/.gemini は見ない。
process.env.HWC_AGY_HOME = join(fake.root, "agy");
// Claude の transcript も架空の root だけを読む。実ホームの ~/.claude は見ない。
process.env.CLAUDE_CONFIG_DIR = join(fake.root, "claude");
// グローバルスキルも架空のホームだけを読む。実ホームのスキルを画面に出さない。
process.env.HWC_SKILLS_HOME = join(fake.root, "home");
// 偽の agy は、この変数の有無で利用枠の読み取りとモデル候補の取得を見分ける。継ぐと、候補の取得も
// calls.log に記録される。
delete process.env.AGY_CLI_DISABLE_AUTO_UPDATE;
// OpenCode Go の利用枠は、本物のキーを本物の URL へ送り得る。架空の取得先と opencode.db を揃えられない
// ときは、BFF を import せずに止める。
try {
  Object.assign(process.env, await opencodeUsageEnv({ root: fake.root, ...fake.opencodeUsage }));
} catch (error) {
  console.error(`hwc e2e: ${error instanceof Error ? error.message : "usage env failed"}`);
  await fake.close().catch(() => {});
  process.exit(1);
}
process.env.HOST = "127.0.0.1";
process.env.PORT ??= "31000";

let closing = false;
const shutdown = async () => {
  if (closing) return;
  closing = true;
  await fake.close().catch(() => {});
  process.exit(0);
};
process.on("SIGINT", () => void shutdown());
process.on("SIGTERM", () => void shutdown());

console.log(`hwc e2e fixture: ${fake.root}`);
console.log(`hwc e2e socket: ${fake.socketPath}`);

await import("../src/server.ts");
