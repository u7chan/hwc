import { join } from "node:path";
import { CODEX_LIVE_SESSION, type CodexFixture, writeCodexThread } from "../fixtures/scenario";
import type { FakeContext } from "./context";
import type { SetAgentStatus } from "./workspaces";

const HEADER = ["  >_ OpenAI Codex (e2e)", "     /home/example/scratch", ""];
const COMPOSER = [
  "› Ask Codex to do anything",
  "",
  "  beam-small high · /home/example/scratch",
  "  ← for agents · ? for shortcuts",
];

// 実 Codex は生成中の本文を保存せず、画面にだけ出す（docs/agent-support.md）。
// この fixture は画面の本文だけを進め、確定した応答はテストの最後に thread へ書く。
function screen(prompt: string, body: string, working: boolean): string {
  return [
    ...HEADER,
    `› ${prompt}`,
    "",
    "",
    ...(body === "" ? [] : [body, ""]),
    ...(working
      ? [
          "",
          "• 灯台を確認しています。 (2s • esc to interrupt)",
          "• Messages to be submitted after next tool call",
          "  ↳ 追加の指示です。",
        ]
      : []),
    "",
    "",
    ...COMPOSER,
  ].join("\n");
}

export function createCodexLive(ctx: FakeContext, setAgentStatus: SetAgentStatus) {
  const { root, outputs, revisions, findPane, later } = ctx;
  const runs = new Map<string, { run: symbol; prompt: string }>();

  const isLive = (paneId: string): boolean => {
    const session = findPane(paneId)?.agent_session ?? null;
    return (
      session?.agent === "codex" && session.kind === "id" && session.value === CODEX_LIVE_SESSION
    );
  };

  const read = async (): Promise<CodexFixture | null> => {
    const path = join(root, "codex", "threads", `${CODEX_LIVE_SESSION}.json`);
    return (await Bun.file(path)
      .json()
      .catch(() => null)) as CodexFixture | null;
  };

  const write = async (fixture: CodexFixture) => {
    await writeCodexThread(
      root,
      CODEX_LIVE_SESSION,
      fixture.thread.model,
      fixture.turns,
      fixture.thread.reasoningEffort,
    );
  };

  const show = (paneId: string, prompt: string, body: string, working: boolean) => {
    outputs.set(paneId, screen(prompt, body, working));
    revisions.set(paneId, (revisions.get(paneId) ?? 0) + 1);
  };

  const input = async (paneId: string, text: string, keys: readonly string[]): Promise<boolean> => {
    const prompt = text.trim();
    if (prompt !== "/live-output" || !keys.includes("enter") || !isLive(paneId)) return false;
    if (runs.has(paneId)) return true;
    const fixture = await read();
    if (fixture === null) return false;
    const run = Symbol();
    const turnId = `turn_live_${fixture.turns.length + 1}`;
    runs.set(paneId, { run, prompt });
    fixture.turns.push({
      id: turnId,
      startedAt: Date.now() / 1000,
      items: [
        { type: "userMessage", id: `${turnId}_u`, content: [{ type: "text", text: prompt }] },
      ],
    });
    await write(fixture);
    const first = "• 灯台の明かりを確認しています。\n  \x1b[36m波止場を点検しています…\x1b[0m";
    show(paneId, prompt, first, true);
    setAgentStatus(paneId, "working");

    later(async () => {
      if (runs.get(paneId)?.run !== run) return;
      show(paneId, prompt, `${first}\n\n• 灯台の明かりを確認しました。`, true);
    }, 4_000);
    later(async () => {
      if (runs.get(paneId)?.run !== run) return;
      runs.delete(paneId);
      const current = await read();
      const turn = current?.turns.find((item) => item.id === turnId);
      if (current === null || turn === undefined) return;
      const answer = "港の点検が完了しました。";
      turn.items.push({ type: "agentMessage", id: `${turnId}_a`, text: answer });
      await write(current);
      show(paneId, prompt, `• ${answer}`, false);
      setAgentStatus(paneId, "done");
    }, 9_000);
    return true;
  };

  const keys = async (paneId: string, keys: readonly string[]): Promise<boolean> => {
    const current = runs.get(paneId);
    if (current === undefined) return false;
    if (!keys.some((key) => key === "esc" || key === "escape")) return false;
    runs.delete(paneId);
    // 停止したら途中の応答は残さない。画面からも本文を消し、プレビューを閉じる。
    show(paneId, current.prompt, "", false);
    setAgentStatus(paneId, "done");
    return true;
  };

  return { input, keys };
}

export type CodexLive = ReturnType<typeof createCodexLive>;
