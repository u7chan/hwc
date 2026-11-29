import { AGY_PERMISSION_CLEARED } from "../fixtures/agy-permission";
import type { FakeContext } from "./context";
import type { SetAgentStatus } from "./workspaces";

// 架空の Antigravity の承認（permission prompt）。実機（agy 1.5.20）では、承認は Enter、
// 却下は Esc で、どちらもダイアログが消えてコマンドの実行か中断に変わる。画面の文言は
// fixtures/agy-permission.ts が持つ。
export function createAgyPermission(ctx: FakeContext, setAgentStatus: SetAgentStatus) {
  const { outputs, revisions, broadcast } = ctx;

  const shown = (paneId: string): boolean =>
    (outputs.get(paneId) ?? "").includes("Run this command?");

  const close = (paneId: string) => {
    outputs.set(paneId, AGY_PERMISSION_CLEARED);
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
          close(paneId);
          break;
        }
      }
      return true;
    },
  };
}

export type AgyPermission = ReturnType<typeof createAgyPermission>;
