import { appendFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import {
  AGY_ASK_QUESTIONS,
  AGY_ASK_START,
  type AgyAskView,
  agyAskStatus,
  renderAgyAsk,
} from "../fixtures/agy-question";
import {
  AGY_ASK_RESULT_STEP,
  AGY_ASK_SESSION,
  AGY_CHAT_SESSION,
  agyAskTranscriptPath,
  agyRequest,
  agyTranscriptPath,
} from "../fixtures/scenario";
import type { FakeContext } from "./context";
import type { SetAgentStatus } from "./workspaces";

const SKIPPED = "User Skipped";

type Dialog = { view: AgyAskView; answers: string[] };

// 架空の Antigravity の ask_question。実機のダイアログの挙動は docs/adr/antigravity-integration.md、
// 再現する操作と Herdr の状態は docs/e2e.md の「Antigravity の質問」が持つ。
export function createAgy(ctx: FakeContext, setAgentStatus: SetAgentStatus) {
  const { root, outputs, revisions, broadcast, findPane, later } = ctx;
  const dialogs = new Map<string, Dialog>();
  const liveReplies = new Map<string, symbol>();
  const newSessions = new Map<string, string>();

  const newSessionInput = async (paneId: string, text: string, keys: readonly string[]) => {
    const pane = findPane(paneId);
    const session = pane?.agent_session;
    if (session?.agent !== "agy" || session.kind !== "id" || !keys.includes("enter")) {
      return false;
    }
    if (text.trim() === "/new") {
      newSessions.set(paneId, crypto.randomUUID());
      outputs.set(paneId, "> \n");
      revisions.set(paneId, (revisions.get(paneId) ?? 0) + 1);
      return true;
    }
    const id = newSessions.get(paneId);
    if (id === undefined || text.trim() === "") return false;
    const path = agyTranscriptPath(root, id);
    await mkdir(dirname(path), { recursive: true });
    const at = new Date().toISOString();
    const rows = [
      {
        step_index: 0,
        source: "USER_EXPLICIT",
        type: "USER_INPUT",
        status: "DONE",
        created_at: at,
        content: agyRequest(text),
      },
      {
        step_index: 1,
        source: "MODEL",
        type: "PLANNER_RESPONSE",
        status: "DONE",
        created_at: at,
        model: "beam-small-high",
        content: "新しい会話で受け取りました。",
      },
    ];
    await writeFile(path, rows.map((row) => `${JSON.stringify(row)}\n`).join(""));
    session.value = id;
    newSessions.delete(paneId);
    broadcast("pane.updated", { pane_id: paneId });
    return true;
  };

  // 実 agy と同じく、生成中は画面だけを更新し、応答が確定してから transcript へ書く。
  const startLiveReply = async (paneId: string, text: string, keys: readonly string[]) => {
    const prompt = text.trim();
    if (
      prompt !== "/live-output" ||
      !keys.includes("enter") ||
      findPane(paneId)?.agent_session?.value !== AGY_CHAT_SESSION
    )
      return false;
    if (liveReplies.has(paneId)) return true;
    const run = Symbol();
    liveReplies.set(paneId, run);

    const path = agyTranscriptPath(root, AGY_CHAT_SESSION);
    const index = (await readFile(path, "utf8")).trimEnd().split("\n").length;
    const append = (row: Record<string, unknown>) =>
      appendFile(
        path,
        `${JSON.stringify({ status: "DONE", created_at: new Date().toISOString(), ...row })}\n`,
      );
    const show = (body: string, working: boolean) => {
      const rule = "─".repeat(55);
      const footer = working ? "esc to cancel" : "? for shortcuts";
      outputs.set(
        paneId,
        [
          "Antigravity CLI (demo)",
          "",
          "> 以前の発言",
          "  以前の返答",
          "",
          `> ${prompt}`,
          "",
          body,
          ...(working ? ["⣻  Generating…", "└ Tokens: 30"] : []),
          rule,
          "> 端末側の下書き",
          "  下書きの続き",
          rule,
          `${footer}            auto · Beam Small · high`,
        ].join("\n"),
      );
      revisions.set(paneId, (revisions.get(paneId) ?? 0) + 1);
    };
    const first = Array.from({ length: 20 }, (_, i) => `  架空の灯台記録 ${i + 1}`).join("\n");
    const partial = `${first}\n  \x1b[36m波止場を確認しています…\x1b[0m`;
    await append({
      step_index: index,
      source: "USER_EXPLICIT",
      type: "USER_INPUT",
      content: agyRequest(prompt),
    });
    show(partial, true);
    setAgentStatus(paneId, "working");

    later(async () => {
      if (liveReplies.get(paneId) === run) show(`${partial}\n  灯台の明かりを確認しました。`, true);
    }, 4_000);
    later(async () => {
      if (liveReplies.get(paneId) !== run) return;
      liveReplies.delete(paneId);
      if (findPane(paneId)?.agent_status !== "working") return;
      const content = "港の点検が完了しました。";
      await append({
        step_index: index + 1,
        source: "MODEL",
        type: "PLANNER_RESPONSE",
        model: "beam-small-high",
        content,
      });
      show(`  ${content}`, false);
      setAgentStatus(paneId, "done");
    }, 11_000);
    return true;
  };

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
    async keys(paneId: string, keys: readonly string[]): Promise<boolean> {
      if (keys.some((key) => key === "esc" || key === "escape") && liveReplies.delete(paneId)) {
        // 中断しても端末には生成途中の行が残る。
        setAgentStatus(paneId, "idle");
        return true;
      }
      const dialog = dialogOf(paneId);
      if (dialog === null) return false;
      for (const key of keys) {
        // 確定した後のキーは、ダイアログではなく入力欄へ届く。画面を描き直さない。
        if (dialogs.get(paneId) !== dialog) break;
        await press(paneId, dialog, key);
      }
      return true;
    },
    async input(paneId: string, text: string, keys: readonly string[]): Promise<boolean> {
      const dialog = dialogOf(paneId);
      if (dialog === null) {
        if (await newSessionInput(paneId, text, keys)) return true;
        return startLiveReply(paneId, text, keys);
      }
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
