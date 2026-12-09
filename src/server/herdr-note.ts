import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { ensureStateFileOnce } from "./state-file";

// 上流の Herdr スキル（約 15 KB）は写さない。CLI が構文の正なので、
// 細部は `herdr --help` に任せる。文面を固定するのは、起動のたびに変わるとキャッシュに乗らないため。
const HERDR_NOTE = [
  "You are running inside a Herdr pane. Herdr is a terminal multiplexer for coding agents: it organizes terminals into workspaces, tabs, and panes, and exposes the current session through the `herdr` CLI.",
  "",
  '- Before any control command, check that you are inside Herdr: test "${HERDR_ENV:-}" = 1',
  "- The installed binary is the authority for syntax. Start with `herdr --help`, then print the group you need (`herdr agent`, `herdr pane`, `herdr tab`) with no subcommand",
  "- Never run bare `herdr`: it launches or attaches the TUI",
  "- Your own pane ID is in $HERDR_PANE_ID; a few pane commands also accept `--current`. Read other IDs from the responses instead of predicting them",
  "- Agent states: `idle` and `done` accept input, `blocked` waits for an approval or a question, `unknown` cannot be classified",
  "- Use Herdr only when the user mentions it or asks for it. Do not create panes, tabs, or workspaces merely to parallelize work",
];

const DELEGATION_GUIDANCE =
  "- When handing work to another Herdr pane, use hwc's MCP tools: call `list_roles`, pass the matching role name as `role` to `launch_agent`, then `delegate` to the returned pane ID. For an agent that is already running, use `delegate`. Do not pick the model or effort yourself, and do not fall back to `herdr agent start`.";

const WAITING_GUIDANCE =
  "- Omit `--wait` from `herdr agent prompt`, and do not block the current turn waiting for another agent, including by polling. Continue your own work and check later with `herdr agent get` or `herdr pane read`.";

export function herdrNoteText(role: string | null, mcpInjected: boolean): string {
  return [
    ...(role === null ? [] : [role, ""]),
    ...HERDR_NOTE,
    ...(mcpInjected ? [DELEGATION_GUIDANCE] : []),
    WAITING_GUIDANCE,
    "",
  ].join("\n");
}

// 本文を起動引数に載せず、書き出したファイルを残す理由は role-prompt-file.ts と同じ。
export async function ensureSystemPromptFile(
  stateRoot: string,
  rolePromptFile: string | null,
  mcpInjected: boolean,
): Promise<string> {
  // 読めない役割ファイルを黙って捨てると、本文の落ちたノートだけが渡る。投げて、呼び出し側に決めさせる。
  const role = rolePromptFile === null ? null : await readFile(rolePromptFile, "utf8");
  const text = herdrNoteText(role, mcpInjected);
  const name = createHash("sha256").update(text).digest("hex").slice(0, 32);
  const path = join(stateRoot, "system-prompts", `${name}.md`);
  ensureStateFileOnce(path, text, 0o600);
  return path;
}
