import { appendFile } from "node:fs/promises";
import {
  AGY_ASK_QUESTIONS,
  AGY_ASK_START,
  type AgyAskView,
  agyAskStatus,
  renderAgyAsk,
} from "../fixtures/agy-question";
import { AGY_ASK_RESULT_STEP, AGY_ASK_SESSION, agyAskTranscriptPath } from "../fixtures/scenario";
import type { FakeContext } from "./context";
import type { SetAgentStatus } from "./workspaces";

const SKIPPED = "User Skipped";

type Dialog = { view: AgyAskView; answers: string[] };

// 架空の Antigravity の ask_question。ダイアログはキーで操作する（docs/adr/antigravity-integration.md）。
//   - ↓/↑ でカーソルを動かし、space で複数選択を切り替え、Enter で選ぶ。最後のページの Enter が全体の確定
//   - 選択肢の次の項目（Write-in）の Enter で入力欄を開き、本文を打って Enter で確定する
//   - Esc は「スキップ」で、結果は固定の文言になる（質問を取り消さず、モデルは次のターンを続ける）
// 確定すると、結果の行を transcript へ追記する。Herdr の状態は実機の観測に合わせ、1 つ選ぶページだけを
// blocked にして、複数選択のページと Write-in の入力中は done にする。
export function createAgy(ctx: FakeContext, setAgentStatus: SetAgentStatus) {
  const { root, outputs, revisions, broadcast, findPane } = ctx;
  const dialogs = new Map<string, Dialog>();

  const isAsk = (paneId: string): boolean => {
    const session = findPane(paneId)?.agent_session ?? null;
    return session?.agent === "agy" && session.kind === "id" && session.value === AGY_ASK_SESSION;
  };

  const dialogOf = (paneId: string): Dialog | null => {
    if (!isAsk(paneId)) return null;
    let dialog = dialogs.get(paneId);
    if (dialog === undefined) {
      dialog = { view: AGY_ASK_START, answers: [] };
      dialogs.set(paneId, dialog);
    }
    return dialog;
  };

  const show = (paneId: string, dialog: Dialog) => {
    outputs.set(paneId, renderAgyAsk(dialog.view));
    revisions.set(paneId, (revisions.get(paneId) ?? 0) + 1);
    setAgentStatus(paneId, agyAskStatus(dialog.view));
    broadcast("pane.updated", { pane_id: paneId });
  };

  // 結果の行と、モデルの次の応答を追記する。ダイアログは消え、入力欄の画面に戻る。
  const finish = async (paneId: string, dialog: Dialog, answers: string[]) => {
    const at = "2026-01-01T00:01:00Z";
    const rows = [
      {
        step_index: AGY_ASK_RESULT_STEP,
        source: "MODEL",
        type: "GENERIC",
        status: "DONE",
        created_at: at,
        content: [
          "Created At: 2026-01-01T09:00:02+09:00",
          "Completed At: 2026-01-01T09:01:00+09:00",
          ...answers.map((answer, index) => `A${index + 1}: ${answer}`),
        ].join("\n"),
      },
      {
        step_index: AGY_ASK_RESULT_STEP + 1,
        source: "MODEL",
        type: "PLANNER_RESPONSE",
        status: "DONE",
        created_at: at,
        model: "beam-small-high",
        content: "回答を受け取りました。その内容で進めます。",
      },
    ];
    await appendFile(
      agyAskTranscriptPath(root),
      rows.map((row) => `${JSON.stringify(row)}\n`).join(""),
    );
    dialogs.delete(paneId);
    outputs.set(paneId, "> \n");
    revisions.set(paneId, (revisions.get(paneId) ?? 0) + 1);
    setAgentStatus(paneId, "idle");
    broadcast("pane.updated", { pane_id: paneId });
  };

  // 今のページを確定して、次のページへ進む。最後のページなら全体を確定する。
  const submitPage = async (paneId: string, dialog: Dialog, answer: string) => {
    dialog.answers.push(answer);
    if (dialog.view.page === AGY_ASK_QUESTIONS.length) {
      await finish(paneId, dialog, dialog.answers);
      return;
    }
    dialog.view = { page: dialog.view.page + 1, cursor: 0, toggled: [], writeIn: null };
    show(paneId, dialog);
  };

  const press = async (paneId: string, dialog: Dialog, key: string) => {
    const { view } = dialog;
    const question = AGY_ASK_QUESTIONS[view.page - 1]!;
    const writeInItem = question.options.length;

    if (key === "esc" || key === "escape") {
      if (view.writeIn !== null) {
        dialog.view = { ...view, writeIn: null };
        show(paneId, dialog);
        return;
      }
      await finish(paneId, dialog, [SKIPPED]);
      return;
    }
    // Write-in の入力中は、Enter 以外のキーを受け付けない。
    if (view.writeIn !== null) {
      if (key === "enter" && view.writeIn !== "") await submitPage(paneId, dialog, view.writeIn);
      return;
    }
    if (key === "down") {
      dialog.view = { ...view, cursor: Math.min(view.cursor + 1, writeInItem) };
      show(paneId, dialog);
    } else if (key === "up") {
      dialog.view = { ...view, cursor: Math.max(view.cursor - 1, 0) };
      show(paneId, dialog);
    } else if (key === "space" && question.is_multi_select && view.cursor < writeInItem) {
      const toggled = view.toggled.includes(view.cursor)
        ? view.toggled.filter((index) => index !== view.cursor)
        : [...view.toggled, view.cursor];
      dialog.view = { ...view, toggled };
      show(paneId, dialog);
    } else if (key === "enter") {
      if (view.cursor === writeInItem) {
        dialog.view = { ...view, writeIn: "" };
        show(paneId, dialog);
      } else if (!question.is_multi_select) {
        await submitPage(paneId, dialog, question.options[view.cursor]!);
      } else if (view.toggled.length > 0) {
        const chosen = [...view.toggled].sort((a, b) => a - b);
        await submitPage(
          paneId,
          dialog,
          chosen.map((index) => question.options[index]!).join(", "),
        );
      }
    }
  };

  return {
    // `pane.send_keys`。ダイアログを持つペインだけが受ける。
    async keys(paneId: string, keys: readonly string[]): Promise<boolean> {
      const dialog = dialogOf(paneId);
      if (dialog === null) return false;
      for (const key of keys) {
        // 確定した後のキーは、ダイアログではなく入力欄へ届く。画面を描き直さない。
        if (dialogs.get(paneId) !== dialog) break;
        await press(paneId, dialog, key);
      }
      return true;
    },
    // `pane.send_input` の本文。Write-in の入力欄にだけ入る。キーが続けば順に押す。
    async input(paneId: string, text: string, keys: readonly string[]): Promise<boolean> {
      const dialog = dialogOf(paneId);
      if (dialog === null) return false;
      if (dialog.view.writeIn !== null) {
        dialog.view = { ...dialog.view, writeIn: `${dialog.view.writeIn}${text}` };
        show(paneId, dialog);
      }
      for (const key of keys) {
        if (dialogs.get(paneId) !== dialog) break;
        await press(paneId, dialog, key);
      }
      return true;
    },
  };
}

export type Agy = ReturnType<typeof createAgy>;
