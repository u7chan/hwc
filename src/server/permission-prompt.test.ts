import { expect, test } from "bun:test";
import {
  AGY_PERMISSION_CLEARED,
  AGY_PERMISSION_COMMAND,
  AGY_PERMISSION_SCREEN,
} from "../../e2e/fixtures/agy-permission";
import {
  CODEX_PERMISSION_BODY_FOOTER_SCREEN,
  CODEX_PERMISSION_CLEARED,
  CODEX_PERMISSION_COMMAND,
  CODEX_PERMISSION_REASON,
  CODEX_PERMISSION_SCREEN,
} from "../../e2e/fixtures/codex-permission";
import { AGY_EFFORTS } from "./agy-model-id";
import {
  createPermissionPrompts,
  parseAgyPermissionPrompt,
  parseCodexPermissionPrompt,
} from "./permission-prompt";
import type { PaneClient } from "./herdr/panes";
import type { PaneState } from "./herdr/state";

const pane: PaneState = {
  id: "w1:p1",
  title: null,
  label: null,
  agent: "agy",
  agentStatus: "blocked",
  focused: true,
  chat: true,
};

const codexPane: PaneState = { ...pane, agent: "codex" };

test("the approve prompt reads the command from the screen", () => {
  expect(parseAgyPermissionPrompt(AGY_PERMISSION_SCREEN)).toMatchObject({
    command: AGY_PERMISSION_COMMAND,
    reason: null,
  });
});

test("a prompt whose cursor is not on the approve item is not read", () => {
  const moved = AGY_PERMISSION_SCREEN.replace("> 1. Yes, run command", "  1. Yes, run command");
  expect(parseAgyPermissionPrompt(moved)).toBeNull();
  const denied = AGY_PERMISSION_SCREEN.replace("  4. No, cancel", "> 4. No, cancel");
  expect(parseAgyPermissionPrompt(denied)).toBeNull();
});

test("a prompt without the full option list, footer, or status line is not read", () => {
  expect(parseAgyPermissionPrompt(AGY_PERMISSION_SCREEN.replace(/^ {2}3\. .*$/m, ""))).toBeNull();
  expect(parseAgyPermissionPrompt(AGY_PERMISSION_SCREEN.replace(/^ {2}2\. .*$/m, ""))).toBeNull();
  expect(
    parseAgyPermissionPrompt(AGY_PERMISSION_SCREEN.replace("↑/↓ Navigate", "moved")),
  ).toBeNull();
  expect(
    parseAgyPermissionPrompt(AGY_PERMISSION_SCREEN.replace("esc to cancel", "cancel")),
  ).toBeNull();
});

test("a screen with output below the status line is not a live prompt", () => {
  expect(
    parseAgyPermissionPrompt(`${AGY_PERMISSION_SCREEN}done\ndone again\ndone more`),
  ).toBeNull();
  // status line の下は 2 行まで（折り返しと、右寄せの status line）。
  expect(parseAgyPermissionPrompt(`${AGY_PERMISSION_SCREEN}done\ndone again`)).not.toBeNull();
});

test("a screen that lost the request header or command is not read", () => {
  expect(
    parseAgyPermissionPrompt(
      AGY_PERMISSION_SCREEN.replace("Requesting permission for:", "Requesting"),
    ),
  ).toBeNull();
  expect(
    parseAgyPermissionPrompt(
      AGY_PERMISSION_SCREEN.replace(
        / {3}\/opt\/hwc-demo\/bin\/gh-demo\.sh\npr\.create\n\/opt\/hwc-demo\/scratch\/pr-create\.json\n/,
        "",
      ),
    ),
  ).toBeNull();
  expect(parseAgyPermissionPrompt(AGY_PERMISSION_CLEARED)).toBeNull();
});

async function promptOf(client: ReturnType<typeof createPermissionPrompts>, target: PaneState) {
  const found = await client.inspect(target);
  if (found?.kind !== "permission")
    throw new Error(`missing permission prompt: ${found?.kind ?? "null"}`);
  return found;
}

function setup(
  overrides: Partial<Pick<PaneClient, "read" | "sendKeys">> = {},
  initial: string = AGY_PERMISSION_SCREEN,
) {
  let screen = initial;
  const reads: unknown[] = [];
  const keys: string[][] = [];
  const client = createPermissionPrompts(
    {
      read: async (options) => {
        reads.push(options);
        return { paneId: options.paneId, text: screen, truncated: false, revision: 0 };
      },
      sendKeys: async (options) => {
        keys.push([...options.keys]);
      },
      ...overrides,
    },
    // 待ちの時間はテストでは進めない。画面が消えたかを 1 回だけ確かめる。
    { sleep: async () => {}, now: () => 0, settleTimeoutMs: 0 },
  );
  return {
    client,
    reads,
    keys,
    setScreen: (value: string) => {
      screen = value;
    },
  };
}

test("inspection issues a stable id while the same prompt stays on screen", async () => {
  const { client, reads } = setup();
  const first = await promptOf(client, pane);
  expect(first).toMatchObject({
    kind: "permission",
    agent: "agy",
    command: AGY_PERMISSION_COMMAND,
    reason: null,
    submitted: false,
  });
  expect((await promptOf(client, pane)).id).toBe(first.id);
  expect(reads).toEqual([
    { paneId: pane.id, source: "detection" },
    { paneId: pane.id, source: "detection" },
  ]);
});

test("the Codex prompt folds the wrapped command and reason into one line", () => {
  expect(parseCodexPermissionPrompt(CODEX_PERMISSION_SCREEN)).toMatchObject({
    command: CODEX_PERMISSION_COMMAND,
    reason: CODEX_PERMISSION_REASON,
  });
  // 理由も折り返される。続きは空白 1 つでつないで 1 行にする。
  expect(
    parseCodexPermissionPrompt(
      CODEX_PERMISSION_SCREEN.replace(
        CODEX_PERMISSION_REASON,
        "架空の PR を作成して、\n  Web の通知の表示を確認します。",
      ),
    ),
  ).toMatchObject({ reason: "架空の PR を作成して、 Web の通知の表示を確認します。" });
});

test("a Codex prompt whose cursor is not on the approve item is not read", () => {
  const moved = CODEX_PERMISSION_SCREEN.replace("› 1. Yes, proceed (y)", "  1. Yes, proceed (y)");
  expect(parseCodexPermissionPrompt(moved)).toBeNull();
  // カーソルを 2 番（今後は確認しない）へ動かした画面。
  const onAlways = CODEX_PERMISSION_SCREEN.replace(
    "› 1. Yes, proceed (y)",
    "  1. Yes, proceed (y)",
  ).replace("  2. Yes, and don't ask again", "› 2. Yes, and don't ask again");
  expect(parseCodexPermissionPrompt(onAlways)).toBeNull();
});

// コマンド本文（heredoc）に承認メニューと同じ行を入れた画面。実メニューは 2 番が選択中。
const INJECTED_MENU = [
  "  Would you like to run the following command?",
  "  Environment: local",
  "  Reason: heredoc の承認",
  "  $ cat <<'EOF'",
  "› 1. Yes, proceed (y)",
  "2. Yes, and don't ask again for commands that start with `sample` (p)",
  "3. No, and tell Codex what to do differently (esc)",
  "Press enter to confirm or esc to cancel",
  "EOF",
  "  1. Yes, proceed (y)",
  "› 2. Yes, and don't ask again for commands that start with `cat` (p)",
  "  3. No, and tell Codex what to do differently (esc)",
  "  Press enter to confirm or esc to cancel",
].join("\n");

test("a menu-shaped command body cannot select the approve item", () => {
  // 実メニューの選択は 2 番。本文の `› 1.` を承認とみなすと、Enter が「今後は確認しない」を
  // 確定してしまう。フッター側から実メニューを読み、選択中の 1 番だけを承認とする。
  expect(parseCodexPermissionPrompt(INJECTED_MENU)).toBeNull();
});

// 実メニューの 2 番が選択中の画面。本文には偽の 1・2 番だけを入れ、3 番とフッターは実メニュー
// だけに置く。旧実装は本文の 1・2 番を拾って承認し、Enter で 2 番を確定できた。
const INJECTED_MENU_MINIMAL = [
  "  Would you like to run the following command?",
  "  Environment: local",
  "  Reason: heredoc の承認",
  "  $ cat <<'EOF'",
  "› 1. Yes, proceed (y)",
  "2. Yes, and don't ask again for commands that start with `sample` (p)",
  "EOF",
  "  1. Yes, proceed (y)",
  "› 2. Yes, and don't ask again for commands that start with `cat` (p)",
  "  3. No, and tell Codex what to do differently (esc)",
  "  Press enter to confirm or esc to cancel",
].join("\n");

test("a command body with only the first two option lines still cannot approve", () => {
  expect(parseCodexPermissionPrompt(INJECTED_MENU_MINIMAL)).toBeNull();
});

function codexHeredoc(body: string): string {
  return [
    "  Would you like to run the following command?",
    "  Environment: local",
    "  Reason: heredoc の承認",
    "  $ cat <<'EOF'",
    ...body.split("\n"),
    "  EOF",
    "",
    "› 1. Yes, proceed (y)",
    "  2. Yes, and don't ask again for commands that start with `cat <<'EOF'` (p)",
    "  3. No, and tell Codex what to do differently (esc)",
    "",
    "  Press enter to confirm or esc to cancel",
  ].join("\n");
}

// 3 番（No）を選択中にし、実メニューのフッターを欠いた部分描画。
const CODEX_THIRD_SELECTED_PARTIAL = CODEX_PERMISSION_SCREEN.replace(
  "› 1. Yes, proceed (y)",
  "  1. Yes, proceed (y)",
)
  .replace(
    "  3. No, and tell Codex what to do differently (esc)",
    "› 3. No, and tell Codex what to do differently (esc)",
  )
  .replace("\n\n  Press enter to confirm or esc to cancel\n", "\n");

// 4 番（No, cancel）を選択中にし、フッターと status line を欠いた部分描画。
const AGY_FOURTH_SELECTED_PARTIAL = AGY_PERMISSION_SCREEN.replace(
  "> 1. Yes, run command",
  "  1. Yes, run command",
)
  .replace("  4. No, cancel", "> 4. No, cancel")
  .replace("  ↑/↓ Navigate · tab Amend · ctrl+g edit/expand command\n", "")
  .replace("esc to cancel              auto · Gemini 4 Beam · low\n", "");

test("a Codex prompt without the full option list, footer, or command is not read", () => {
  expect(
    parseCodexPermissionPrompt(CODEX_PERMISSION_SCREEN.replace(/^ {2}3\. .*$/m, "")),
  ).toBeNull();
  expect(
    parseCodexPermissionPrompt(
      CODEX_PERMISSION_SCREEN.replace(/^ {2}2\. Yes, and don't ask again[\s\S]*?\(p\)$/m, ""),
    ),
  ).toBeNull();
  expect(
    parseCodexPermissionPrompt(
      CODEX_PERMISSION_SCREEN.replace("Press enter to confirm or esc to cancel", ""),
    ),
  ).toBeNull();
  expect(
    parseCodexPermissionPrompt(CODEX_PERMISSION_SCREEN.replace(/^ {2}\$ .*$/m, "")),
  ).toBeNull();
  // 2 番の選択肢は、行頭と末尾が揃っていなければ読まない。
  expect(
    parseCodexPermissionPrompt(
      CODEX_PERMISSION_SCREEN.replace("2. Yes, and don't ask again", "2. Yes, and ask again"),
    ),
  ).toBeNull();
});

test("a Codex screen with output below the footer is not a live prompt", () => {
  expect(parseCodexPermissionPrompt(`${CODEX_PERMISSION_SCREEN}done`)).toBeNull();
  expect(parseCodexPermissionPrompt(CODEX_PERMISSION_CLEARED)).toBeNull();
});

test("only the supported agents are inspected", async () => {
  const { client, reads } = setup();
  expect(await client.inspect({ ...pane, agent: "pi" })).toBeNull();
  expect(await client.inspect({ ...pane, agent: null })).toBeNull();
  expect(reads).toEqual([]);

  // agy の画面は codex のダイアログとして読まない。
  expect(await client.inspect(codexPane)).toBeNull();
  expect(reads).toHaveLength(1);
});

test("approving sends Enter once and clears the prompt", async () => {
  const { client, keys, setScreen } = setup({
    sendKeys: async (options) => {
      keys.push([...options.keys]);
      setScreen(AGY_PERMISSION_CLEARED);
    },
  });
  const prompt = await promptOf(client, pane);
  expect(await client.answer(pane, prompt.id, "approve")).toBe("done");
  expect(keys).toEqual([["enter"]]);
  expect(await client.inspect(pane)).toBeNull();
});

test("a Codex approval sends Enter once and clears the prompt", async () => {
  const { client, keys, setScreen } = setup(
    {
      sendKeys: async (options) => {
        keys.push([...options.keys]);
        setScreen(CODEX_PERMISSION_CLEARED);
      },
    },
    CODEX_PERMISSION_SCREEN,
  );
  const prompt = await promptOf(client, codexPane);
  expect(prompt).toMatchObject({ agent: "codex", command: CODEX_PERMISSION_COMMAND });
  expect(await client.answer(codexPane, prompt.id, "approve")).toBe("done");
  expect(keys).toEqual([["enter"]]);
  expect(await client.inspect(codexPane)).toBeNull();
});

test("rejecting a Codex approval sends Escape once", async () => {
  const { client, keys, setScreen } = setup(
    {
      sendKeys: async (options) => {
        keys.push([...options.keys]);
        setScreen(CODEX_PERMISSION_CLEARED);
      },
    },
    CODEX_PERMISSION_SCREEN,
  );
  const prompt = await promptOf(client, codexPane);
  expect(await client.answer(codexPane, prompt.id, "reject")).toBe("done");
  expect(keys).toEqual([["esc"]]);
});

test("rejecting sends Escape, and a second answer for the same prompt is refused", async () => {
  const { client, keys, setScreen } = setup({
    sendKeys: async (options) => {
      keys.push([...options.keys]);
      setScreen(AGY_PERMISSION_CLEARED);
    },
  });
  const prompt = await promptOf(client, pane);
  expect(await client.answer(pane, prompt.id, "reject")).toBe("done");
  expect(keys).toEqual([["esc"]]);
  expect(await client.answer(pane, prompt.id, "reject")).toBe("changed");
});

test("a prompt that does not close is reported as unconfirmed and never resent", async () => {
  const { client, keys } = setup();
  const prompt = await promptOf(client, pane);
  expect(await client.answer(pane, prompt.id, "approve")).toBe("unconfirmed");
  expect(await client.answer(pane, prompt.id, "approve")).toBe("changed");
  expect(keys).toEqual([["enter"]]);
});

test("a failed key send is not retried, and the same prompt cannot be answered again", async () => {
  const { client, keys } = setup({
    sendKeys: async (options) => {
      keys.push([...options.keys]);
      throw new Error("unknown outcome");
    },
  });
  const prompt = await promptOf(client, pane);
  expect(await client.answer(pane, prompt.id, "approve")).toBe("send_failed");
  expect(await client.answer(pane, prompt.id, "approve")).toBe("changed");
  expect(keys).toEqual([["enter"]]);
});

test("a forged id and a prompt that changed on screen are refused without sending keys", async () => {
  const { client, keys, setScreen } = setup();
  const prompt = await promptOf(client, pane);
  expect(await client.answer(pane, "forged", "approve")).toBe("changed");
  setScreen(AGY_PERMISSION_SCREEN.replace("pr-create.json", "other.json"));
  const next = await client.inspect(pane);
  if (next?.kind !== "permission") throw new Error("expected a new permission prompt");
  expect(next.id).not.toBe(prompt.id);
  expect(next.submitted).toBe(false);
  expect(await client.answer(pane, prompt.id, "approve")).toBe("changed");
  expect(keys).toEqual([]);
});

test("a reflowed screen falls back to the terminal and refuses a second answer", async () => {
  const { client, keys, setScreen } = setup({
    sendKeys: async (options) => {
      keys.push([...options.keys]);
      throw new Error("unknown outcome");
    },
  });
  const prompt = await promptOf(client, pane);
  expect(await client.answer(pane, prompt.id, "approve")).toBe("send_failed");
  // 端末幅が変わって、コマンドの折り返し位置だけが変わる。意味のある空白の変化と区別できない
  // ので、古い id では答えさせず端末で確かめてもらう。
  setScreen(
    AGY_PERMISSION_SCREEN.replace(
      "   /opt/hwc-demo/bin/gh-demo.sh\npr.create",
      "   /opt/hwc-demo/bin/gh-demo.sh pr.create",
    ),
  );
  expect(await client.inspect(pane)).toEqual({ kind: "terminal" });
  expect(await client.answer(pane, prompt.id, "approve")).toBe("changed");
  expect(keys).toEqual([["enter"]]);
  // 元の描画に戻れば、同じ id と submitted のまま。二度目は送らない。
  setScreen(AGY_PERMISSION_SCREEN);
  expect(await client.inspect(pane)).toMatchObject({ id: prompt.id, submitted: true });
});

test("a command that differs only by whitespace falls back to the terminal", async () => {
  const { client, keys, setScreen } = setup();
  const prompt = await promptOf(client, pane);
  // 折り返し位置ではなく、コマンドの意味が変わる空白の削除。空白を全部落とすと同じ文字列に
  // なるため、古い id で答えると別のコマンドを実行してしまう。
  setScreen(AGY_PERMISSION_SCREEN.replace("bin/gh-demo.sh\npr.create", "bin/gh-demo.shpr.create"));
  expect(await client.inspect(pane)).toEqual({ kind: "terminal" });
  expect(await client.answer(pane, prompt.id, "approve")).toBe("changed");
  expect(keys).toEqual([]);
});

test("a cursor moved off the approve item keeps the submitted marker", async () => {
  const { client, keys, setScreen } = setup(
    {
      sendKeys: async (options) => {
        keys.push([...options.keys]);
        throw new Error("unknown outcome");
      },
    },
    CODEX_PERMISSION_SCREEN,
  );
  const prompt = await promptOf(client, codexPane);
  expect(await client.answer(codexPane, prompt.id, "approve")).toBe("send_failed");
  // 端末側で 2 番へカーソルを動かしただけ。ダイアログは消えていないので、端末表示のまま
  // 記録を残し、1 番へ戻したときに同じ id で二度目を送らせない。
  setScreen(
    CODEX_PERMISSION_SCREEN.replace("› 1. Yes, proceed (y)", "  1. Yes, proceed (y)").replace(
      "  2. Yes, and don't ask again",
      "› 2. Yes, and don't ask again",
    ),
  );
  expect(await client.inspect(codexPane)).toEqual({ kind: "terminal" });
  setScreen(CODEX_PERMISSION_SCREEN);
  expect(await client.inspect(codexPane)).toMatchObject({ id: prompt.id, submitted: true });
  expect(await client.answer(codexPane, prompt.id, "approve")).toBe("changed");
  expect(keys).toEqual([["enter"]]);
});

test("a Codex dialog without a footer keeps the submitted marker and blocks input", async () => {
  const { client, keys, setScreen } = setup(
    {
      sendKeys: async (options) => {
        keys.push([...options.keys]);
        throw new Error("unknown outcome");
      },
    },
    CODEX_PERMISSION_SCREEN,
  );
  const prompt = await promptOf(client, codexPane);
  expect(await client.answer(codexPane, prompt.id, "approve")).toBe("send_failed");
  setScreen(CODEX_PERMISSION_SCREEN.replace("Press enter to confirm or esc to cancel", ""));
  expect(await client.inspect(codexPane)).toEqual({ kind: "terminal" });
  setScreen(CODEX_PERMISSION_SCREEN);
  expect(await client.inspect(codexPane)).toMatchObject({ id: prompt.id, submitted: true });
  expect(await client.answer(codexPane, prompt.id, "approve")).toBe("changed");
  expect(keys).toEqual([["enter"]]);
});

test("a footer in the command body does not hide a missing menu footer", async () => {
  const { client, keys, setScreen } = setup(
    {
      sendKeys: async (options) => {
        keys.push([...options.keys]);
        throw new Error("unknown outcome");
      },
    },
    CODEX_PERMISSION_BODY_FOOTER_SCREEN,
  );
  const prompt = await promptOf(client, codexPane);
  expect(await client.answer(codexPane, prompt.id, "approve")).toBe("send_failed");
  // 実メニューのフッターだけを欠いた部分描画。本文には同じフッター行が残っている。
  setScreen(
    CODEX_PERMISSION_BODY_FOOTER_SCREEN.replace(
      /\n\n {2}Press enter to confirm or esc to cancel$/,
      "",
    ),
  );
  expect(await client.inspect(codexPane)).toEqual({ kind: "terminal" });
  setScreen(CODEX_PERMISSION_BODY_FOOTER_SCREEN);
  expect(await client.inspect(codexPane)).toMatchObject({ id: prompt.id, submitted: true });
  expect(await client.answer(codexPane, prompt.id, "approve")).toBe("changed");
  expect(keys).toEqual([["enter"]]);
});

test("an agy status line in the command body does not hide a missing menu status line", async () => {
  const { client, setScreen } = setup();
  setScreen(
    AGY_PERMISSION_SCREEN.replace(
      "   /opt/hwc-demo/bin/gh-demo.sh",
      "   /opt/hwc-demo/bin/gh-demo.sh\nesc to cancel              auto · Gemini 4 Beam · low",
    ).replace(/\nesc to cancel[^\n]*\n?$/, "\n"),
  );
  expect(await client.inspect(pane)).toEqual({ kind: "terminal" });
});

test("a partial Codex dialog with the third item selected keeps the record", async () => {
  const { client, keys, setScreen } = setup(
    {
      sendKeys: async (options) => {
        keys.push([...options.keys]);
        throw new Error("unknown outcome");
      },
    },
    CODEX_PERMISSION_SCREEN,
  );
  const prompt = await promptOf(client, codexPane);
  expect(await client.answer(codexPane, prompt.id, "approve")).toBe("send_failed");
  setScreen(CODEX_THIRD_SELECTED_PARTIAL);
  expect(await client.inspect(codexPane)).toEqual({ kind: "terminal" });
  setScreen(CODEX_PERMISSION_SCREEN);
  expect(await client.inspect(codexPane)).toMatchObject({ id: prompt.id, submitted: true });
  expect(await client.answer(codexPane, prompt.id, "approve")).toBe("changed");
  expect(keys).toEqual([["enter"]]);
});

test("a partial agy dialog with the fourth item selected keeps the record", async () => {
  const { client, keys, setScreen } = setup({
    sendKeys: async (options) => {
      keys.push([...options.keys]);
      throw new Error("unknown outcome");
    },
  });
  const prompt = await promptOf(client, pane);
  expect(await client.answer(pane, prompt.id, "approve")).toBe("send_failed");
  setScreen(AGY_FOURTH_SELECTED_PARTIAL);
  expect(await client.inspect(pane)).toEqual({ kind: "terminal" });
  setScreen(AGY_PERMISSION_SCREEN);
  expect(await client.inspect(pane)).toMatchObject({ id: prompt.id, submitted: true });
  expect(await client.answer(pane, prompt.id, "approve")).toBe("changed");
  expect(keys).toEqual([["enter"]]);
});

test("a command line that keeps its whitespace in the raw screen cannot reuse the old id", async () => {
  const { client, keys, setScreen } = setup({}, codexHeredoc("  a"));
  const prompt = await promptOf(client, codexPane);
  // 行頭の空白を落としただけ。表示用のコマンドは同じでも、本文の意味は変わり得る。
  setScreen(codexHeredoc("a"));
  expect(await client.inspect(codexPane)).toEqual({ kind: "terminal" });
  expect(await client.answer(codexPane, prompt.id, "approve")).toBe("changed");
  expect(keys).toEqual([]);
});

test("a removed blank line in the command body cannot reuse the old id", async () => {
  const { client, keys, setScreen } = setup({}, codexHeredoc("  a\n\n  b"));
  const prompt = await promptOf(client, codexPane);
  setScreen(codexHeredoc("  a\n  b"));
  expect(await client.inspect(codexPane)).toEqual({ kind: "terminal" });
  expect(await client.answer(codexPane, prompt.id, "approve")).toBe("changed");
  expect(keys).toEqual([]);
});

test("an agy command line that keeps its whitespace in the raw screen cannot reuse the old id", async () => {
  const { client, keys, setScreen } = setup();
  const prompt = await promptOf(client, pane);
  setScreen(AGY_PERMISSION_SCREEN.replace("\npr.create\n", "\n  pr.create\n"));
  expect(await client.inspect(pane)).toEqual({ kind: "terminal" });
  expect(await client.answer(pane, prompt.id, "approve")).toBe("changed");
  expect(keys).toEqual([]);
});

test("an answered menu left in the scrollback is not a dialog and does not block input", async () => {
  const { client, setScreen } = setup({}, CODEX_PERMISSION_SCREEN);
  setScreen(
    `${CODEX_PERMISSION_SCREEN}✔ You approved codex to run /opt/hwc-demo/bin/gh-demo.sh this time\n\n` +
      "• Ran /opt/hwc-demo/bin/gh-demo.sh pr.create\n\n› Ask Codex to do anything\n",
  );
  expect(await client.inspect(codexPane)).toBeNull();
  setScreen(`${AGY_PERMISSION_SCREEN}done\ndone again\ndone more`);
  expect(await client.inspect(pane)).toBeNull();
});

test("an inspection queued behind an answer reads again instead of using a screen from before it", async () => {
  let release!: () => void;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  const { client } = setup({
    sendKeys: async () => {
      await held;
      throw new Error("unknown outcome");
    },
  });
  const prompt = await promptOf(client, pane);

  const answering = client.answer(pane, prompt.id, "approve");
  // 回答より前に読んだ画面。回答の後ろで使うと、記録が消えて同じ承認へもう一度答えられる。
  const queued = client.inspect(pane, async () => ({
    paneId: pane.id,
    text: AGY_PERMISSION_CLEARED,
    truncated: false,
    revision: 0,
  }));
  release();

  expect(await answering).toBe("send_failed");
  expect(await queued).toMatchObject({ id: prompt.id, submitted: true });
  expect(await client.answer(pane, prompt.id, "approve")).toBe("changed");
});

test("an unreadable screen while settling never counts as a closed dialog", async () => {
  let truncated = false;
  const client = createPermissionPrompts(
    {
      read: async (options) => ({
        paneId: options.paneId,
        text: AGY_PERMISSION_SCREEN,
        truncated,
        revision: 0,
      }),
      sendKeys: async () => {
        truncated = true;
      },
    },
    { sleep: async () => {}, now: () => 0, settleTimeoutMs: 0 },
  );
  const prompt = await promptOf(client, pane);
  expect(await client.answer(pane, prompt.id, "approve")).toBe("unconfirmed");
});

test("a different approval appearing right after the answer counts as closed", async () => {
  const next = AGY_PERMISSION_SCREEN.replaceAll("pr-create.json", "next-command.json");
  const { client, keys, setScreen } = setup({
    sendKeys: async (options) => {
      keys.push([...options.keys]);
      setScreen(next);
    },
  });
  const prompt = await promptOf(client, pane);
  expect(await client.answer(pane, prompt.id, "approve")).toBe("done");
  expect(keys).toEqual([["enter"]]);
});

test("an empty screen while settling never counts as a closed dialog", async () => {
  const { client, setScreen } = setup({
    sendKeys: async () => {
      setScreen("");
    },
  });
  const prompt = await promptOf(client, pane);
  expect(await client.answer(pane, prompt.id, "approve")).toBe("unconfirmed");
});

test("an unreadable screen falls back to the terminal instead of claiming there is no dialog", async () => {
  const client = createPermissionPrompts({
    read: async (options) => ({
      paneId: options.paneId,
      text: AGY_PERMISSION_SCREEN,
      truncated: true,
      revision: 0,
    }),
    sendKeys: async () => {},
  });
  expect(await client.inspect(pane)).toEqual({ kind: "terminal" });
});

// 狭いペイン（幅 35 列前後）で固定文言・選択肢・フッターが折り返された Codex の承認画面。
const CODEX_NARROW_SCREEN = [
  "  Would you like to run the",
  "  following command?",
  "",
  "  Environment: local",
  "",
  "  Reason:",
  "  架空の PR を作成して、",
  "  通知の表示を確認します。",
  "",
  "  $",
  "  /opt/hwc-demo/bin/gh-demo.sh",
  "  pr.create",
  "  /opt/hwc-demo/scratch/pr-create.json",
  "",
  "› 1. Yes, proceed",
  "  (y)",
  "  2. Yes, and don't ask again for",
  "     commands that start with",
  "     `/opt/hwc-demo/bin/gh-demo.sh`",
  "     (p)",
  "  3. No, and tell Codex what to do",
  "     differently (esc)",
  "",
  "  Press enter to confirm or esc to",
  "  cancel",
  "",
].join("\n");

// 狭いペイン（幅 20 列前後）で固定文言・選択肢・フッター・status line が折り返された agy の承認画面。
const AGY_NARROW_SCREEN = [
  "Command",
  "────────────────────",
  "",
  "Requesting permission",
  "for:",
  "  /opt/hwc-demo/bin/gh-demo.sh",
  "  pr.create",
  "  /opt/hwc-demo/scratch/pr-create.json",
  "",
  "Run this",
  "command?",
  "> 1. Yes, run",
  "  command",
  "  2.",
  "  Yes, and always",
  "  3.",
  "  Yes, and persist",
  "  4. No,",
  "  cancel",
  "",
  "  ↑/↓",
  "  Navigate · tab",
  "  Amend · ctrl+g",
  "esc to",
  "cancel",
  "auto · Gemini 4",
  "Beam · low",
  "",
].join("\n");

test("a narrow wrapped Codex permission prompt is still readable", () => {
  expect(parseCodexPermissionPrompt(CODEX_NARROW_SCREEN)).toMatchObject({
    command: CODEX_PERMISSION_COMMAND,
    reason: "架空の PR を作成して、 通知の表示を確認します。",
  });
});

test("a narrow wrapped Codex prompt still rejects non-selected or answered screens", async () => {
  const moved = CODEX_NARROW_SCREEN.replace("› 1. Yes, proceed", "  1. Yes, proceed").replace(
    "  3. No, and tell Codex what to do",
    "› 3. No, and tell Codex what to do",
  );
  expect(parseCodexPermissionPrompt(moved)).toBeNull();
  const { client, setScreen } = setup({}, moved);
  // カーソルが動いた折り返し画面は、消えたとみなさず端末表示に倒す。
  expect(await client.inspect(codexPane)).toEqual({ kind: "terminal" });

  // フッターの下に出力が続く回答済みメニューはダイアログとみなさない。
  setScreen(`${CODEX_NARROW_SCREEN}✔ You approved codex\n`);
  expect(parseCodexPermissionPrompt(`${CODEX_NARROW_SCREEN}✔ You approved codex\n`)).toBeNull();
  expect(await client.inspect(codexPane)).toBeNull();
});

test("a narrow wrapped Codex prompt with a truncated footer keeps the submitted record", async () => {
  const { client, keys, setScreen } = setup(
    {
      sendKeys: async (options) => {
        keys.push([...options.keys]);
        throw new Error("unknown outcome");
      },
    },
    CODEX_NARROW_SCREEN,
  );
  const prompt = await promptOf(client, codexPane);
  expect(await client.answer(codexPane, prompt.id, "approve")).toBe("send_failed");
  // 折り返されたフッターの末尾行 `cancel` だけが欠けた部分描画。消失扱いせず端末表示へ倒す。
  setScreen(CODEX_NARROW_SCREEN.replace("\n  cancel\n", "\n"));
  expect(await client.inspect(codexPane)).toEqual({ kind: "terminal" });
  setScreen(CODEX_NARROW_SCREEN);
  expect(await client.inspect(codexPane)).toMatchObject({ id: prompt.id, submitted: true });
  expect(await client.answer(codexPane, prompt.id, "approve")).toBe("changed");
  expect(keys).toEqual([["enter"]]);
});

test("a standalone $ inside a Codex heredoc body does not hide the start of the command", async () => {
  const screen = codexHeredoc("  $\n  echo hello");
  expect(parseCodexPermissionPrompt(screen)).toMatchObject({
    command: "cat <<'EOF' $ echo hello EOF",
  });
  // 折り返された `$` がコマンド先頭にも本文にもある場合は曖昧なので端末表示へ倒す。
  const ambiguous = CODEX_NARROW_SCREEN.replace(
    "  pr.create",
    "  cat <<'EOF'\n  $\n  echo hello\n  EOF",
  );
  expect(parseCodexPermissionPrompt(ambiguous)).toBeNull();
  const { client } = setup({}, ambiguous);
  expect(await client.inspect(codexPane)).toEqual({ kind: "terminal" });
});

test("a narrow wrapped Codex prompt with a menu-shaped command body still refuses approval", () => {
  const injected = CODEX_NARROW_SCREEN.replace(
    "  /opt/hwc-demo/scratch/pr-create.json",
    "  /opt/hwc-demo/scratch/pr-create.json\n› 1. Yes, proceed\n  (y)",
  ).replace("› 1. Yes, proceed\n  (y)\n  2.", "  1. Yes, proceed\n  (y)\n› 2.");
  expect(parseCodexPermissionPrompt(injected)).toBeNull();
});

test("a narrow wrapped agy permission prompt is still readable", () => {
  expect(parseAgyPermissionPrompt(AGY_NARROW_SCREEN)).toMatchObject({
    command: AGY_PERMISSION_COMMAND,
    reason: null,
  });
  // status line の続きが 3 行に折り返されても、AGY_EFFORTS の全段階で後続出力と誤認せず読む。
  for (const effort of AGY_EFFORTS) {
    const wrappedThree = AGY_NARROW_SCREEN.replace(
      "auto · Gemini 4\nBeam · low",
      `auto · Gemini\n4 Beam ·\n${effort}`,
    );
    expect(parseAgyPermissionPrompt(wrappedThree)).toMatchObject({
      command: AGY_PERMISSION_COMMAND,
      reason: null,
    });
  }
  // 背景タスク表示まで折り返されても status line として読む。
  const wrappedTasks = AGY_NARROW_SCREEN.replace(
    "auto · Gemini 4\nBeam · low",
    "auto · Gemini 4\nHydrogen · low\n· 1 task(s) ·\n/tasks",
  );
  expect(parseAgyPermissionPrompt(wrappedTasks)).toMatchObject({
    command: AGY_PERMISSION_COMMAND,
    reason: null,
  });
});

test("bullet output starting with middle dot below agy status line is not treated as status", async () => {
  const bullets = "· first item\n· second item\n· third item\n";
  expect(parseAgyPermissionPrompt(`${AGY_PERMISSION_SCREEN}${bullets}`)).toBeNull();
  expect(parseAgyPermissionPrompt(`${AGY_NARROW_SCREEN}${bullets}`)).toBeNull();
  const { client, setScreen } = setup({}, `${AGY_PERMISSION_SCREEN}${bullets}`);
  expect(await client.inspect(pane)).toBeNull();
  setScreen(`${AGY_NARROW_SCREEN}${bullets}`);
  expect(await client.inspect(pane)).toBeNull();
});

test("a narrow wrapped agy prompt reflowing the status continuation falls back to terminal", async () => {
  const { client, keys, setScreen } = setup(
    {
      sendKeys: async (options) => {
        keys.push([...options.keys]);
        throw new Error("unknown outcome");
      },
    },
    AGY_NARROW_SCREEN,
  );
  const prompt = await promptOf(client, pane);
  expect(await client.answer(pane, prompt.id, "approve")).toBe("send_failed");
  // status line の続きの折り返しだけが変わった画面は、同じ id で答えさせず端末表示に倒す。
  setScreen(
    AGY_NARROW_SCREEN.replace("auto · Gemini 4\nBeam · low", "auto · Gemini\n4 Beam · low"),
  );
  expect(await client.inspect(pane)).toEqual({ kind: "terminal" });
  expect(await client.answer(pane, prompt.id, "approve")).toBe("changed");
  // status line が 3 行の途中までしか描けていない画面でも記録を消さない。
  setScreen(AGY_NARROW_SCREEN.replace("auto · Gemini 4\nBeam · low", "auto ·\nGemini 4\nBeam ·"));
  expect(await client.inspect(pane)).toEqual({ kind: "terminal" });
  setScreen(AGY_NARROW_SCREEN);
  expect(await client.inspect(pane)).toMatchObject({ id: prompt.id, submitted: true });
  expect(keys).toEqual([["enter"]]);
});

test("a narrow wrapped agy prompt with moved cursor or missing status line stays terminal", async () => {
  const moved = AGY_NARROW_SCREEN.replace("> 1. Yes, run", "  1. Yes, run").replace(
    "  4. No,",
    "> 4. No,",
  );
  expect(parseAgyPermissionPrompt(moved)).toBeNull();
  const { client, setScreen } = setup({}, moved);
  expect(await client.inspect(pane)).toEqual({ kind: "terminal" });

  // status line が欠けた折り返し画面（フッターが末尾）。
  const partial = AGY_NARROW_SCREEN.replace(/esc to[\s\S]*$/, "");
  setScreen(partial);
  expect(parseAgyPermissionPrompt(partial)).toBeNull();
  expect(await client.inspect(pane)).toEqual({ kind: "terminal" });

  // status line の下に 3 行以上続く回答済みメニューはダイアログとみなさない。
  setScreen(`${AGY_NARROW_SCREEN}done\ndone again\ndone more\n`);
  expect(await client.inspect(pane)).toBeNull();
});

function codexOptionsScreen(options: readonly string[]): string {
  return [
    "  Would you like to run the following command?",
    "",
    "  Environment: local",
    "",
    "  Reason: テスト用のチェックを再実行します。",
    "",
    "  $ export",
    "  DEMO_MODE=1",
    "  /opt/hwc-demo/bin/check.sh > '/tmp/demo-check.log' 2>&1",
    '  exit "$?"',
    "",
    "",
    ...options,
    "",
    "  Press enter to confirm or esc to cancel",
    "",
  ].join("\n");
}

const CODEX_TWO_OPTION_SCREEN = codexOptionsScreen([
  "› 1. Yes, proceed (y)",
  "  2. No, and tell Codex what to do differently (esc)",
]);

test("a two-option Codex prompt without a prefix rule is readable and answerable", async () => {
  expect(parseCodexPermissionPrompt(CODEX_TWO_OPTION_SCREEN)).toMatchObject({
    command:
      "export DEMO_MODE=1 /opt/hwc-demo/bin/check.sh > '/tmp/demo-check.log' 2>&1 exit \"$?\"",
    reason: "テスト用のチェックを再実行します。",
  });

  // 狭い端末幅で折り返された 2 択画面。
  const narrowTwo = CODEX_NARROW_SCREEN.replace(
    / {2}2\. Yes, and don't ask again for[\s\S]*? {2}3\. No, and tell Codex what to do\n {5}differently \(esc\)/,
    "  2. No, and tell Codex what to do\n     differently (esc)",
  );
  expect(parseCodexPermissionPrompt(narrowTwo)).toMatchObject({
    command: CODEX_PERMISSION_COMMAND,
    reason: "架空の PR を作成して、 通知の表示を確認します。",
  });

  const { client, keys, setScreen } = setup(
    {
      sendKeys: async (options) => {
        keys.push([...options.keys]);
        setScreen(CODEX_PERMISSION_CLEARED);
      },
    },
    CODEX_TWO_OPTION_SCREEN,
  );
  const prompt = await promptOf(client, codexPane);
  expect(await client.answer(codexPane, prompt.id, "approve")).toBe("done");
  expect(keys).toEqual([["enter"]]);
});

test("a two-option Codex prompt keeps the submitted record on cursor move or partial render", async () => {
  const { client, keys, setScreen } = setup(
    {
      sendKeys: async (options) => {
        keys.push([...options.keys]);
        throw new Error("unknown outcome");
      },
    },
    CODEX_TWO_OPTION_SCREEN,
  );
  const prompt = await promptOf(client, codexPane);
  expect(await client.answer(codexPane, prompt.id, "approve")).toBe("send_failed");

  // 2 番（拒否）へカーソルを動かした画面、およびフッター欠けの部分描画。
  const onDeny = CODEX_TWO_OPTION_SCREEN.replace(
    "› 1. Yes, proceed (y)",
    "  1. Yes, proceed (y)",
  ).replace(
    "  2. No, and tell Codex what to do differently (esc)",
    "› 2. No, and tell Codex what to do differently (esc)",
  );
  expect(parseCodexPermissionPrompt(onDeny)).toBeNull();
  setScreen(onDeny);
  expect(await client.inspect(codexPane)).toEqual({ kind: "terminal" });

  const partialDeny = onDeny.replace("\n  Press enter to confirm or esc to cancel\n", "\n");
  setScreen(partialDeny);
  expect(await client.inspect(codexPane)).toEqual({ kind: "terminal" });

  const truncatedDeny = CODEX_TWO_OPTION_SCREEN.replace(
    / {2}2\. No, and tell Codex what to do differently \(esc\)[\s\S]*$/,
    "  2. No, and tell Codex",
  );
  setScreen(truncatedDeny);
  expect(await client.inspect(codexPane)).toEqual({ kind: "terminal" });

  setScreen(CODEX_TWO_OPTION_SCREEN);
  expect(await client.inspect(codexPane)).toMatchObject({ id: prompt.id, submitted: true });
  expect(await client.answer(codexPane, prompt.id, "approve")).toBe("changed");
  expect(keys).toEqual([["enter"]]);

  // 回答済みの 2 択メニューがスクロールバックに残っていても承認待ちにしない。
  setScreen(`${CODEX_TWO_OPTION_SCREEN}✔ You approved codex\n`);
  expect(await client.inspect(codexPane)).toBeNull();
});

test("Codex prompts with known session, permission, and continue options are readable", async () => {
  const sessionPrompt = codexOptionsScreen([
    "› 1. Yes, proceed (y)",
    "  2. Yes, and don't ask again for this command in this session (a)",
    "  3. No, and tell Codex what to do differently (esc)",
  ]);
  expect(parseCodexPermissionPrompt(sessionPrompt)).not.toBeNull();

  const sessionWrapped = codexOptionsScreen([
    "› 1. Yes, proceed (y)",
    "  2. Yes, and don't ask again for",
    "     this command in this session",
    "  3. No, and tell Codex what to do differently (esc)",
  ]);
  expect(parseCodexPermissionPrompt(sessionWrapped)).not.toBeNull();

  const permissionsPrompt = codexOptionsScreen([
    "› 1. Yes, proceed (y)",
    "  2. Yes, and allow these permissions for this session (a)",
    "  3. No, and tell Codex what to do differently (esc)",
  ]);
  expect(parseCodexPermissionPrompt(permissionsPrompt)).not.toBeNull();

  const fourOptionPrompt = codexOptionsScreen([
    "› 1. Yes, proceed (y)",
    "  2. Yes, and don't ask again for commands that start with",
    "     `/opt/hwc-demo/bin/check.sh` (p)",
    "  3. No, continue without running it (n)",
    "  4. No, and tell Codex what to do differently (esc)",
  ]);
  expect(parseCodexPermissionPrompt(fourOptionPrompt)).not.toBeNull();

  const fiveOptionPrompt = codexOptionsScreen([
    "› 1. Yes, proceed (y)",
    "  2. Yes, and don't ask again for this command in this session (a)",
    "  3. Yes, and don't ask again for commands that start with `/opt/hwc-demo/bin/check.sh` (p)",
    "  4. No, continue without running it (n)",
    "  5. No, and tell Codex what to do differently (esc)",
  ]);
  expect(parseCodexPermissionPrompt(fiveOptionPrompt)).not.toBeNull();

  // セッション許可へカーソルを動かし、折り返しの途中や後続欠けの部分描画でも記録を残す。
  const { client, keys, setScreen } = setup(
    {
      sendKeys: async (options) => {
        keys.push([...options.keys]);
        throw new Error("unknown outcome");
      },
    },
    sessionPrompt,
  );
  const prompt = await promptOf(client, codexPane);
  expect(await client.answer(codexPane, prompt.id, "approve")).toBe("send_failed");
  const partialMiddleScreens = [
    [
      "  1. Yes, proceed (y)",
      "› 2. Yes, and don't ask again for",
      "     this command in this session (a)",
    ],
    [
      "  1. Yes, proceed (y)",
      "› 2. Yes, and don't ask again for",
      "     this command in this session",
      "     (a)",
    ],
    [
      "  1. Yes, proceed (y)",
      "› 2. Yes, and don't ask again for",
      "     this command in this session",
      "     (",
    ],
    [
      "  1. Yes, proceed (y)",
      "› 2. Yes, and don't ask again for",
      "     this command in this session",
      "     (a",
    ],
    [
      "  1. Yes, proceed (y)",
      "› 2. Yes, and don't ask again for",
      "     this command in this session (a",
    ],
    ["  1. Yes, proceed (y)", "› 2. Yes, and don't ask again for", "     this command in"],
    ["  1. Yes, proceed (y)", "› 2. Yes, and allow these", "     permissions for"],
    [
      "  1. Yes, proceed (y)",
      "› 2. Yes, and don't ask again for",
      "     commands that start with",
      "     `/opt/hwc-demo/bin/check.sh",
    ],
    [
      "  1. Yes, proceed (y)",
      "  2. Yes, and don't ask again for commands that start with `/opt/hwc-demo/bin/check.sh` (p)",
      "› 3. No, continue",
      "     without",
    ],
  ];
  for (const partialOptions of partialMiddleScreens) {
    setScreen(
      codexOptionsScreen(partialOptions).replace(
        "\n  Press enter to confirm or esc to cancel\n",
        "\n",
      ),
    );
    expect(await client.inspect(codexPane)).toEqual({ kind: "terminal" });
  }
  setScreen(sessionPrompt);
  expect(await client.inspect(codexPane)).toMatchObject({ id: prompt.id, submitted: true });
  expect(await client.answer(codexPane, prompt.id, "approve")).toBe("changed");
  expect(keys).toEqual([["enter"]]);
});

test("unknown middle options, numbering gaps, and injected two-option menus are rejected", () => {
  // ネットワーク許可などコマンド承認以外の中間選択肢は読まない。
  expect(
    parseCodexPermissionPrompt(
      codexOptionsScreen([
        "› 1. Yes, proceed (y)",
        "  2. Yes, and allow this host in the future (a)",
        "  3. No, and tell Codex what to do differently (esc)",
      ]),
    ),
  ).toBeNull();

  // 番号が飛んでいる壊れた画面（3 番が欠けている）。
  expect(
    parseCodexPermissionPrompt(
      codexOptionsScreen([
        "› 1. Yes, proceed (y)",
        "  2. Yes, and don't ask again for this command in this session (a)",
        "  4. No, and tell Codex what to do differently (esc)",
      ]),
    ),
  ).toBeNull();

  // 2 択の 1 番と 2 番の間にゴミ行が挟まっている。
  expect(
    parseCodexPermissionPrompt(
      codexOptionsScreen([
        "› 1. Yes, proceed (y)",
        "  EOF",
        "  2. No, and tell Codex what to do differently (esc)",
      ]),
    ),
  ).toBeNull();

  // heredoc 内に 1 番の偽メニューがあり、実メニューは 2 番が選択中。
  const injectedTwo = [
    "  Would you like to run the following command?",
    "  Environment: local",
    "  $ cat <<'EOF'",
    "› 1. Yes, proceed (y)",
    "  EOF",
    "  1. Yes, proceed (y)",
    "› 2. No, and tell Codex what to do differently (esc)",
    "  Press enter to confirm or esc to cancel",
  ].join("\n");
  expect(parseCodexPermissionPrompt(injectedTwo)).toBeNull();
});
