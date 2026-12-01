import { supportsFolderTrust } from "../shared/agents";
import type { PaneInteraction } from "../shared/confirmation";
import { parseAgyQuestionDialog } from "./agy-dialog";
import { detectionScreen } from "./detection-screen";
import type { FolderTrust } from "./folder-trust";
import type { PaneClient } from "./herdr/panes";
import type { PaneState } from "./herdr/state";
import type { PermissionPrompts } from "./permission-prompt";

// 承認・信頼確認・質問は、どれも同じ TUI のダイアログ。1 回の判定につき、検出画面を 1 度だけ
// 読んで 3 つへ使う（docs/adr/agent-input.md）。
export function createPaneDialogs(deps: {
  panes: Pick<PaneClient, "read">;
  folderTrust: FolderTrust;
  permissionPrompts: PermissionPrompts;
}) {
  const { panes, folderTrust, permissionPrompts } = deps;

  return {
    // クライアントへ見せる確認。agy の質問は会話のカードで出すので、ここには含めない。
    interaction: async (pane: PaneState): Promise<PaneInteraction | null> => {
      const screen = detectionScreen(panes, pane.id);
      // 会話中の agy に出るのは承認と `ask_question` だけで、信頼確認は会話前にしか出ない。
      // 信頼確認の読み取りは空の画面を terminal と返すので、会話中に走らせると会話が一瞬
      // 端末表示に落ちる。他のエージェントは信頼確認を先に読む。
      if (pane.agent === "agy" && pane.chat) return permissionPrompts.inspect(pane, screen);
      return (await folderTrust.inspect(pane, screen)) ?? permissionPrompts.inspect(pane, screen);
    },

    // 通常の入力と停止を止めるダイアログが出ているか。送った本文の Enter が確認の確定に
    // なってしまうので、承認・信頼確認・質問のどれが出ていても止める。
    shown: async (pane: PaneState): Promise<boolean> => {
      if (!supportsFolderTrust(pane.agent)) return false;
      const screen = detectionScreen(panes, pane.id);
      if (pane.agent === "agy" && pane.chat) {
        if (await permissionPrompts.inspect(pane, screen)) return true;
        // 会話中の信頼確認は出ない。空の画面（再描画の途中）を、ダイアログが無いとは
        // みなさないために読む。読み切れない画面は、上の承認の判定で止まっている。
        if (await folderTrust.inspect(pane, screen)) return true;
        // Herdr は 2 ページ目以降や Write-in の入力中を blocked にしないので、画面で見つける。
        return parseAgyQuestionDialog((await screen()).text) !== null;
      }
      if (await folderTrust.inspect(pane, screen)) return true;
      return (await permissionPrompts.inspect(pane, screen)) !== null;
    },
  };
}

export type PaneDialogs = ReturnType<typeof createPaneDialogs>;
