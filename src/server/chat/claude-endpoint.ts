import { mkdir, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { asRecord } from "../../shared/json";
import { SESSION_ID } from "./claude-sidecar";

// 接続先へ向けて起動したセッションの印。BFF を再起動しても、そのペインではモデルとエフォートの
// 切り替えを出さない（docs/adr/model-endpoints.md）。中身は持たず、ファイルの有無だけを見る。

export function endpointSessionRoot(stateRoot: string): string {
  return join(stateRoot, "claude", "endpoint-sessions");
}

// hook プロセスが呼ぶ。接続先の起動設定だけが SessionStart を登録し、置き場を渡す。
export async function recordEndpointSession(root: string, input: unknown): Promise<void> {
  const record = asRecord(input);
  if (record?.hook_event_name !== "SessionStart") return;
  const sessionId = record.session_id;
  if (typeof sessionId !== "string" || !SESSION_ID.test(sessionId)) return;
  await mkdir(root, { recursive: true, mode: 0o700 });
  await writeFile(join(root, sessionId), "", { mode: 0o600 });
}

// Herdr がサーバーの再起動後に実行するコマンドの報告。Herdr の既定の `claude --resume <id>` は
// 起動設定を持たず、接続先の会話が Anthropic へ向く。公式の報告（会話の id と状態の判定）には
// 触れないよう、会話の id の欄は送らない（docs/adr/model-endpoints.md）。
export function endpointResumeReport(
  input: unknown,
  pane: { paneId: string; settings: string; model: string; seq: number },
): Record<string, unknown> | null {
  const record = asRecord(input);
  if (record?.hook_event_name !== "SessionStart") return null;
  // 圧縮はターンの途中でも起きる。そこで idle を報告すると、Herdr は完了の扱いにする。会話の id は
  // 変わらないので、報告し直さなくてよい。
  if (record.source === "compact") return null;
  // subagent の会話は、ペインの復元先ではない。
  if (record.agent_id !== undefined) return null;
  const sessionId = record.session_id;
  if (typeof sessionId !== "string" || !SESSION_ID.test(sessionId)) return null;
  const args = ["--resume", sessionId, "--model", pane.model, "--settings", pane.settings];
  return {
    pane_id: pane.paneId,
    source: "hwc",
    agent: "claude",
    state: "idle",
    seq: pane.seq,
    resume_argv: ["claude", ...args],
  };
}

export async function isEndpointSession(root: string, sessionId: string): Promise<boolean> {
  if (!SESSION_ID.test(sessionId)) return false;
  return stat(join(root, sessionId)).then(
    (info) => info.isFile(),
    () => false,
  );
}
