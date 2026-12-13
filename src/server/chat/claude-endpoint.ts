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

export async function isEndpointSession(root: string, sessionId: string): Promise<boolean> {
  if (!SESSION_ID.test(sessionId)) return false;
  return stat(join(root, sessionId)).then(
    (info) => info.isFile(),
    () => false,
  );
}
