import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { createStateFileOnce } from "./state-file";

// エージェントへ渡す Herdr の最小。上流のスキル（約 15 KB）は写さない。CLI が構文の正なので、
// 細部は `herdr --help` に任せる。文面を固定するのは、起動のたびに変わるとキャッシュに乗らないため。
export const HERDR_NOTE = [
  "You are running inside a Herdr pane. Herdr is a terminal multiplexer for coding agents: it organizes terminals into workspaces, tabs, and panes, and exposes the current session through the `herdr` CLI.",
  "",
  '- Before any control command, check that you are inside Herdr: test "${HERDR_ENV:-}" = 1',
  "- The installed binary is the authority for syntax. Start with `herdr --help`, then print the group you need (`herdr agent`, `herdr pane`, `herdr tab`) with no subcommand",
  "- Never run bare `herdr`: it launches or attaches the TUI",
  "- Your own pane ID is in $HERDR_PANE_ID; a few pane commands also accept `--current`. Read other IDs from the responses instead of predicting them",
  "- Agent states: `idle` and `done` accept input, `blocked` waits for an approval or a question, `unknown` cannot be classified",
  "- Use Herdr only when the user mentions it or asks for it. Do not create panes, tabs, or workspaces merely to parallelize work",
  "",
].join("\n");

// ロールのプロンプト（無ければ null）の後ろに Herdr の最小を足したファイルを、状態ディレクトリに置く。
// 本文を起動引数に載せない理由は role-prompt-file.ts と同じ。内容から名前を決めるので、同じ起動は
// 同じファイルを指し、走っているエージェントの読み直し先も変わらない。
export async function ensureSystemPromptFile(
  stateRoot: string,
  rolePromptFile: string | null,
): Promise<string> {
  const role =
    rolePromptFile === null ? null : await readFile(rolePromptFile, "utf8").catch(() => null);
  const text = role === null ? HERDR_NOTE : `${role}\n\n${HERDR_NOTE}`;
  const name = createHash("sha256").update(text).digest("hex").slice(0, 32);
  const path = join(stateRoot, "system-prompts", `${name}.md`);
  createStateFileOnce(path, text, 0o600);
  return path;
}
