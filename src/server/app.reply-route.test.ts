import { expect, test } from "bun:test";
import { presetRoles, type DelegateRole } from "../shared/delegate-roles";
import { createTestApp, pane, state } from "./app.test-helpers";
import { createDelegateRolesStore } from "./delegate-roles";
import { herdrNoteText } from "./herdr-note";
import { createMcpSettingsStore } from "./mcp-settings";

// 返却の経路は、相手が起動したときの状態で決まる（docs/adr/mcp-server.md）。ここでは、画面からの起動と
// MCP の委譲を、同じアプリに通して確かめる。

const RETURN_MCP = ["--config", 'mcp_servers.hwc.url="http://127.0.0.1:3000/mcp"'];

// byHwc は、Herdr が報告するエージェント名が hwc の付けたものか。手で起動し直した Codex は false。
function setup(options: { codexMcp?: () => string[]; target?: string; byHwc?: boolean } = {}) {
  const settings = createMcpSettingsStore({ read: () => null, write: () => {} });
  settings.set("hwc", true);
  const sent: Array<{ paneId: string; text: string }> = [];
  const started: Array<{ paneId: string; args?: string[] }> = [];
  const workspace = state.workspaces[0]!;
  const tab = workspace.tabs[0]!;
  const panes = [
    { ...pane, id: "w1:p1", agent: "claude" },
    {
      ...pane,
      id: "w1:p3",
      agent: options.target ?? "codex",
      chat: true,
      ...(options.byHwc === false ? {} : { launchedByHwc: true as const }),
    },
  ];
  const { app } = createTestApp({
    mcpSettings: settings,
    codexMcp: options.codexMcp,
    replyShell: async (paneId) => `reply-helper ${paneId}`,
    state: { ...state, workspaces: [{ ...workspace, tabs: [{ ...tab, panes }] }] },
    panes: {
      createTab: async () => ({ paneId: "w1:p3" }),
      startAgent: async (input) => void started.push({ paneId: input.paneId, args: input.args }),
      promptNow: async (input) => void sent.push(input),
    },
  });
  const launch = () =>
    app.request("/api/panes/w1:p1/create-tab", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ agent: "codex" }),
    });
  const delegate = async () => {
    const response = await app.request("/mcp", {
      method: "POST",
      headers: { "content-type": "application/json", "x-hwc-pane": "w1:p1" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name: "delegate", arguments: { target: "w1:p3", prompt: "調べて" } },
      }),
    });
    const body = (await response.json()) as { result: { content: Array<{ text: string }> } };
    return JSON.parse(body.result.content[0]!.text) as Record<string, unknown>;
  };
  return { launch, delegate, sent, started };
}

test("a Codex pane launched from the screen with the switch on is asked to return with the tool", async () => {
  const { launch, delegate, sent, started } = setup({ codexMcp: () => RETURN_MCP });

  expect((await launch()).status).toBe(200);
  const outcome = await delegate();

  expect(started[0]?.args).toEqual(expect.arrayContaining(RETURN_MCP));
  expect(outcome).toMatchObject({ sent: true, agent: "codex", reply: "asked" });
  expect(sent[0]!.text).toContain("delegate_reply ツール");
});

test("a Codex pane that was not launched with the return MCP is not promised a reply", async () => {
  const { delegate, sent } = setup({ codexMcp: () => RETURN_MCP });

  const outcome = await delegate();

  expect(outcome).toMatchObject({ sent: true, agent: "codex", reply: "unavailable" });
  expect(outcome.note).toContain("返却は頼んでいません");
  expect(sent[0]!.text).not.toContain("delegate_reply");
});

test("a Codex pane launched while the switch was off stays one-way after the switch is turned on", async () => {
  let args: string[] = [];
  const { launch, delegate, started } = setup({ codexMcp: () => args });

  await launch();
  args = RETURN_MCP;
  const outcome = await delegate();

  expect(JSON.stringify(started[0]?.args)).not.toContain("mcp_servers");
  expect(outcome).toMatchObject({ sent: true, reply: "unavailable" });
});

test("a Codex that was started by hand in a pane hwc launched one in is not promised a reply", async () => {
  const { launch, delegate } = setup({ codexMcp: () => RETURN_MCP, byHwc: false });

  await launch();
  const outcome = await delegate();

  expect(outcome).toMatchObject({ sent: true, agent: "codex", reply: "unavailable" });
});

test("an OpenCode pane is asked to return with the shell command that names it", async () => {
  const { delegate, sent } = setup({ target: "opencode" });

  const outcome = await delegate();

  expect(outcome).toMatchObject({ sent: true, agent: "opencode", reply: "asked" });
  expect(sent[0]!.text).toContain("reply-helper w1:p3 w1:p1 completed");
  expect(sent[0]!.text).not.toContain("delegate_reply ツール");
});

// 委譲ロールで起動した Codex・OpenCode も、画面から起動したものと同じく、返却の経路が決まる。
function roleSetup(role: DelegateRole, options: { codexMcp?: () => string[] } = {}) {
  const settings = createMcpSettingsStore({ read: () => null, write: () => {} });
  settings.set("hwc", true);
  const sent: Array<{ paneId: string; text: string }> = [];
  const started: Array<{ paneId: string; kind: string; args?: string[] }> = [];
  const sessions: Array<[string, string | undefined]> = [];
  const workspace = state.workspaces[0]!;
  const tab = workspace.tabs[0]!;
  const panes = [
    { ...pane, id: "w1:p1", agent: "claude" },
    { ...pane, id: "w1:p3", agent: role.provider, chat: true, launchedByHwc: true as const },
  ];
  const delegateRoles = createDelegateRolesStore({ read: () => null, write: () => {} });
  delegateRoles.save([...presetRoles(), role]);
  const { app } = createTestApp({
    mcpSettings: settings,
    delegateRoles,
    codexMcp: options.codexMcp,
    replyShell: async (paneId) => `reply-helper ${paneId}`,
    models: {
      list: async () => [],
      efforts: async () => [],
      startArgs: async () => ["--session", "ses_role"],
      openCodeSession: async (directory, instructions) => {
        sessions.push([directory, instructions]);
        return ["--session", "ses_role"];
      },
    },
    state: { ...state, workspaces: [{ ...workspace, tabs: [{ ...tab, panes }] }] },
    panes: {
      createTab: async () => ({ paneId: "w1:p3" }),
      directory: async () => "/project",
      startAgent: async (input) =>
        void started.push({ paneId: input.paneId, kind: input.kind, args: input.args }),
      promptNow: async (input) => void sent.push(input),
    },
  });
  const call = async (name: string, args: Record<string, unknown>) => {
    const response = await app.request("/mcp", {
      method: "POST",
      headers: { "content-type": "application/json", "x-hwc-pane": "w1:p1" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name, arguments: args },
      }),
    });
    const body = (await response.json()) as { result: { content: Array<{ text: string }> } };
    return JSON.parse(body.result.content[0]!.text) as Record<string, unknown>;
  };
  return { call, sent, started, sessions };
}

const CODEX_ROLE: DelegateRole = {
  name: "Codex調査",
  hint: "",
  provider: "codex",
  endpoint: null,
  model: null,
  effort: null,
  prompt: "根拠を 3 行で返す。",
};

const OPENCODE_ROLE: DelegateRole = { ...CODEX_ROLE, name: "OpenCode調査", provider: "opencode" };

test("launch_agent with a Codex role starts it with the role and the return MCP, and the next delegate asks for a reply", async () => {
  const { call, started, sent } = roleSetup(CODEX_ROLE, { codexMcp: () => RETURN_MCP });

  const launched = await call("launch_agent", { role: "Codex調査" });
  const delegated = await call("delegate", { target: "w1:p3", prompt: "調べて" });

  expect(launched).toMatchObject({ launched: true, target: "w1:p3", agent: "codex" });
  const args = started[0]?.args ?? [];
  expect(args).toEqual(expect.arrayContaining(RETURN_MCP));
  const entry = args.find((arg) => arg.startsWith("developer_instructions=")) ?? "";
  expect(Bun.TOML.parse(entry)).toEqual({
    developer_instructions: herdrNoteText("根拠を 3 行で返す。", false),
  });
  expect(delegated).toMatchObject({ sent: true, agent: "codex", reply: "asked" });
  expect(sent[0]!.text).toContain("delegate_reply ツール");
});

test("launch_agent with an OpenCode role puts the role in the session, and the next delegate asks for a shell reply", async () => {
  const { call, started, sessions, sent } = roleSetup(OPENCODE_ROLE);

  const launched = await call("launch_agent", { role: "OpenCode調査" });
  const delegated = await call("delegate", { target: "w1:p3", prompt: "調べて" });

  expect(launched).toMatchObject({ launched: true, agent: "opencode" });
  expect(sessions).toEqual([["/project", herdrNoteText("根拠を 3 行で返す。", false)]]);
  expect(started[0]).toMatchObject({ kind: "opencode", args: ["--session", "ses_role"] });
  expect(delegated).toMatchObject({ sent: true, agent: "opencode", reply: "asked" });
  expect(sent[0]!.text).toContain("reply-helper w1:p3 w1:p1 completed");
});
