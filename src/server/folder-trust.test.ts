import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  AGY_TRUST_SCREEN,
  CLAUDE_TRUST_FOCUSED_SCREEN,
  CLAUDE_TRUST_SCREEN,
  FOLDER_TRUST_SCREEN,
  PI_TRUST_SCREEN,
} from "../../e2e/fixtures/folder-trust";
import {
  createFolderTrust,
  isInsideCheckout,
  parseFolderTrust,
  trustedCheckoutOnLaunch,
} from "./folder-trust";
import type { PaneClient } from "./herdr/panes";
import type { PaneState } from "./herdr/state";

const pane: PaneState = {
  id: "w1:p1",
  title: null,
  label: null,
  agent: "codex",
  agentStatus: "idle",
  focused: true,
  chat: false,
};

const piPane: PaneState = { ...pane, agent: "pi" };
const agyPane: PaneState = { ...pane, agent: "agy" };

const linkedWorktree = {
  repoName: "hwc",
  repoRoot: "/project",
  checkoutPath: "/project-worktree",
  isLinkedWorktree: true,
  managed: true,
};

test("only a linked worktree Herdr manages is trusted at launch", () => {
  expect(trustedCheckoutOnLaunch({ worktree: linkedWorktree })).toBe("/project-worktree");
  // 本体のチェックアウトも Herdr の worktree として managed になる。linked でなければ尋ねる。
  expect(
    trustedCheckoutOnLaunch({ worktree: { ...linkedWorktree, isLinkedWorktree: false } }),
  ).toBe(null);
  // git で補っただけの worktree（managed: false）と、worktree を持たないスペースも尋ねる。
  expect(trustedCheckoutOnLaunch({ worktree: { ...linkedWorktree, managed: false } })).toBe(null);
  expect(trustedCheckoutOnLaunch({ worktree: null })).toBe(null);
});

test("a launch is trusted only inside the checkout, by its real path", () => {
  const root = mkdtempSync(join(tmpdir(), "hwc-trust-checkout-"));
  const checkout = join(root, "checkout");
  const sibling = join(root, "checkout-other");
  const outside = join(root, "outside");
  mkdirSync(join(checkout, "src"), { recursive: true });
  mkdirSync(sibling);
  mkdirSync(outside);
  // チェックアウトの中に見えるが、実体は外を指すリンク。
  mkdirSync(join(outside, "child"));
  symlinkSync(join(outside, "child"), join(checkout, "escape"));
  // 同じチェックアウトの中を指すリンク。
  symlinkSync(join(checkout, "src"), join(checkout, "inner"));
  // 同じチェックアウトを指す別名。
  symlinkSync(checkout, join(root, "alias"));
  try {
    expect(isInsideCheckout(checkout, checkout)).toBe(true);
    expect(isInsideCheckout(join(checkout, "src"), checkout)).toBe(true);
    expect(isInsideCheckout(`${checkout}/`, checkout)).toBe(true);
    expect(isInsideCheckout(checkout, join(root, "alias"))).toBe(true);
    expect(isInsideCheckout(join(checkout, "escape"), checkout)).toBe(false);
    // `..` はリンク先へ移ってから親へ戻る。字句で畳むと checkout に見えてしまう。
    expect(isInsideCheckout(`${checkout}/escape/..`, checkout)).toBe(false);
    // 存在しないディレクトリを経由した `..` は解決できない。
    expect(isInsideCheckout(`${checkout}/missing/..`, checkout)).toBe(false);
    expect(isInsideCheckout(`${checkout}/inner/..`, checkout)).toBe(true);
    expect(isInsideCheckout(sibling, checkout)).toBe(false);
    expect(isInsideCheckout(outside, checkout)).toBe(false);
    expect(isInsideCheckout(join(root, "missing"), checkout)).toBe(false);
    expect(isInsideCheckout(`${checkout}/../outside`, checkout)).toBe(false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("the complete Codex folder disclosure identifies the directory being trusted", () => {
  expect(parseFolderTrust("codex", FOLDER_TRUST_SCREEN)).toEqual({
    directory: "/workspace/acme-dashboard",
  });
});

test.each([
  ["Quit", "quit"],
  ["Keep current directory", "cancel"],
  ["Back to Agent Command Center", "back"],
])("the %s variant still requires Trust and continue to be selected", (cancel, footer) => {
  expect(
    parseFolderTrust(
      "codex",
      FOLDER_TRUST_SCREEN.replace("Back to Agent Command Center", cancel).replace(
        "esc back",
        `esc ${footer}`,
      ),
    ),
  ).not.toBeNull();
});

test("the repository-root warning changes the displayed trust scope, not just the current directory", () => {
  const screen =
    FOLDER_TRUST_SCREEN +
    `
  Note: You’re in a subdirectory of a Git project. Trusting will apply to the repository root:
  /workspace
`;
  expect(parseFolderTrust("codex", screen)).toEqual({ directory: "/workspace" });
});

test.each([
  FOLDER_TRUST_SCREEN.replace("› 1.", "1.").replace("2. Back", "› 2. Back"),
  FOLDER_TRUST_SCREEN.replace("› 1.", "> 1."),
  FOLDER_TRUST_SCREEN.replace("Your trust decision will be saved.", ""),
  FOLDER_TRUST_SCREEN.replace("enter continue · esc back", ""),
  FOLDER_TRUST_SCREEN.replace("/workspace/acme-dashboard", "/workspace/acme…board"),
  FOLDER_TRUST_SCREEN.replace("/workspace/acme-dashboard", "/workspace/acme\n-dashboard"),
  FOLDER_TRUST_SCREEN.replace("/workspace/acme-dashboard", "workspace/acme-dashboard"),
  FOLDER_TRUST_SCREEN.replace("/workspace/acme-dashboard", "/workspace/\x1bacme-dashboard"),
  `Earlier output\n${FOLDER_TRUST_SCREEN}`,
  `${FOLDER_TRUST_SCREEN}\nUnexpected error`,
  `${FOLDER_TRUST_SCREEN}\nNote: You’re in a subdirectory of a Git project. Trusting will apply to the repository root:\n/work…ace`,
])(
  "incomplete, ambiguous, historical and non-selected prompts are not approvable: %j",
  (screen) => {
    expect(parseFolderTrust("codex", screen)).toBeNull();
  },
);

test("the complete Pi project trust prompt identifies the directory being trusted", () => {
  expect(parseFolderTrust("pi", PI_TRUST_SCREEN)).toEqual({
    directory: "/workspace/acme-dashboard",
  });
});

test("a prompt that ends the detection screen is read even with output above it", () => {
  const screen = `build finished\n${PI_TRUST_SCREEN}`;
  expect(parseFolderTrust("pi", screen)).toEqual({ directory: "/workspace/acme-dashboard" });
});

test("a Pi prompt wrapped by a narrow terminal is still approvable", () => {
  const wrapped = PI_TRUST_SCREEN.replace(
    "and execute project extensions.",
    "and execute\n project extensions.",
  ).replace("Trust parent folder (/workspace)", "Trust parent folder\n   (/workspace)");
  expect(parseFolderTrust("pi", wrapped)).toEqual({ directory: "/workspace/acme-dashboard" });
});

test.each([
  PI_TRUST_SCREEN.replace("→ Trust", "  Trust").replace("Do not trust\n", "→ Do not trust\n"),
  PI_TRUST_SCREEN.replace("This allows pi", "This lets pi"),
  PI_TRUST_SCREEN.replace("↑↓ navigate", "↑↓ move"),
  PI_TRUST_SCREEN.replace("   Trust parent folder (/workspace)\n", ""),
  PI_TRUST_SCREEN.replace("Trust (this session only)", "Trust for this session"),
  PI_TRUST_SCREEN.replace("/workspace/acme-dashboard", "/workspace/acme…board"),
  PI_TRUST_SCREEN.replace("/workspace/acme-dashboard", "/workspace/acme\n-dashboard"),
  PI_TRUST_SCREEN.replace("/workspace/acme-dashboard", "workspace/acme-dashboard"),
  `Earlier output\n${PI_TRUST_SCREEN}\nUnexpected error`,
  `${PI_TRUST_SCREEN}\nTrust project folder?`,
])("incomplete, ambiguous or non-selected Pi prompts are not approvable: %j", (screen) => {
  expect(parseFolderTrust("pi", screen)).toBeNull();
});

test("the complete Antigravity project trust prompt identifies the directory being trusted", () => {
  expect(parseFolderTrust("agy", AGY_TRUST_SCREEN)).toEqual({
    directory: "/workspace/acme-dashboard",
  });
});

test("an Antigravity prompt wrapped by a narrow terminal is still approvable", () => {
  const wrapped = AGY_TRUST_SCREEN.replace(
    "Do you trust the contents of this project?",
    "Do you trust the contents of this\nproject?",
  ).replace(
    "Antigravity CLI requires permission to read, edit, and execute files here.",
    "Antigravity CLI requires permission to\nread, edit, and execute files here.",
  );
  expect(parseFolderTrust("agy", wrapped)).toEqual({ directory: "/workspace/acme-dashboard" });
});

test("an Antigravity prompt with a different status line is still approvable", () => {
  const screen = AGY_TRUST_SCREEN.replace(
    "auto · Gemini 4 Neon · high",
    "plan · Gemini 4 Carbon · low",
  );
  expect(parseFolderTrust("agy", screen)).toEqual({ directory: "/workspace/acme-dashboard" });
});

test("an Antigravity prompt from a startup without the mode line is still approvable", () => {
  const screen = AGY_TRUST_SCREEN.replace("auto · Gemini 4 Neon · high", "Gemini 4 Neon · high");
  expect(parseFolderTrust("agy", screen)).toEqual({ directory: "/workspace/acme-dashboard" });
});

test("an Antigravity prompt without the status line is still approvable", () => {
  const screen = AGY_TRUST_SCREEN.replace(/\n\s+auto · [^\n]+\n?$/, "\n");
  expect(parseFolderTrust("agy", screen)).toEqual({ directory: "/workspace/acme-dashboard" });
});

test.each([
  AGY_TRUST_SCREEN.replace("> Yes, I trust this folder", "  Yes, I trust this folder").replace(
    "  No, exit",
    "> No, exit",
  ),
  AGY_TRUST_SCREEN.replace("Antigravity CLI requires", "Antigravity CLI needs"),
  AGY_TRUST_SCREEN.replace("↑/↓ Navigate", "↑↓ move"),
  AGY_TRUST_SCREEN.replace("/workspace/acme-dashboard", "/workspace/acme…board"),
  AGY_TRUST_SCREEN.replace("/workspace/acme-dashboard", "/workspace/acme\n-dashboard"),
  AGY_TRUST_SCREEN.replace("/workspace/acme-dashboard", "workspace/acme-dashboard"),
  `${AGY_TRUST_SCREEN}\nUnexpected error`,
])("incomplete, ambiguous or non-selected Antigravity prompts are not approvable: %j", (screen) => {
  expect(parseFolderTrust("agy", screen)).toBeNull();
});

test("a prompt for another agent is never approvable", () => {
  expect(parseFolderTrust("pi", FOLDER_TRUST_SCREEN)).toBeNull();
  expect(parseFolderTrust("codex", PI_TRUST_SCREEN)).toBeNull();
  expect(parseFolderTrust("agy", PI_TRUST_SCREEN)).toBeNull();
  expect(parseFolderTrust("pi", AGY_TRUST_SCREEN)).toBeNull();
  expect(parseFolderTrust("codex", AGY_TRUST_SCREEN)).toBeNull();
});

test("a pane that changes agent gets a new confirmation identity", async () => {
  const { client, setScreen } = setup();
  const codex = await client.inspect(pane);
  if (codex?.kind !== "folder-trust") throw new Error("missing confirmation");
  setScreen(PI_TRUST_SCREEN);
  const pi = await client.inspect(piPane);
  expect(pi).toMatchObject({ kind: "folder-trust", agent: "pi", submitted: false });
  expect(pi).not.toHaveProperty("id", codex.id);
});

test("a normal Pi conversation that mentions the dialog footer is not a trust prompt", async () => {
  const { client } = setup(
    {},
    "› Ask pi to do anything\n\n↑↓ navigate  enter select  escape/ctrl+c cancel\n",
  );
  expect(await client.inspect({ ...piPane, chat: true })).toBeNull();
});

test("a chatless pane that only shows a dialog footer stays read-only", async () => {
  const { client } = setup(
    {},
    "› Ask pi to do anything\n\n↑↓ navigate  enter select  escape/ctrl+c cancel\n",
  );
  expect(await client.inspect(piPane)).toEqual({ kind: "terminal" });
});

test("a trust prompt split by a narrow terminal stays read-only before the session starts", async () => {
  const { client } = setup(
    {},
    PI_TRUST_SCREEN.replace("Trust project folder?", "Trust project\n folder?"),
  );
  expect(await client.inspect(piPane)).toEqual({ kind: "terminal" });
  // 会話が始まっているペインでは、同じ文字列が出ているだけで入力欄を閉じない。
  expect(await client.inspect({ ...piPane, chat: true })).toBeNull();
});

test("a screen that only mentions the title is not a confirmation", async () => {
  const { client } = setup({}, "› Ask pi to do anything\n\nTrust project folder?\n");
  expect(await client.inspect(piPane)).toBeNull();
});

test("a Pi prompt with an unfamiliar disclosure stays read-only", async () => {
  const { client } = setup({}, PI_TRUST_SCREEN.replace("This allows pi", "This allows Pi"));
  expect(await client.inspect(piPane)).toEqual({ kind: "terminal" });
});

function setup(
  overrides: Partial<Pick<PaneClient, "read" | "sendKeys" | "confirmFolderTrust">> = {},
  initial = FOLDER_TRUST_SCREEN,
) {
  let screen = initial;
  const calls: unknown[] = [];
  const client = createFolderTrust(
    {
      read: async (options) => {
        calls.push(options);
        return { paneId: options.paneId, text: screen, truncated: false, revision: 0 };
      },
      sendKeys: async (options) => {
        calls.push({ keys: options.keys });
      },
      confirmFolderTrust: async (options) => {
        calls.push({ confirm: options });
      },
      ...overrides,
    },
    { pollIntervalMs: 1, focusTimeoutMs: 20 },
  );
  return {
    client,
    calls,
    setScreen: (value: string) => {
      screen = value;
    },
  };
}

test("inspection uses the detection buffer even before there is a conversation", async () => {
  const { client, calls } = setup();
  const first = await client.inspect(pane);
  expect(first).toMatchObject({
    kind: "folder-trust",
    agent: "codex",
    directory: "/workspace/acme-dashboard",
    submitted: false,
  });
  expect(await client.inspect(pane)).toEqual(first);
  expect(calls).toEqual([
    { paneId: pane.id, source: "detection" },
    { paneId: pane.id, source: "detection" },
  ]);
});

test("agents without a known trust prompt are not inspected or approved", async () => {
  const { client, calls } = setup();
  expect(await client.inspect({ ...pane, agent: "opencode" })).toBeNull();
  expect(await client.accept({ ...pane, agent: "opencode" }, "forged")).toBe("changed");
  expect(calls).toEqual([]);
});

test("terminal reflow keeps the same confirmation identity and submitted state", async () => {
  const { client, setScreen } = setup();
  const first = await client.inspect(pane);
  if (first?.kind !== "folder-trust") throw new Error("missing confirmation");
  await client.accept(pane, first.id);
  setScreen(FOLDER_TRUST_SCREEN.replace("Folder settings can", "Folder settings\n  can"));
  expect(await client.inspect(pane)).toEqual({ ...first, submitted: true });
});

test("a partial trust screen falls back to terminal without an approval identifier", async () => {
  const { client, setScreen } = setup();
  setScreen(FOLDER_TRUST_SCREEN.replace("Your trust decision will be saved.", ""));
  expect(await client.inspect(pane)).toEqual({ kind: "terminal" });
});

test("a truncated detection buffer cannot be approved", async () => {
  const { client } = setup({
    read: async () => ({
      paneId: pane.id,
      text: FOLDER_TRUST_SCREEN,
      truncated: true,
      revision: 0,
    }),
  });
  expect(await client.inspect(pane)).toEqual({ kind: "terminal" });
});

test("approval rechecks the screen, sends only once and remains submitted until the prompt disappears", async () => {
  const { client, calls, setScreen } = setup();
  const first = await client.inspect(pane);
  if (first?.kind !== "folder-trust") throw new Error("missing confirmation");
  const results = await Promise.all([client.accept(pane, first.id), client.accept(pane, first.id)]);
  expect(results).toEqual(["done", "changed"]);
  expect(calls.filter((call) => "confirm" in (call as object))).toEqual([
    { confirm: { paneId: pane.id } },
  ]);
  expect(await client.inspect(pane)).toEqual({ ...first, submitted: true });
  setScreen("Codex is ready");
  expect(await client.inspect(pane)).toBeNull();
  setScreen(FOLDER_TRUST_SCREEN);
  const next = await client.inspect(pane);
  expect(next).toMatchObject({ kind: "folder-trust", submitted: false });
  expect(next).not.toHaveProperty("id", first.id);
});

test.each([
  "Codex is ready",
  FOLDER_TRUST_SCREEN.replace("acme-dashboard", "other-project"),
  FOLDER_TRUST_SCREEN.replace("› 1.", "1.").replace("2. Back", "› 2. Back"),
])("a changed prompt never receives Enter from an old approval: %j", async (screen) => {
  const { client, calls, setScreen } = setup();
  const first = await client.inspect(pane);
  if (first?.kind !== "folder-trust") throw new Error("missing confirmation");
  setScreen(screen);
  expect(await client.accept(pane, first.id)).toBe("changed");
  expect(calls.filter((call) => "confirm" in (call as object))).toEqual([]);
});

test("an unknown send outcome cannot trigger another Enter", async () => {
  let sends = 0;
  const { client } = setup({
    confirmFolderTrust: async () => {
      sends += 1;
      throw new Error("connection lost");
    },
  });
  const first = await client.inspect(pane);
  if (first?.kind !== "folder-trust") throw new Error("missing confirmation");
  await expect(client.accept(pane, first.id)).rejects.toThrow("connection lost");
  expect(await client.accept(pane, first.id)).toBe("changed");
  expect(sends).toBe(1);
});

test.each(["", "   ", " \r\n\n "])(
  "an empty detection frame preserves the identity and response lock after an unknown outcome: %j",
  async (screen) => {
    let sends = 0;
    const { client, setScreen } = setup({
      confirmFolderTrust: async () => {
        sends += 1;
        throw new Error("connection lost");
      },
    });
    const first = await client.inspect(pane);
    if (first?.kind !== "folder-trust") throw new Error("missing confirmation");
    await expect(client.accept(pane, first.id)).rejects.toThrow("connection lost");
    setScreen(screen);
    expect(await client.inspect(pane)).toEqual({ kind: "terminal" });
    expect(await client.accept(pane, first.id)).toBe("changed");
    setScreen(FOLDER_TRUST_SCREEN);
    expect(await client.inspect(pane)).toEqual({ ...first, submitted: true });
    expect(await client.accept(pane, first.id)).toBe("changed");
    expect(sends).toBe(1);
    setScreen("Codex is ready");
    expect(await client.inspect(pane)).toBeNull();
  },
);

test("an empty detection frame cannot dismiss an unsubmitted confirmation either", async () => {
  const { client, setScreen } = setup();
  const first = await client.inspect(pane);
  setScreen("");
  expect(await client.inspect(pane)).toEqual({ kind: "terminal" });
  setScreen(FOLDER_TRUST_SCREEN);
  expect(await client.inspect(pane)).toEqual(first);
});

test("closed panes lose their outstanding confirmation identifiers", async () => {
  const { client } = setup();
  const first = await client.inspect(pane);
  if (first?.kind !== "folder-trust") throw new Error("missing confirmation");
  client.retain([]);
  expect(await client.accept(pane, first.id)).toBe("changed");
});

test("a temporarily incomplete or differently selected prompt does not forget an attempted response", async () => {
  const { client, setScreen, calls } = setup();
  const first = await client.inspect(pane);
  if (first?.kind !== "folder-trust") throw new Error("missing confirmation");
  await client.accept(pane, first.id);
  for (const screen of [
    "enter continue · esc back",
    FOLDER_TRUST_SCREEN.replace("› 1.", "1.").replace("2. Back", "› 2. Back"),
  ]) {
    setScreen(screen);
    expect(await client.inspect(pane)).toEqual({ kind: "terminal" });
    setScreen(FOLDER_TRUST_SCREEN);
    expect(await client.inspect(pane)).toEqual({ ...first, submitted: true });
    expect(await client.accept(pane, first.id)).toBe("changed");
  }
  expect(calls.filter((call) => "confirm" in (call as object))).toHaveLength(1);
});

test("Pi project trust gets an identifier and is answered with only Enter", async () => {
  const { client, calls } = setup({}, PI_TRUST_SCREEN);
  const first = await client.inspect(piPane);
  expect(first).toMatchObject({
    kind: "folder-trust",
    agent: "pi",
    directory: "/workspace/acme-dashboard",
    submitted: false,
  });
  if (first?.kind !== "folder-trust") throw new Error("missing confirmation");
  expect(await client.accept(piPane, first.id)).toBe("done");
  expect(calls.filter((call) => "confirm" in (call as object))).toEqual([
    { confirm: { paneId: piPane.id } },
  ]);
  expect(await client.inspect(piPane)).toEqual({ ...first, submitted: true });
});

test("an incomplete Pi prompt falls back to the terminal without an identifier", async () => {
  const { client } = setup({}, PI_TRUST_SCREEN.replace("escape/ctrl+c cancel", "esc cancel"));
  expect(await client.inspect(piPane)).toEqual({ kind: "terminal" });
});

test("Antigravity project trust gets an identifier and is answered with only Enter", async () => {
  const { client, calls } = setup({}, AGY_TRUST_SCREEN);
  const first = await client.inspect(agyPane);
  expect(first).toMatchObject({
    kind: "folder-trust",
    agent: "agy",
    directory: "/workspace/acme-dashboard",
    submitted: false,
  });
  if (first?.kind !== "folder-trust") throw new Error("missing confirmation");
  expect(await client.accept(agyPane, first.id)).toBe("done");
  expect(calls.filter((call) => "confirm" in (call as object))).toEqual([
    { confirm: { paneId: agyPane.id } },
  ]);
  expect(await client.inspect(agyPane)).toEqual({ ...first, submitted: true });
});

test("an incomplete Antigravity prompt falls back to the terminal without an identifier", async () => {
  const { client } = setup({}, AGY_TRUST_SCREEN.replace("No, exit", "Exit"));
  expect(await client.inspect(agyPane)).toEqual({ kind: "terminal" });
});

test("a normal Antigravity conversation that mentions the title is not a trust prompt", async () => {
  const { client } = setup(
    {},
    "› Ask agy to do anything\n\nDo you trust the contents of this project?\n",
  );
  expect(await client.inspect({ ...agyPane, chat: true })).toBeNull();
});

test("a chatless Antigravity screen that only mentions the title stays read-only", async () => {
  const { client } = setup(
    {},
    "› Ask agy to do anything\n\nDo you trust the contents of this project?\n",
  );
  expect(await client.inspect(agyPane)).toEqual({ kind: "terminal" });
});

test("a question dialog in an Antigravity conversation is not a trust confirmation", async () => {
  // 質問の検出は信頼確認の責務ではない。入力を止める判断は pane-dialog が持つ。
  const { client } = setup(
    {},
    "Question 1/1: Pick one\n> 1. A\n  2. B\n  3. Write-in...\n  ↑/↓ Navigate · enter Select · esc Skip\nesc to cancel\n",
  );
  expect(await client.inspect({ ...agyPane, chat: true })).toBeNull();
});

test("inspection reads the screen it is given instead of reading again", async () => {
  const { client, calls } = setup({}, "unrelated output");
  const shared = async () => ({
    paneId: pane.id,
    text: FOLDER_TRUST_SCREEN,
    truncated: false,
    revision: 0,
  });
  expect(await client.inspect(pane, shared)).toMatchObject({ kind: "folder-trust" });
  expect(calls).toEqual([]);
});

test("answering reads its own screen even when the identifier came from a shared one", async () => {
  const { client, calls } = setup({}, "› Ask codex to do anything");
  const first = await client.inspect(pane, async () => ({
    paneId: pane.id,
    text: FOLDER_TRUST_SCREEN,
    truncated: false,
    revision: 0,
  }));
  if (first?.kind !== "folder-trust") throw new Error("missing confirmation");
  expect(await client.accept(pane, first.id)).toBe("changed");
  expect(calls).toEqual([{ paneId: pane.id, source: "detection" }]);
});

test("an inspection queued behind an answer reads again instead of using a screen from before it", async () => {
  let release!: () => void;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  const { client } = setup({
    confirmFolderTrust: async () => {
      await held;
      throw new Error("unknown outcome");
    },
  });
  const first = await client.inspect(pane);
  if (first?.kind !== "folder-trust") throw new Error("missing confirmation");

  const answering = client.accept(pane, first.id);
  // 回答より前に読んだ画面。回答の後ろで使うと、記録が消えて同じ確認へもう一度答えられる。
  const queued = client.inspect(pane, async () => ({
    paneId: pane.id,
    text: "› Ask codex to do anything",
    truncated: false,
    revision: 0,
  }));
  release();

  await expect(answering).rejects.toThrow("unknown outcome");
  expect(await queued).toEqual({ ...first, submitted: true });
  expect(await client.accept(pane, first.id)).toBe("changed");
});

const claudePane: PaneState = { ...pane, agent: "claude", agentStatus: "blocked" };

const CLAUDE_HOME_SCREEN = CLAUDE_TRUST_SCREEN.replace(
  "/workspace/acme-dashboard",
  "/home/demo",
).replace(
  "execute files here.",
  "execute files here. This is your home folder, so Yes lasts for this session\n only.",
);

// git worktree など、別のリポジトリの中で起動したときの画面。信頼はリポジトリ全体に及ぶ。
const CLAUDE_REPOSITORY_SCREEN = CLAUDE_TRUST_SCREEN.replace(
  " Security guide\n",
  ` Security guide

 This folder is part of the repository at:
 /workspace/acme
 Saying yes trusts that whole repository, including anything added there later, and its settings can run commands.
`,
).replace("Yes, I trust this folder", "Yes, I trust this folder and its repository");

test("the complete Claude trust prompt identifies the folder being trusted", () => {
  expect(parseFolderTrust("claude", CLAUDE_TRUST_SCREEN)).toEqual({
    directory: "/workspace/acme-dashboard",
  });
});

test("Claude's home folder prompt is approvable even though Yes lasts for one session", () => {
  expect(parseFolderTrust("claude", CLAUDE_HOME_SCREEN)).toEqual({ directory: "/home/demo" });
});

test("inside another repository, the Claude prompt's trust scope is the whole repository", () => {
  expect(parseFolderTrust("claude", CLAUDE_REPOSITORY_SCREEN)).toEqual({
    directory: "/workspace/acme",
  });
});

test("a Claude prompt with the lowercase footer is also approvable", () => {
  const lower = (screen: string) =>
    screen.replace("Enter to confirm · Esc to cancel", "enter to confirm · esc to cancel");
  expect(parseFolderTrust("claude", lower(CLAUDE_TRUST_SCREEN))).toEqual({
    directory: "/workspace/acme-dashboard",
  });
  expect(parseFolderTrust("claude", lower(CLAUDE_REPOSITORY_SCREEN))).toEqual({
    directory: "/workspace/acme",
  });
});

test("a Claude prompt wrapped by a narrow terminal is still approvable", () => {
  const screen = CLAUDE_TRUST_SCREEN.replace("(Like your own", "(Like\n your own").replace(
    "and execute files",
    "and\n execute files",
  );
  expect(parseFolderTrust("claude", screen)).toEqual({ directory: "/workspace/acme-dashboard" });
});

test.each([
  // 端末で先にカーソルを動かした確認。開いたときの状態ではない。
  CLAUDE_TRUST_FOCUSED_SCREEN,
  CLAUDE_TRUST_SCREEN.replace("❯ No, exit", "  No, exit"),
  // 本文に足される警告は、カードに出せない。
  CLAUDE_TRUST_SCREEN.replace(
    " Security guide",
    " This folder configures hooks that can run commands without asking, declared in .claude/settings.json\n\n Security guide",
  ),
  CLAUDE_TRUST_SCREEN.replace(
    "execute files here.",
    "execute files here. Yes lasts for this session only.",
  ),
  CLAUDE_REPOSITORY_SCREEN.replace("Saying yes trusts that whole", "Saying yes trusts every"),
  CLAUDE_REPOSITORY_SCREEN.replace("and its repository", ""),
  CLAUDE_REPOSITORY_SCREEN.replace(" /workspace/acme\n", " /workspace/\n acme\n"),
  CLAUDE_TRUST_SCREEN.replace("/workspace/acme-dashboard", "/workspace/acme\n-dashboard"),
  CLAUDE_TRUST_SCREEN.replace("/workspace/acme-dashboard", "[+12 chars] /acme-dashboard"),
  CLAUDE_TRUST_SCREEN.replace("Enter to confirm · Esc to cancel", "Press Ctrl-C again to exit"),
  `${CLAUDE_TRUST_SCREEN}\nClaude Code didn't start because this folder isn't trusted.`,
])(
  "Claude prompts that are moved, extended, cut or already answered are not approvable: %j",
  (screen) => {
    expect(parseFolderTrust("claude", screen)).toBeNull();
  },
);

test("a Claude pane is read for trust only before its conversation starts", async () => {
  const { client, calls } = setup({}, CLAUDE_TRUST_SCREEN);
  expect(await client.inspect({ ...claudePane, chat: true })).toBeNull();
  expect(await client.accept({ ...claudePane, chat: true }, "forged")).toBe("changed");
  expect(calls).toEqual([]);
  expect(await client.inspect(claudePane)).toMatchObject({
    kind: "folder-trust",
    agent: "claude",
    directory: "/workspace/acme-dashboard",
    submitted: false,
  });
});

test("a Claude trust prompt that cannot be read stays read-only, and a ready Claude does not", async () => {
  const { client, setScreen } = setup({}, CLAUDE_TRUST_FOCUSED_SCREEN);
  expect(await client.inspect(claudePane)).toEqual({ kind: "terminal" });
  setScreen(" enter to confirm · esc to cancel\n");
  expect(await client.inspect(claudePane)).toEqual({ kind: "terminal" });
  setScreen('❯ Try "edit app.css to…"\n  ⏵⏵ auto mode on (shift+tab to cycle)\n');
  expect(await client.inspect(claudePane)).toBeNull();
});

// ↓ を受けると、moved の画面に変わる架空の Claude。
function claudeSetup(moved: string | null, initial = CLAUDE_TRUST_SCREEN) {
  let screen = initial;
  const calls: unknown[] = [];
  const client = createFolderTrust(
    {
      read: async (options) => {
        calls.push(options);
        return { paneId: options.paneId, text: screen, truncated: false, revision: 0 };
      },
      sendKeys: async (options) => {
        calls.push({ keys: options.keys });
        if (moved !== null) screen = moved;
      },
      confirmFolderTrust: async (options) => {
        calls.push({ confirm: options });
      },
    },
    { pollIntervalMs: 1, focusTimeoutMs: 20 },
  );
  return { client, calls };
}

test("Claude trust moves the cursor to Yes and sends Enter only after the screen shows it there", async () => {
  const { client, calls } = claudeSetup(CLAUDE_TRUST_FOCUSED_SCREEN);
  const first = await client.inspect(claudePane);
  if (first?.kind !== "folder-trust") throw new Error("missing confirmation");
  expect(await client.accept(claudePane, first.id)).toBe("done");
  const read = { paneId: claudePane.id, source: "detection" };
  expect(calls).toEqual([
    read,
    read,
    { keys: ["down"] },
    read,
    { confirm: { paneId: claudePane.id } },
  ]);
  // 送った後の画面は、カーソルが Yes にある確認として読み、もう答えさせない。
  expect(await client.inspect(claudePane)).toEqual({ kind: "terminal" });
  expect(await client.accept(claudePane, first.id)).toBe("changed");
});

test("Claude trust with the lowercase footer also confirms after moving focus", async () => {
  const lower = (screen: string) =>
    screen.replace("Enter to confirm · Esc to cancel", "enter to confirm · esc to cancel");
  const { client } = claudeSetup(lower(CLAUDE_TRUST_FOCUSED_SCREEN), lower(CLAUDE_TRUST_SCREEN));
  const first = await client.inspect(claudePane);
  if (first?.kind !== "folder-trust") throw new Error("missing confirmation");
  expect(await client.accept(claudePane, first.id)).toBe("done");
});

test.each([
  ["the cursor never moves", null],
  [
    "another folder's prompt appears",
    CLAUDE_TRUST_FOCUSED_SCREEN.replace("acme-dashboard", "other"),
  ],
  ["the dialog disappears", "Claude Code didn't start because this folder isn't trusted."],
])("Claude trust sends no Enter when %s after the down key", async (_, moved) => {
  const { client, calls } = claudeSetup(moved);
  const first = await client.inspect(claudePane);
  if (first?.kind !== "folder-trust") throw new Error("missing confirmation");
  expect(await client.accept(claudePane, first.id)).toBe("unconfirmed");
  expect(calls.filter((call) => "keys" in (call as object))).toEqual([{ keys: ["down"] }]);
  expect(calls.filter((call) => "confirm" in (call as object))).toEqual([]);
  expect(await client.accept(claudePane, first.id)).toBe("changed");
});

test("a Yes read only after the time limit still sends no Enter", async () => {
  let screen = CLAUDE_TRUST_SCREEN;
  let keys = 0;
  const calls: unknown[] = [];
  const client = createFolderTrust(
    {
      read: async (options) => {
        // ↓ の後の読み取りだけ、上限より遅れて Yes の画面を返す。
        if (keys > 0) await new Promise((resolve) => setTimeout(resolve, 60));
        return { paneId: options.paneId, text: screen, truncated: false, revision: 0 };
      },
      sendKeys: async (options) => {
        keys += 1;
        calls.push({ keys: options.keys });
        screen = CLAUDE_TRUST_FOCUSED_SCREEN;
      },
      confirmFolderTrust: async (options) => {
        calls.push({ confirm: options });
      },
    },
    { pollIntervalMs: 1, focusTimeoutMs: 20 },
  );
  const first = await client.inspect(claudePane);
  if (first?.kind !== "folder-trust") throw new Error("missing confirmation");
  expect(await client.accept(claudePane, first.id)).toBe("unconfirmed");
  expect(calls).toEqual([{ keys: ["down"] }]);
});

test("a Yes read that wins over a late timer but finishes past the limit sends no Enter", async () => {
  let clock = 0;
  let screen = CLAUDE_TRUST_SCREEN;
  const calls: unknown[] = [];
  const client = createFolderTrust(
    {
      read: async (options) => {
        // タイマーが鳴る前に返るが、返った時点では期限を過ぎている読み取り。
        if (screen === CLAUDE_TRUST_FOCUSED_SCREEN) clock += 2_150;
        return { paneId: options.paneId, text: screen, truncated: false, revision: 0 };
      },
      sendKeys: async (options) => {
        calls.push({ keys: options.keys });
        screen = CLAUDE_TRUST_FOCUSED_SCREEN;
      },
      confirmFolderTrust: async (options) => {
        calls.push({ confirm: options });
      },
    },
    { now: () => clock, pollIntervalMs: 1, focusTimeoutMs: 2_000 },
  );
  const first = await client.inspect(claudePane);
  if (first?.kind !== "folder-trust") throw new Error("missing confirmation");
  expect(await client.accept(claudePane, first.id)).toBe("unconfirmed");
  expect(calls).toEqual([{ keys: ["down"] }]);
});
