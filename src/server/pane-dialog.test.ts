import { expect, test } from "bun:test";
import { AGY_PERMISSION_SCREEN } from "../../e2e/fixtures/agy-permission";
import { CODEX_PERMISSION_SCREEN } from "../../e2e/fixtures/codex-permission";
import {
  AGY_TRUST_SCREEN,
  CLAUDE_TRUST_SCREEN,
  FOLDER_TRUST_SCREEN,
} from "../../e2e/fixtures/folder-trust";
import type { PaneClient } from "./herdr/panes";
import type { PaneState } from "./herdr/state";
import { createFolderTrust } from "./folder-trust";
import { createPaneDialogs } from "./pane-dialog";
import { createPermissionPrompts } from "./permission-prompt";

const base: PaneState = {
  id: "w1:p1",
  title: null,
  label: null,
  agent: null,
  agentStatus: "idle",
  focused: true,
  chat: false,
};

const QUESTION_DIALOG = [
  "Question 1/1: Pick one",
  "> 1. A",
  "  2. B",
  "  3. Write-in...",
  "  ↑/↓ Navigate · enter Select · esc Skip",
  "esc to cancel              auto · Gemini 4 Beam · low",
].join("\n");

// 端末側でカーソルを 2 番（今後は確認しない）へ動かした、答えられない承認の画面。
const CODEX_MOVED_DIALOG = CODEX_PERMISSION_SCREEN.replace(
  "› 1. Yes, proceed (y)",
  "  1. Yes, proceed (y)",
).replace("  2. Yes, and don't ask again", "› 2. Yes, and don't ask again");

function setup(screen: string, truncated = false) {
  const reads: unknown[] = [];
  const panes: Pick<PaneClient, "read" | "sendKeys" | "confirmFolderTrust"> = {
    read: async (options) => {
      reads.push(options);
      return { paneId: options.paneId, text: screen, truncated, revision: 0 };
    },
    sendKeys: async () => {},
    confirmFolderTrust: async () => {},
  };
  const dialogs = createPaneDialogs({
    panes,
    folderTrust: createFolderTrust(panes),
    permissionPrompts: createPermissionPrompts(panes),
  });
  return { dialogs, reads };
}

const agy = (overrides: Partial<PaneState> = {}): PaneState => ({
  ...base,
  agent: "agy",
  ...overrides,
});

test.each([
  ["codex", { agent: "codex" }, "› Ask codex to do anything"],
  ["pi", { agent: "pi", chat: true }, "› Ask pi to do anything"],
  ["agy before its first turn", { agent: "agy" }, "> \n"],
  ["agy in a conversation", { agent: "agy", chat: true }, "> \n"],
] as const)(
  "%s without a dialog is judged from one read of the detection screen",
  async (_, overrides, screen) => {
    const { dialogs, reads } = setup(screen);
    const target = { ...base, ...overrides };

    expect(await dialogs.shown(target)).toBe(false);
    expect(reads).toEqual([{ paneId: base.id, source: "detection" }]);

    reads.length = 0;
    expect(await dialogs.interaction(target)).toBeNull();
    expect(reads).toHaveLength(1);
  },
);

test("each judgement reads the screen again", async () => {
  const { dialogs, reads } = setup("> \n");
  await dialogs.shown(agy({ chat: true }));
  await dialogs.shown(agy({ chat: true }));
  expect(reads).toHaveLength(2);
});

test("agents without a known dialog are not read", async () => {
  const { dialogs, reads } = setup(FOLDER_TRUST_SCREEN);
  expect(await dialogs.shown({ ...base, agent: "opencode" })).toBe(false);
  expect(await dialogs.shown(base)).toBe(false);
  expect(reads).toEqual([]);
});

test("a conversing Claude is not read, so its questions and approvals keep their own handling", async () => {
  const { dialogs, reads } = setup(CLAUDE_TRUST_SCREEN);
  const claude = { ...base, agent: "claude" as const, chat: true };
  expect(await dialogs.shown(claude)).toBe(false);
  expect(await dialogs.interaction(claude)).toBeNull();
  expect(reads).toEqual([]);
});

test("a trust confirmation, an approval and a question each stop input after one read", async () => {
  for (const [target, screen] of [
    [{ ...base, agent: "codex" }, FOLDER_TRUST_SCREEN],
    [{ ...base, agent: "codex", chat: true }, CODEX_PERMISSION_SCREEN],
    [{ ...base, agent: "codex", chat: true }, CODEX_MOVED_DIALOG],
    [{ ...base, agent: "claude" }, CLAUDE_TRUST_SCREEN],
    [agy(), AGY_TRUST_SCREEN],
    [agy({ chat: true }), AGY_PERMISSION_SCREEN],
    [
      agy({ chat: true }),
      AGY_PERMISSION_SCREEN.replace("> 1. Yes, run command", "  1. Yes, run command"),
    ],
    [agy({ chat: true }), QUESTION_DIALOG],
  ] as const) {
    const { dialogs, reads } = setup(screen);
    expect(await dialogs.shown(target)).toBe(true);
    expect(reads).toHaveLength(1);
  }
});

test("an approval that cannot be answered falls back to the terminal but still stops input", async () => {
  const { dialogs } = setup(CODEX_MOVED_DIALOG);
  const target = { ...base, agent: "codex" as const, chat: true };
  expect(await dialogs.interaction(target)).toEqual({ kind: "terminal" });
  expect(await dialogs.shown(target)).toBe(true);
});

test("a Codex approval is shown to the client while the conversation stays readable", async () => {
  const { dialogs } = setup(CODEX_PERMISSION_SCREEN);
  const target = { ...base, agent: "codex" as const, chat: true };
  expect(await dialogs.interaction(target)).toMatchObject({
    kind: "permission",
    agent: "codex",
  });
  expect(await dialogs.shown(target)).toBe(true);
});

test("a question is shown to input but is not an interaction for the client", async () => {
  const { dialogs } = setup(QUESTION_DIALOG);
  expect(await dialogs.shown(agy({ chat: true }))).toBe(true);
  expect(await dialogs.interaction(agy({ chat: true }))).toBeNull();
});

test("a screen that cannot be read in full still stops input", async () => {
  const { dialogs } = setup("> \n", true);
  expect(await dialogs.shown(agy({ chat: true }))).toBe(true);
  expect(await dialogs.interaction(agy({ chat: true }))).toEqual({ kind: "terminal" });
});

test("an empty screen stops input but is not an interaction in a conversation", async () => {
  const { dialogs } = setup("");
  expect(await dialogs.shown(agy({ chat: true }))).toBe(true);
  expect(await dialogs.interaction(agy({ chat: true }))).toBeNull();
});

test("a read failure reaches the caller", async () => {
  const panes = {
    read: async () => {
      throw new Error("herdr down");
    },
    sendKeys: async () => {},
    confirmFolderTrust: async () => {},
  };
  const dialogs = createPaneDialogs({
    panes,
    folderTrust: createFolderTrust(panes),
    permissionPrompts: createPermissionPrompts(panes),
  });
  await expect(dialogs.shown(agy({ chat: true }))).rejects.toThrow("herdr down");
});
