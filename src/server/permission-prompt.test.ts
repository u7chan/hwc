import { expect, test } from "bun:test";
import {
  AGY_PERMISSION_CLEARED,
  AGY_PERMISSION_COMMAND,
  AGY_PERMISSION_SCREEN,
} from "../../e2e/fixtures/agy-permission";
import {
  CODEX_PERMISSION_CLEARED,
  CODEX_PERMISSION_COMMAND,
  CODEX_PERMISSION_REASON,
  CODEX_PERMISSION_SCREEN,
} from "../../e2e/fixtures/codex-permission";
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
  expect(parseAgyPermissionPrompt(AGY_PERMISSION_SCREEN)).toEqual({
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
  expect(parseCodexPermissionPrompt(CODEX_PERMISSION_SCREEN)).toEqual({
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
});

test("a Codex prompt without the full option list, footer, or command is not read", () => {
  expect(
    parseCodexPermissionPrompt(CODEX_PERMISSION_SCREEN.replace(/^ {2}3\. .*$/m, "")),
  ).toBeNull();
  expect(
    parseCodexPermissionPrompt(
      CODEX_PERMISSION_SCREEN.replace(
        /^ {2}2\. Yes, and don't ask again[\s\S]*?\(p\)$/m,
        "",
      ),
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
  expect(await client.answer(pane, prompt.id, "approve")).toBe("changed");
  expect(keys).toEqual([]);
});

test("a reflowed screen keeps the same id and refuses a second answer", async () => {
  const { client, keys, setScreen } = setup({
    sendKeys: async (options) => {
      keys.push([...options.keys]);
      throw new Error("unknown outcome");
    },
  });
  const prompt = await promptOf(client, pane);
  expect(await client.answer(pane, prompt.id, "approve")).toBe("send_failed");
  // 端末幅が変わって、コマンドの折り返し位置だけが変わる。
  setScreen(
    AGY_PERMISSION_SCREEN.replace(
      "   /opt/hwc-demo/bin/gh-demo.sh\npr.create",
      "   /opt/hwc-demo/bin/gh-demo.sh pr.create",
    ),
  );
  const reflowed = await client.inspect(pane);
  expect(reflowed).toMatchObject({ id: prompt.id, submitted: true });
  expect(await client.answer(pane, prompt.id, "approve")).toBe("changed");
  expect(keys).toEqual([["enter"]]);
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
