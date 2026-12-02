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
import type { AppState } from "./herdr/state";
import { createFakeStore, createTestApp, pane, state } from "./app.test-helpers";

function permissionApp(
  options: {
    agent?: "agy" | "codex";
    dialogAfterFirstRead?: boolean;
    status?: "blocked" | "idle";
    readThrows?: boolean;
    truncated?: boolean;
  } = {},
) {
  const agent = options.agent ?? "agy";
  let screen: string = agent === "codex" ? CODEX_PERMISSION_SCREEN : AGY_PERMISSION_SCREEN;
  const cleared = agent === "codex" ? CODEX_PERMISSION_CLEARED : AGY_PERMISSION_CLEARED;
  let reads = 0;
  let keys = 0;
  let inputs = 0;
  let stops = 0;
  // 会話を持つエージェント。Herdr の状態は承認待ちなので blocked。
  const agentPane = {
    ...pane,
    agent,
    chat: true,
    agentStatus: options.status ?? ("blocked" as const),
  };
  const agentState: AppState = {
    ...state,
    workspaces: [
      { ...state.workspaces[0]!, tabs: [{ ...state.workspaces[0]!.tabs[0]!, panes: [agentPane] }] },
    ],
  };
  const store = createFakeStore(agentState);
  const { app } = createTestApp({
    store,
    panes: {
      read: async ({ paneId, source }) => {
        if (options.readThrows) throw new Error("herdr down");
        // 最初の確認ではまだダイアログが無く、送信直前の読み直しで現れる競合を再現する。
        if (source === "detection" && options.dialogAfterFirstRead && reads++ === 0) {
          return { paneId, text: "> \n", truncated: false, revision: 0 };
        }
        return {
          paneId,
          text: source === "detection" ? screen : "terminal output",
          truncated: options.truncated === true,
          revision: 0,
        };
      },
      sendKeys: async ({ keys: sent }) => {
        keys += 1;
        // 実機では Enter で承諾するとダイアログが消え、コマンドの実行に変わる。
        if (sent.includes("enter") || sent.includes("esc")) screen = cleared;
      },
      send: async () => {
        inputs += 1;
      },
      stop: async () => {
        stops += 1;
      },
    },
  });
  const inspect = async () =>
    (await (await app.request("/api/panes/w1:p1/output")).json()) as {
      interaction: {
        id?: string;
        kind: string;
        agent?: string;
        submitted?: boolean;
        command?: string;
        reason?: string | null;
        directory?: string;
      } | null;
    };
  const confirm = (id: unknown, decision: unknown = "approve") =>
    app.request("/api/panes/w1:p1/confirm-permission", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id, decision }),
    });
  return {
    app,
    inspect,
    confirm,
    store,
    setScreen: (text: string) => {
      screen = text;
    },
    counts: () => ({ keys, inputs, stops }),
  };
}

test("output reports an approval prompt with the command it would run", async () => {
  const fixture = permissionApp();
  expect((await fixture.inspect()).interaction).toMatchObject({
    kind: "permission",
    agent: "agy",
    command: AGY_PERMISSION_COMMAND,
    submitted: false,
  });
  expect(fixture.counts()).toEqual({ keys: 0, inputs: 0, stops: 0 });
});

test("approving sends one key and clears the prompt", async () => {
  const fixture = permissionApp();
  const { interaction } = await fixture.inspect();
  expect((await fixture.confirm(interaction!.id)).status).toBe(200);
  expect(fixture.counts().keys).toBe(1);
  expect((await fixture.inspect()).interaction).toBeNull();
  // 同じ画面が消えたあとの再送は、新しい承認として扱わない。
  expect((await fixture.confirm(interaction!.id)).status).toBe(409);
  expect(fixture.counts().keys).toBe(1);
});

test("a double tap never sends a second key", async () => {
  const fixture = permissionApp();
  const { interaction } = await fixture.inspect();
  const results = await Promise.all([
    fixture.confirm(interaction!.id),
    fixture.confirm(interaction!.id),
  ]);
  expect(results.map((result) => result.status).sort()).toEqual([200, 409]);
  expect(fixture.counts().keys).toBe(1);
});

test("rejecting is offered as a decision and malformed bodies are rejected without keys", async () => {
  const fixture = permissionApp();
  for (const decision of [null, false, 0, "", [], {}, "always"]) {
    expect((await fixture.confirm("forged", decision)).status).toBe(400);
  }
  const { interaction } = await fixture.inspect();
  expect((await fixture.confirm("forged", "reject")).status).toBe(409);
  expect((await fixture.confirm(interaction!.id, "reject")).status).toBe(200);
  expect(fixture.counts().keys).toBe(1);
});

test("a dialog that opens after the first check still stops the send", async () => {
  const fixture = permissionApp({ dialogAfterFirstRead: true });
  const input = await fixture.app.request("/api/panes/w1:p1/input", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ text: "hello", submit: true }),
  });
  expect(input.status).toBe(409);
  expect(await input.json()).toEqual({ error: "confirmation_pending" });
  // 停止も確認への回答になってしまうので、状態が working でなくても断る。
  const stop = await fixture.app.request("/api/panes/w1:p1/stop", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: "{}",
  });
  expect(stop.status).toBe(409);
  expect(fixture.counts()).toEqual({ keys: 0, inputs: 0, stops: 0 });
});

test("normal input is refused while the approval prompt is on screen", async () => {
  const fixture = permissionApp();
  // 本文の Enter が承認の確定になってしまうので、入力欄が閉じていても BFF で断る。
  const input = await fixture.app.request("/api/panes/w1:p1/input", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ text: "hello", submit: true }),
  });
  expect(input.status).toBe(409);
  expect(await input.json()).toEqual({ error: "confirmation_pending" });
  // 停止も確認への回答になってしまうので、状態が working でなくても断る。
  const stop = await fixture.app.request("/api/panes/w1:p1/stop", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: "{}",
  });
  expect(stop.status).toBe(409);
  expect(fixture.counts()).toEqual({ keys: 0, inputs: 0, stops: 0 });
});

test("a prompt that is not on screen is not offered and cannot be answered", async () => {
  const fixture = permissionApp();
  const { interaction } = await fixture.inspect();
  fixture.setScreen(AGY_PERMISSION_CLEARED);
  expect((await fixture.inspect()).interaction).toBeNull();
  expect((await fixture.confirm(interaction!.id)).status).toBe(409);
  expect(fixture.counts().keys).toBe(0);
});

test("a pane that reports a permission prompt is not answered when the agent changed", async () => {
  const fixture = permissionApp();
  const { interaction } = await fixture.inspect();
  fixture.store.push(
    {
      ...state,
      workspaces: [
        {
          ...state.workspaces[0]!,
          tabs: [
            {
              ...state.workspaces[0]!.tabs[0]!,
              panes: [{ ...pane, agent: "codex", chat: true, agentStatus: "blocked" }],
            },
          ],
        },
      ],
    },
    true,
  );
  expect((await fixture.confirm(interaction!.id)).status).toBe(409);
  expect(fixture.counts().keys).toBe(0);
});

test("stop on an idle pane does not read the screen, so a read failure keeps the old no-op", async () => {
  const fixture = permissionApp({ status: "idle", readThrows: true });
  const stop = await fixture.app.request("/api/panes/w1:p1/stop", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: "{}",
  });
  expect(stop.status).toBe(200);
  expect(await stop.json()).toEqual({ ok: true });
  expect(fixture.counts()).toEqual({ keys: 0, inputs: 0, stops: 0 });
});

test("an empty screen on an agy chat pane is not reported as a terminal interaction", async () => {
  const fixture = permissionApp();
  fixture.setScreen("");
  // 空の detection を folder-trust が terminal と読むと、会話が一瞬端末表示に落ちる。
  expect((await fixture.inspect()).interaction).toBeNull();
});

test("an unreadable screen falls back to the terminal and still refuses input", async () => {
  const fixture = permissionApp({ truncated: true });
  // ダイアログが無いとは言えないので、会話ではなく端末表示に倒す。
  expect((await fixture.inspect()).interaction).toEqual({ kind: "terminal" });
  const input = await fixture.app.request("/api/panes/w1:p1/input", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ text: "hello", submit: true }),
  });
  expect(input.status).toBe(409);
  expect(fixture.counts()).toEqual({ keys: 0, inputs: 0, stops: 0 });
});

test("a Codex approval reports its command and reason", async () => {
  const fixture = permissionApp({ agent: "codex" });
  expect((await fixture.inspect()).interaction).toMatchObject({
    kind: "permission",
    agent: "codex",
    command: CODEX_PERMISSION_COMMAND,
    reason: CODEX_PERMISSION_REASON,
    submitted: false,
  });
  expect(fixture.counts()).toEqual({ keys: 0, inputs: 0, stops: 0 });
});

test("approving and rejecting a Codex prompt each send one key and clear it", async () => {
  for (const decision of ["approve", "reject"] as const) {
    const fixture = permissionApp({ agent: "codex" });
    const { interaction } = await fixture.inspect();
    expect((await fixture.confirm(interaction!.id, decision)).status).toBe(200);
    expect(fixture.counts().keys).toBe(1);
    expect((await fixture.inspect()).interaction).toBeNull();
    // 同じ画面が消えたあとの再送は、新しい承認として扱わない。
    expect((await fixture.confirm(interaction!.id, decision)).status).toBe(409);
  }
});

test("normal input and stop are refused while a Codex approval is on screen", async () => {
  const fixture = permissionApp({ agent: "codex" });
  expect((await fixture.inspect()).interaction).toMatchObject({ kind: "permission" });
  const input = await fixture.app.request("/api/panes/w1:p1/input", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ text: "hello", submit: true }),
  });
  expect(input.status).toBe(409);
  const stop = await fixture.app.request("/api/panes/w1:p1/stop", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: "{}",
  });
  expect(stop.status).toBe(409);
  expect(fixture.counts()).toEqual({ keys: 0, inputs: 0, stops: 0 });
});

test("a Codex dialog that cannot be answered still blocks input and falls back to the terminal", async () => {
  const fixture = permissionApp({ agent: "codex" });
  // 端末側でカーソルが 2 番（今後は確認しない）へ動いた画面。承認としては読めないが、
  // ダイアログは消えていない。
  fixture.setScreen(
    CODEX_PERMISSION_SCREEN.replace("› 1. Yes, proceed (y)", "  1. Yes, proceed (y)").replace(
      "  2. Yes, and don't ask again",
      "› 2. Yes, and don't ask again",
    ),
  );
  expect((await fixture.inspect()).interaction).toEqual({ kind: "terminal" });
  const input = await fixture.app.request("/api/panes/w1:p1/input", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ text: "hello", submit: true }),
  });
  expect(input.status).toBe(409);
  const stop = await fixture.app.request("/api/panes/w1:p1/stop", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: "{}",
  });
  expect(stop.status).toBe(409);
  expect(fixture.counts()).toEqual({ keys: 0, inputs: 0, stops: 0 });
});

test("a Codex dialog with a missing footer still blocks input", async () => {
  const fixture = permissionApp({ agent: "codex" });
  fixture.setScreen(CODEX_PERMISSION_SCREEN.replace("Press enter to confirm or esc to cancel", ""));
  expect((await fixture.inspect()).interaction).toEqual({ kind: "terminal" });
  const input = await fixture.app.request("/api/panes/w1:p1/input", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ text: "hello", submit: true }),
  });
  expect(input.status).toBe(409);
  expect(fixture.counts()).toEqual({ keys: 0, inputs: 0, stops: 0 });
});

test("a footer in the command body does not hide a missing menu footer", async () => {
  const fixture = permissionApp({ agent: "codex" });
  fixture.setScreen(
    CODEX_PERMISSION_BODY_FOOTER_SCREEN.replace(
      /\n\n {2}Press enter to confirm or esc to cancel$/,
      "",
    ),
  );
  expect((await fixture.inspect()).interaction).toEqual({ kind: "terminal" });
  const input = await fixture.app.request("/api/panes/w1:p1/input", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ text: "hello", submit: true }),
  });
  expect(input.status).toBe(409);
  expect(fixture.counts()).toEqual({ keys: 0, inputs: 0, stops: 0 });
});

test("a partial Codex dialog with the third item selected still blocks input", async () => {
  const fixture = permissionApp({ agent: "codex" });
  fixture.setScreen(
    CODEX_PERMISSION_SCREEN.replace("› 1. Yes, proceed (y)", "  1. Yes, proceed (y)")
      .replace(
        "  3. No, and tell Codex what to do differently (esc)",
        "› 3. No, and tell Codex what to do differently (esc)",
      )
      .replace("\n\n  Press enter to confirm or esc to cancel\n", "\n"),
  );
  expect((await fixture.inspect()).interaction).toEqual({ kind: "terminal" });
  const input = await fixture.app.request("/api/panes/w1:p1/input", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ text: "hello", submit: true }),
  });
  expect(input.status).toBe(409);
  expect(fixture.counts()).toEqual({ keys: 0, inputs: 0, stops: 0 });
});

test("a partial agy dialog with the fourth item selected still blocks input", async () => {
  const fixture = permissionApp();
  fixture.setScreen(
    AGY_PERMISSION_SCREEN.replace("> 1. Yes, run command", "  1. Yes, run command")
      .replace("  4. No, cancel", "> 4. No, cancel")
      .replace("  ↑/↓ Navigate · tab Amend · ctrl+g edit/expand command\n", "")
      .replace("esc to cancel              auto · Gemini 4 Beam · low\n", ""),
  );
  expect((await fixture.inspect()).interaction).toEqual({ kind: "terminal" });
  const input = await fixture.app.request("/api/panes/w1:p1/input", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ text: "hello", submit: true }),
  });
  expect(input.status).toBe(409);
  expect(fixture.counts()).toEqual({ keys: 0, inputs: 0, stops: 0 });
});

test("an answered Codex menu below output does not block input", async () => {
  const fixture = permissionApp({ agent: "codex", status: "idle" });
  fixture.setScreen(
    `${CODEX_PERMISSION_SCREEN}✔ You approved codex to run /opt/hwc-demo/bin/gh-demo.sh this time\n\n` +
      "• Ran /opt/hwc-demo/bin/gh-demo.sh pr.create\n\n› Ask Codex to do anything\n",
  );
  // 回答済みのメニューがスクロールバックに残っているだけ。端末表示にも入力ガードにもしない。
  expect((await fixture.inspect()).interaction).toBeNull();
  const input = await fixture.app.request("/api/panes/w1:p1/input", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ text: "hello", submit: true }),
  });
  expect(input.status).toBe(200);
  expect(fixture.counts().inputs).toBe(1);
});
