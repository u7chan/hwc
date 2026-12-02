import { CODEX_PERMISSION_CLEARED, CODEX_PERMISSION_REJECTED } from "../fixtures/codex-permission";
import type { FakeContext } from "./context";
import type { SetAgentStatus } from "./workspaces";

// 架空の Codex の承認（permission prompt）。実機（Codex CLI 0.173.0）では、承認は Enter、
// 却下は Esc で、どちらもダイアログが消えて実行か中断に変わる。画面の文言は
// fixtures/codex-permission.ts が持つ。
export function createCodexPermission(ctx: FakeContext, setAgentStatus: SetAgentStatus) {
  const { outputs, revisions, broadcast } = ctx;

  const shown = (paneId: string): boolean =>
    (outputs.get(paneId) ?? "").includes("Would you like to run the following command?");

  const close = (paneId: string, key: string) => {
    outputs.set(paneId, key === "esc" ? CODEX_PERMISSION_REJECTED : CODEX_PERMISSION_CLEARED);
    revisions.set(paneId, (revisions.get(paneId) ?? 0) + 1);
    // 実 Herdr は、ダイアログが消えると blocked から idle に戻る。
    setAgentStatus(paneId, "idle");
    broadcast("pane.updated", { pane_id: paneId });
  };

  return {
    // `pane.send_keys`。承認のダイアログを持つペインだけが受ける。
    async keys(paneId: string, keys: readonly string[]): Promise<boolean> {
      if (!shown(paneId)) return false;
      for (const key of keys) {
        // 実機のダイアログは Enter と Esc だけを受け付ける。ほかのキーは画面を変えない。
        if (key === "enter" || key === "esc") {
          close(paneId, key);
          break;
        }
      }
      return true;
    },
  };
}

export type CodexPermission = ReturnType<typeof createCodexPermission>;
