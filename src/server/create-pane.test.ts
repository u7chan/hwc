import { expect, mock, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ensureClaudeSettings } from "./claude-settings";
import { createPane, startAgentInPane } from "./create-pane";
import { CODEX_BASE_ARGS } from "./codex-args.test-helpers";
import { codexReplyArgs } from "./codex-mcp";
import { ensureSystemPromptFile, herdrNoteText } from "./herdr-note";
import type { AgentStartOptions, CreateTabOptions, RenameOptions } from "./herdr/panes";
import { HerdrError } from "./herdr/socket";
import { ensurePiMcpExtension } from "./pi-mcp";

function createFakePanes() {
  const calls: string[] = [];
  const panes = {
    directory: mock(async (_options: { paneId: string }) => "/project"),
    createTab: mock(async (_options: CreateTabOptions) => {
      calls.push("createTab");
      return { paneId: "w1:p3" };
    }),
    startAgent: mock(async (_options: AgentStartOptions) => {
      calls.push("start");
    }),
    rename: mock(async (_options: RenameOptions) => {
      calls.push("rename");
    }),
  };
  return { panes, calls };
}

test("creates the tab before starting the agent and applying its display name", async () => {
  const { panes, calls } = createFakePanes();
  const result = await createPane(panes, "w1", { name: "実装", agent: "pi" });

  expect(result).toEqual({ ok: true, paneId: "w1:p3" });
  expect(calls).toEqual(["createTab", "start", "rename"]);
  expect(panes.createTab).toHaveBeenCalledWith({ workspaceId: "w1" });
  expect(panes.startAgent).toHaveBeenCalledWith({
    paneId: "w1:p3",
    kind: "pi",
    name: "hwc-w1-p3",
  });
  expect(panes.rename).toHaveBeenCalledWith({ paneId: "w1:p3", label: "実装" });
});

test("an unnamed shell needs only the tab creation request", async () => {
  const { panes, calls } = createFakePanes();
  const result = await createPane(panes, "w1", { name: null, agent: null });

  expect(result).toEqual({ ok: true, paneId: "w1:p3" });
  expect(calls).toEqual(["createTab"]);
  expect(panes.directory).not.toHaveBeenCalled();
});

test.each(["pi", "claude", "codex"] as const)(
  "%s with no model override starts with its own CLI default",
  async (agent) => {
    const { panes } = createFakePanes();
    const models = {
      list: mock(async () => []),
      efforts: mock(async () => []),
      startArgs: mock(async () => []),
    };
    expect(await createPane(panes, "w1:p1", { name: null, agent, model: null }, models)).toEqual({
      ok: true,
      paneId: "w1:p3",
    });
    expect(panes.startAgent).toHaveBeenCalledWith({
      paneId: "w1:p3",
      kind: agent,
      name: "hwc-w1-p3",
      ...(agent === "codex" ? { args: CODEX_BASE_ARGS } : {}),
    });
    expect(panes.directory).not.toHaveBeenCalled();
    expect(models.list).not.toHaveBeenCalled();
    expect(models.efforts).not.toHaveBeenCalled();
    expect(models.startArgs).not.toHaveBeenCalled();
  },
);

test("a Codex launch carries the Herdr note as one JSON string that Codex reads as TOML within the argument line", async () => {
  const { panes } = createFakePanes();
  await createPane(panes, "w1:p1", { name: null, agent: "codex", model: null });
  const args = panes.startAgent.mock.calls[0]?.[0].args ?? [];
  const entry = args.find((arg) => arg.startsWith("developer_instructions=")) ?? "";
  const note = herdrNoteText(null, false);

  expect(JSON.parse(entry.slice("developer_instructions=".length))).toBe(note);
  // 引数は Herdr がシェルへ打つ 1 行。制御文字は断られ、約 4 KB を超えると黙って切れる。
  expect(args.join(" ")).not.toMatch(/\p{Cc}/u);
  expect(args.join(" ").length).toBeLessThan(4_000);
  expect(note).not.toContain("`list_roles`");
});

test("a Codex launch line with the return MCP and a model still fits the argument line", async () => {
  const { panes } = createFakePanes();
  const { launch } = createFakeReplyLaunch(codexReplyArgs({ url: "http://[::1]:65535/mcp" }));
  const models = {
    list: mock(async () => []),
    efforts: mock(async () => []),
    startArgs: mock(async () => [
      "--model",
      "gpt-6.2-astra",
      "--config",
      'model_reasoning_effort="xhigh"',
    ]),
  };

  await createPane(
    panes,
    "w1:p1",
    {
      name: null,
      agent: "codex",
      model: { provider: "openai", id: "gpt-6.2-astra" },
      effort: "xhigh",
      autoReview: true,
    },
    models,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    launch,
  );
  const args = panes.startAgent.mock.calls[0]?.[0].args ?? [];

  expect(args.join(" ")).not.toMatch(/\p{Cc}/u);
  expect(args.join(" ").length).toBeLessThan(3_000);
});

// 預かりは、返却ツールだけの hwc の MCP を足した Codex のペインだけ（docs/adr/mcp-server.md）。
function createFakeReplyLaunch(args: string[]) {
  const deposits = new Map<string, string>();
  return {
    deposits,
    launch: {
      args: () => args,
      routes: {
        remember: (paneId: string, agent: string) => void deposits.set(paneId, agent),
        forget: (paneId: string) => void deposits.delete(paneId),
      },
    },
  };
}

// models・piDefaults・claudeSettings・piMcp・systemPrompt・agyMcp を渡さない。
const NO_PROVIDERS = [undefined, undefined, undefined, undefined, undefined, undefined] as const;

const REPLY_ARGS = ["--config", 'mcp_servers.hwc.url="http://127.0.0.1:1/mcp"'];

test("a Codex launch with the switch on adds the return-only MCP and deposits the pane", async () => {
  const { panes } = createFakePanes();
  const { launch, deposits } = createFakeReplyLaunch(REPLY_ARGS);

  await createPane(
    panes,
    "w1",
    { name: null, agent: "codex", model: null },
    ...NO_PROVIDERS,
    launch,
  );

  const args = panes.startAgent.mock.calls[0]?.[0].args ?? [];
  expect(args).toEqual([...CODEX_BASE_ARGS, ...REPLY_ARGS]);
  expect(deposits).toEqual(new Map([["w1:p3", "codex"]]));
});

test("a Codex launch with the switch off adds no MCP and clears the pane's earlier deposit", async () => {
  const { panes } = createFakePanes();
  const { launch, deposits } = createFakeReplyLaunch([]);
  deposits.set("w1:p3", "codex");

  await createPane(
    panes,
    "w1",
    { name: null, agent: "codex", model: null },
    ...NO_PROVIDERS,
    launch,
  );

  expect(panes.startAgent.mock.calls[0]?.[0].args).toEqual(CODEX_BASE_ARGS);
  expect(deposits.size).toBe(0);
});

test("a Codex launch that fails to start leaves no deposit", async () => {
  const { panes } = createFakePanes();
  panes.startAgent.mockImplementation(async () => {
    throw new HerdrError("agent_start_failed", "boom");
  });
  const { launch, deposits } = createFakeReplyLaunch(REPLY_ARGS);

  const result = await createPane(
    panes,
    "w1",
    { name: null, agent: "codex", model: null },
    ...NO_PROVIDERS,
    launch,
  );

  expect(result).toMatchObject({ ok: false, error: "agent_start_failed" });
  expect(deposits.size).toBe(0);
});

test("a Codex launch that stops at its first screen still keeps its deposit, since the arguments are in effect", async () => {
  const { panes } = createFakePanes();
  panes.startAgent.mockImplementation(async () => {
    throw new HerdrError("agent_not_ready", "trust prompt");
  });
  const { launch, deposits } = createFakeReplyLaunch(REPLY_ARGS);

  const result = await createPane(
    panes,
    "w1",
    { name: null, agent: "codex", model: null },
    ...NO_PROVIDERS,
    launch,
  );

  expect(result).toEqual({ ok: true, paneId: "w1:p3" });
  expect(deposits).toEqual(new Map([["w1:p3", "codex"]]));
});

test("relaunching a pane as another agent drops the Codex deposit it had", async () => {
  const { panes } = createFakePanes();
  const { launch, deposits } = createFakeReplyLaunch(REPLY_ARGS);
  deposits.set("w1:p3", "codex");

  await startAgentInPane(
    panes,
    "w1:p3",
    { agent: "claude", model: null, effort: null, waitForShell: false },
    ...NO_PROVIDERS,
    launch,
  );

  expect(deposits.size).toBe(0);
});

test.each(["claude", "pi", "opencode"] as const)(
  "a %s launch is neither given the Codex MCP nor deposited",
  async (agent) => {
    const { panes } = createFakePanes();
    const { launch, deposits } = createFakeReplyLaunch(REPLY_ARGS);

    await createPane(panes, "w1", { name: null, agent, model: null }, ...NO_PROVIDERS, launch);

    expect(JSON.stringify(panes.startAgent.mock.calls[0]?.[0].args ?? [])).not.toContain(
      "mcp_servers",
    );
    expect(deposits.size).toBe(0);
  },
);

test("a Codex launch with a role puts the role before the note, as the one string Codex reads", async () => {
  const { panes } = createFakePanes();
  await createPane(panes, "w1", {
    name: null,
    agent: "codex",
    model: null,
    rolePrompt: 'コードは変えない。"quoted" と \\ と \u007f',
  });
  const args = panes.startAgent.mock.calls[0]?.[0].args ?? [];
  const entry = args.find((arg) => arg.startsWith("developer_instructions=")) ?? "";

  expect(Bun.TOML.parse(entry)).toEqual({
    developer_instructions: herdrNoteText('コードは変えない。"quoted" と \\ と \u007f', false),
  });
  expect(args.join(" ")).not.toMatch(/\p{Cc}/u);
});

test("a Codex launch whose arguments do not fit one line fails instead of starting with a cut role", async () => {
  const { panes } = createFakePanes();

  const result = await createPane(panes, "w1", {
    name: null,
    agent: "codex",
    model: null,
    rolePrompt: "あ".repeat(4_000),
  });

  expect(result).toEqual({ ok: false, error: "agent_start_failed", paneId: "w1:p3" });
  expect(panes.startAgent).not.toHaveBeenCalled();
});

const OPENCODE_MODEL = { provider: "opencode", id: "deepseek-v4.1-flash" };

function openCodeModels(overrides: Record<string, unknown> = {}) {
  return {
    list: mock(async () => []),
    efforts: mock(async () => []),
    startArgs: mock(
      async (_a: string, _m: unknown, _d: string, _e?: string | null, _i?: string) => [
        "--session",
        "ses_model",
      ],
    ),
    openCodeSession: mock(async (_directory: string, _instructions?: string) => [
      "--session",
      "ses_role",
    ]),
    ...overrides,
  };
}

test("an OpenCode launch with a role hands the role and the note to the session, with or without a model", async () => {
  const instructions = herdrNoteText("根拠を返す。", false);
  const withModel = createFakePanes();
  const models = openCodeModels();
  await createPane(
    withModel.panes,
    "w1",
    { name: null, agent: "opencode", model: OPENCODE_MODEL, rolePrompt: "根拠を返す。" },
    models,
  );
  const without = createFakePanes();
  await createPane(
    without.panes,
    "w1",
    { name: null, agent: "opencode", model: null, rolePrompt: "根拠を返す。" },
    models,
  );

  expect(models.startArgs).toHaveBeenCalledWith(
    "opencode",
    OPENCODE_MODEL,
    "/project",
    null,
    instructions,
  );
  expect(models.openCodeSession).toHaveBeenCalledWith("/project", instructions);
  expect(withModel.panes.startAgent.mock.calls[0]?.[0].args).toEqual(["--session", "ses_model"]);
  expect(without.panes.startAgent.mock.calls[0]?.[0].args).toEqual(["--session", "ses_role"]);
});

test.each([
  [
    "the session cannot be created",
    openCodeModels({
      openCodeSession: async () => {
        throw new Error("down");
      },
    }),
  ],
  ["the client cannot open a session", openCodeModels({ openCodeSession: undefined })],
])("an OpenCode launch with a role does not start the agent when %s", async (_why, models) => {
  const { panes } = createFakePanes();

  const result = await createPane(
    panes,
    "w1",
    { name: null, agent: "opencode", model: null, rolePrompt: "根拠を返す。" },
    models,
  );

  expect(result).toEqual({ ok: false, error: "agent_start_failed", paneId: "w1:p3" });
  expect(panes.startAgent).not.toHaveBeenCalled();
});

test("an OpenCode launch with a role and no model client does not start the agent", async () => {
  const { panes } = createFakePanes();

  const result = await createPane(panes, "w1", {
    name: null,
    agent: "opencode",
    model: null,
    rolePrompt: "根拠を返す。",
  });

  expect(result).toMatchObject({ ok: false, error: "agent_start_failed" });
  expect(panes.startAgent).not.toHaveBeenCalled();
});

test("an OpenCode launch without a model asks the model client to open a session", async () => {
  const { panes } = createFakePanes();
  const models = {
    list: mock(async () => []),
    efforts: mock(async () => []),
    startArgs: mock(async () => []),
    openCodeSession: mock(async (_directory: string) => ["--session", "ses_fixture"]),
  };
  expect(
    await createPane(panes, "w1:p1", { name: null, agent: "opencode", model: null }, models),
  ).toEqual({ ok: true, paneId: "w1:p3" });
  expect(models.openCodeSession).toHaveBeenCalledWith("/project");
  expect(models.startArgs).not.toHaveBeenCalled();
  expect(panes.startAgent).toHaveBeenCalledWith({
    paneId: "w1:p3",
    kind: "opencode",
    name: "hwc-w1-p3",
    args: ["--session", "ses_fixture"],
  });
});

test.each([
  ["the session cannot be created", async () => [] as string[], async () => "/project"],
  [
    "the directory cannot be read",
    async () => ["--session", "unused"],
    async () => {
      throw new Error("unavailable");
    },
  ],
])("an OpenCode launch without a model still starts when %s", async (_why, session, directory) => {
  const { panes } = createFakePanes();
  panes.directory.mockImplementation(directory);
  const models = {
    list: mock(async () => []),
    efforts: mock(async () => []),
    startArgs: mock(async () => []),
    openCodeSession: mock(session),
  };
  expect(
    await createPane(panes, "w1:p1", { name: null, agent: "opencode", model: null }, models),
  ).toEqual({ ok: true, paneId: "w1:p3" });
  const started = panes.startAgent.mock.calls[0]?.[0];
  expect(started).toMatchObject({ paneId: "w1:p3", kind: "opencode", name: "hwc-w1-p3" });
  expect(started?.args ?? []).toEqual([]);
});

test.each(["pi", "claude", "codex", "opencode"] as const)(
  "a new %s pane starts with model-specific arguments",
  async (agent) => {
    const { panes } = createFakePanes();
    const model = { provider: "example", id: "beam" };
    const models = {
      list: mock(async () => [model]),
      efforts: mock(async () => []),
      startArgs: mock(async () => ["--model", agent === "codex" ? "beam" : "example/beam"]),
    };
    const result = await createPane(panes, "w1:p1", { name: "実装", agent, model }, models);
    expect(result).toEqual({ ok: true, paneId: "w1:p3" });
    expect(panes.directory).toHaveBeenCalledWith({ paneId: "w1:p3" });
    expect(models.startArgs).toHaveBeenCalledWith(agent, model, "/project", null);
    expect(panes.startAgent).toHaveBeenCalledWith({
      paneId: "w1:p3",
      kind: agent,
      name: "hwc-w1-p3",
      args: [
        ...(agent === "codex" ? CODEX_BASE_ARGS : []),
        "--model",
        agent === "codex" ? "beam" : "example/beam",
      ],
    });
  },
);

test.each(["pi", "claude", "codex", "opencode"] as const)(
  "a %s model or effort preparation failure keeps the named shell without falling back",
  async (agent) => {
    const { panes } = createFakePanes();
    const models = {
      list: async () => [],
      efforts: async () => [],
      startArgs: async () => {
        throw new Error("unavailable");
      },
    };
    expect(
      await createPane(
        panes,
        "w1:p1",
        {
          name: "実装",
          agent,
          model: { provider: "example", id: "beam" },
          effort: "high",
        },
        models,
      ),
    ).toEqual({ ok: false, error: "agent_start_failed", paneId: "w1:p3" });
    expect(panes.startAgent).not.toHaveBeenCalled();
    expect(panes.rename).toHaveBeenCalledWith({ paneId: "w1:p3", label: "実装" });
  },
);

test("a named shell is renamed without starting an agent", async () => {
  const { panes, calls } = createFakePanes();
  const result = await createPane(panes, "w1", { name: "ログ", agent: null });

  expect(result).toEqual({ ok: true, paneId: "w1:p3" });
  expect(calls).toEqual(["createTab", "rename"]);
  expect(panes.rename).toHaveBeenCalledWith({ paneId: "w1:p3", label: "ログ" });
});

test("a createTab failure is propagated before starting or renaming anything", async () => {
  const { panes } = createFakePanes();
  const failure = new HerdrError("workspace_not_found", "workspace is gone");
  panes.createTab.mockRejectedValue(failure);

  await expect(createPane(panes, "w1", { name: "実装", agent: "pi" })).rejects.toBe(failure);
  expect(panes.startAgent).not.toHaveBeenCalled();
  expect(panes.rename).not.toHaveBeenCalled();
});

test("an agent waiting at its startup prompt is still a successful creation", async () => {
  const { panes } = createFakePanes();
  panes.startAgent.mockRejectedValue(new HerdrError("agent_not_ready", "waiting for trust"));

  expect(await createPane(panes, "w1:p1", { name: "実装", agent: "claude" })).toEqual({
    ok: true,
    paneId: "w1:p3",
  });
  expect(panes.rename).toHaveBeenCalledTimes(1);
});

test.each([null, "実装"])(
  "a failed agent keeps the new pane and its requested name %s",
  async (name) => {
    const { panes } = createFakePanes();
    panes.startAgent.mockRejectedValue(new HerdrError("agent_spawn_failed", "cannot start"));

    expect(await createPane(panes, "w1:p1", { name, agent: "codex" })).toEqual({
      ok: false,
      error: "agent_start_failed",
      paneId: "w1:p3",
    });
    expect(panes.createTab).toHaveBeenCalledTimes(1);
    expect(panes.startAgent).toHaveBeenCalledTimes(1);
    if (name === null) expect(panes.rename).not.toHaveBeenCalled();
    else expect(panes.rename).toHaveBeenCalledWith({ paneId: "w1:p3", label: name });
  },
);

test("a rename failure reports the new pane without retrying the creation", async () => {
  const { panes } = createFakePanes();
  panes.rename.mockRejectedValue(new Error("socket closed"));

  expect(await createPane(panes, "w1:p1", { name: "実装", agent: "pi" })).toEqual({
    ok: false,
    error: "pane_rename_failed",
    paneId: "w1:p3",
  });
  expect(panes.createTab).toHaveBeenCalledTimes(1);
  expect(panes.startAgent).toHaveBeenCalledTimes(1);
  expect(panes.rename).toHaveBeenCalledTimes(1);
});

test("a failed rename does not hide the agent startup failure", async () => {
  const { panes } = createFakePanes();
  panes.startAgent.mockRejectedValue(new HerdrError("agent_spawn_failed", "cannot start"));
  panes.rename.mockRejectedValue(new Error("socket closed"));

  expect(await createPane(panes, "w1:p1", { name: "実装", agent: "codex" })).toEqual({
    ok: false,
    error: "agent_start_failed",
    paneId: "w1:p3",
  });
  expect(panes.rename).toHaveBeenCalledTimes(1);
});

test("starts an agent in an existing shell pane without splitting or renaming", async () => {
  const { panes, calls } = createFakePanes();

  expect(
    await startAgentInPane(panes, "w1:p1", {
      agent: "pi",
      model: null,
      effort: null,
      waitForShell: false,
    }),
  ).toEqual({ failure: null, agentName: expect.stringMatching(/^hwc-w1-p[12]-[0-9a-z]{4}$/) });
  expect(calls).toEqual(["start"]);
  // 名前は同じペインで起動し直しても重ならないよう、起動のたびに接尾辞が変わる。
  expect(panes.startAgent).toHaveBeenCalledWith({
    paneId: "w1:p1",
    kind: "pi",
    name: expect.stringMatching(/^hwc-w1-p1-[0-9a-z]{4}$/),
    waitForShell: false,
  });
  expect(panes.rename).not.toHaveBeenCalled();
});

test("a fresh split waits for the shell before starting the agent", async () => {
  const { panes } = createFakePanes();

  expect(
    await startAgentInPane(panes, "w1:p2", {
      agent: "pi",
      model: null,
      effort: null,
      waitForShell: true,
    }),
  ).toEqual({ failure: null, agentName: expect.stringMatching(/^hwc-w1-p[12]-[0-9a-z]{4}$/) });
  // 待つのは Herdr 側の既定。明示の false を渡さない。
  expect(panes.startAgent).toHaveBeenCalledWith({
    paneId: "w1:p2",
    kind: "pi",
    name: expect.stringMatching(/^hwc-w1-p2-[0-9a-z]{4}$/),
  });
});

test("a fresh split reports a shell that never became ready as a failed start", async () => {
  const { panes } = createFakePanes();
  panes.startAgent.mockRejectedValue(new HerdrError("agent_pane_busy", "shell is not ready"));

  expect(
    await startAgentInPane(panes, "w1:p2", {
      agent: "pi",
      model: null,
      effort: null,
      waitForShell: true,
    }),
  ).toEqual({
    failure: "agent_start_failed",
    agentName: expect.stringMatching(/^hwc-w1-p2-[0-9a-z]{4}$/),
  });
  expect(panes.startAgent).toHaveBeenCalledTimes(1);
});

test("an existing shell takes the selected model arguments for the pane's directory", async () => {
  const { panes } = createFakePanes();
  const model = { provider: "example", id: "beam" };
  const models = {
    list: mock(async () => [model]),
    efforts: mock(async () => []),
    startArgs: mock(async () => ["--model", "beam"]),
  };

  expect(
    await startAgentInPane(
      panes,
      "w1:p1",
      { agent: "codex", model, effort: "low", waitForShell: false },
      models,
    ),
  ).toEqual({ failure: null, agentName: expect.stringMatching(/^hwc-w1-p1-[0-9a-z]{4}$/) });
  expect(panes.directory).toHaveBeenCalledWith({ paneId: "w1:p1" });
  expect(models.startArgs).toHaveBeenCalledWith("codex", model, "/project", "low");
  expect(panes.startAgent).toHaveBeenCalledWith({
    paneId: "w1:p1",
    kind: "codex",
    name: expect.stringMatching(/^hwc-w1-p1-[0-9a-z]{4}$/),
    waitForShell: false,
    args: [...CODEX_BASE_ARGS, "--model", "beam"],
  });
});

test("an existing shell keeps the pane when the agent waits at its startup prompt", async () => {
  const { panes } = createFakePanes();
  panes.startAgent.mockRejectedValue(new HerdrError("agent_not_ready", "waiting for trust"));

  expect(
    await startAgentInPane(panes, "w1:p1", {
      agent: "claude",
      model: null,
      effort: null,
      waitForShell: false,
    }),
  ).toEqual({ failure: null, agentName: expect.stringMatching(/^hwc-w1-p[12]-[0-9a-z]{4}$/) });
});

test("a failed start on an existing shell reports the failure without retrying", async () => {
  const { panes } = createFakePanes();
  panes.startAgent.mockRejectedValue(new HerdrError("agent_spawn_failed", "cannot start"));

  expect(
    await startAgentInPane(panes, "w1:p1", {
      agent: "pi",
      model: null,
      effort: null,
      waitForShell: false,
    }),
  ).toEqual({
    failure: "agent_start_failed",
    agentName: expect.stringMatching(/^hwc-w1-p1-[0-9a-z]{4}$/),
  });
  expect(panes.startAgent).toHaveBeenCalledTimes(1);
});

function createFakeDefaults() {
  const calls: string[] = [];
  return {
    calls,
    defaults: {
      remember: (paneId: string) => calls.push(`remember ${paneId}`),
      forget: (paneId: string) => calls.push(`forget ${paneId}`),
    },
  };
}

test("a pi launch with no model is remembered before the agent can appear", async () => {
  const { panes, calls } = createFakePanes();
  const defaults = createFakeDefaults();

  await createPane(panes, "w1:p1", { name: "実装", agent: "pi" }, undefined, defaults.defaults);

  // 起動後に置くと、名前の付け直しを待つ間の最初の会話取得が預かりより先に届く。
  expect(defaults.calls).toEqual(["remember w1:p3"]);
  expect(calls).toEqual(["createTab", "start", "rename"]);
});

test("only pi launches without a model are remembered", async () => {
  const { panes } = createFakePanes();
  const explicit = createFakeDefaults();
  const models = {
    list: async () => [],
    efforts: async () => [],
    startArgs: async () => ["--model", "example/beam"],
  };

  await createPane(
    panes,
    "w1:p1",
    { name: null, agent: "pi", model: { provider: "example", id: "beam" }, effort: null },
    models,
    explicit.defaults,
  );
  const codex = createFakeDefaults();
  await createPane(
    panes,
    "w1:p1",
    { name: null, agent: "codex", model: null },
    undefined,
    codex.defaults,
  );

  expect(explicit.calls).toEqual([]);
  expect(codex.calls).toEqual([]);
});

test("a failed start drops the remembered default before the shell remains", async () => {
  const { panes } = createFakePanes();
  panes.startAgent.mockRejectedValue(new HerdrError("agent_spawn_failed", "cannot start"));
  const defaults = createFakeDefaults();

  expect(
    await createPane(panes, "w1:p1", { name: null, agent: "pi" }, undefined, defaults.defaults),
  ).toEqual({ ok: false, error: "agent_start_failed", paneId: "w1:p3" });
  expect(defaults.calls).toEqual(["remember w1:p3", "forget w1:p3"]);
});

test("an agent waiting at its startup prompt keeps the remembered default", async () => {
  const { panes } = createFakePanes();
  panes.startAgent.mockRejectedValue(new HerdrError("agent_not_ready", "waiting for trust"));
  const defaults = createFakeDefaults();

  expect(
    await createPane(panes, "w1:p1", { name: null, agent: "pi" }, undefined, defaults.defaults),
  ).toEqual({ ok: true, paneId: "w1:p3" });
  expect(defaults.calls).toEqual(["remember w1:p3"]);
});

test("a Claude launch passes the hwc-owned settings next to the selected model", async () => {
  const { panes } = createFakePanes();
  const models = {
    list: mock(async () => []),
    efforts: mock(async () => []),
    startArgs: mock(async () => ["--model", "opus"]),
  };
  const claudeSettings = mock(async () => ({
    settings: "/state/claude/settings.json",
    pluginDir: "/state/hwc/claude-mod",
    mcpConfig: null,
  }));
  const systemPrompt = mock(async () => null);

  await createPane(
    panes,
    "w1:p1",
    { name: null, agent: "claude", model: { provider: "anthropic", id: "opus" } },
    models,
    undefined,
    claudeSettings,
    undefined,
    systemPrompt,
  );

  expect(systemPrompt).toHaveBeenCalledWith(null, false);
  expect(panes.startAgent).toHaveBeenCalledWith({
    paneId: "w1:p3",
    kind: "claude",
    name: "hwc-w1-p3",
    args: [
      "--settings",
      "/state/claude/settings.json",
      "--plugin-dir",
      "/state/hwc/claude-mod",
      "--model",
      "opus",
    ],
  });
});

test("a Claude launch in an existing shell passes the settings too", async () => {
  const { panes } = createFakePanes();

  await startAgentInPane(
    panes,
    "w1:p2",
    { agent: "claude", model: null, effort: null, waitForShell: false },
    undefined,
    undefined,
    async () => ({ settings: "/state/claude/settings.json", pluginDir: null, mcpConfig: null }),
  );

  expect(panes.startAgent).toHaveBeenCalledWith({
    paneId: "w1:p2",
    kind: "claude",
    name: expect.any(String),
    waitForShell: false,
    args: ["--settings", "/state/claude/settings.json"],
  });
});

test("a Claude launch carries the MCP config before the settings flag, so the variadic value ends there", async () => {
  const { panes } = createFakePanes();
  const mcpConfig = '{"mcpServers":{"hwc":{"type":"http","url":"http://127.0.0.1:30000/mcp"}}}';
  const systemPrompt = mock(async () => null);

  await startAgentInPane(
    panes,
    "w1:p2",
    { agent: "claude", model: null, effort: null, waitForShell: false },
    undefined,
    undefined,
    async () => ({ settings: "/state/claude/settings.json", pluginDir: null, mcpConfig }),
    undefined,
    systemPrompt,
  );

  expect(systemPrompt).toHaveBeenCalledWith(null, true);
  expect(panes.startAgent).toHaveBeenCalledWith({
    paneId: "w1:p2",
    kind: "claude",
    name: expect.any(String),
    waitForShell: false,
    args: ["--mcp-config", mcpConfig, "--settings", "/state/claude/settings.json"],
  });
});

test.each(["pi", "codex", "opencode"] as const)(
  "%s never takes Claude's settings",
  async (agent) => {
    const { panes } = createFakePanes();
    const claudeSettings = mock(async () => ({
      settings: "/state/claude/settings.json",
      pluginDir: null,
      mcpConfig: null,
    }));

    await createPane(panes, "w1:p1", { name: null, agent }, undefined, undefined, claudeSettings);

    expect(claudeSettings).not.toHaveBeenCalled();
  },
);

test("a Pi launch passes the MCP extension before model args when enabled", async () => {
  const { panes } = createFakePanes();
  const models = {
    list: mock(async () => []),
    efforts: mock(async () => []),
    startArgs: mock(async () => ["--model", "example/beam", "--thinking", "high"]),
  };
  const piMcp = mock(async () => "/state/pi/mcp-extension.ts");
  const systemPrompt = mock(async () => null);

  await createPane(
    panes,
    "w1:p1",
    { name: null, agent: "pi", model: { provider: "example", id: "beam" }, effort: "high" },
    models,
    undefined,
    undefined,
    piMcp,
    systemPrompt,
  );

  expect(systemPrompt).toHaveBeenCalledWith(null, true);
  expect(panes.startAgent).toHaveBeenCalledWith({
    paneId: "w1:p3",
    kind: "pi",
    name: "hwc-w1-p3",
    args: ["-e", "/state/pi/mcp-extension.ts", "--model", "example/beam", "--thinking", "high"],
  });
});

test("a Pi launch in an existing shell passes the MCP extension and omits it when disabled", async () => {
  const enabled = createFakePanes();
  await startAgentInPane(
    enabled.panes,
    "w1:p2",
    { agent: "pi", model: null, effort: null, waitForShell: false },
    undefined,
    undefined,
    undefined,
    async () => "/state/pi/mcp-extension.ts",
  );
  expect(enabled.panes.startAgent).toHaveBeenCalledWith({
    paneId: "w1:p2",
    kind: "pi",
    name: expect.any(String),
    waitForShell: false,
    args: ["-e", "/state/pi/mcp-extension.ts"],
  });

  const disabled = createFakePanes();
  const systemPrompt = mock(async () => null);
  await startAgentInPane(
    disabled.panes,
    "w1:p2",
    { agent: "pi", model: null, effort: null, waitForShell: false },
    undefined,
    undefined,
    undefined,
    async () => null,
    systemPrompt,
  );
  expect(systemPrompt).toHaveBeenCalledWith(null, false);
  expect(disabled.panes.startAgent).toHaveBeenCalledWith({
    paneId: "w1:p2",
    kind: "pi",
    name: expect.any(String),
    waitForShell: false,
  });
});

test.each([
  ["claude", "--append-system-prompt-file"],
  ["pi", "--append-system-prompt"],
] as const)(
  "%s starts with waiting guidance but no delegation guidance when MCP preparation fails",
  async (agent, flag) => {
    const { panes } = createFakePanes();
    const root = mkdtempSync(join(tmpdir(), "hwc-launch-"));
    try {
      writeFileSync(join(root, agent), "not a directory");
      const mcp = { url: "http://example.com/mcp" };

      const result = await createPane(
        panes,
        "w1:p1",
        { name: null, agent },
        undefined,
        undefined,
        () => ensureClaudeSettings(root, mcp),
        () => ensurePiMcpExtension(root, mcp),
        (role, mcpInjected) => ensureSystemPromptFile(root, role, mcpInjected),
      );

      expect(result).toEqual({ ok: true, paneId: "w1:p3" });
      const args = panes.startAgent.mock.calls[0]?.[0].args ?? [];
      expect(args).toEqual([flag, expect.any(String)]);
      const note = readFileSync(args[1], "utf8");
      expect(note).toContain("Omit `--wait` from `herdr agent prompt`");
      expect(note).not.toContain("`list_roles`");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  },
);

test.each(["claude", "codex", "opencode"] as const)(
  "%s never takes Pi's MCP extension",
  async (agent) => {
    const { panes } = createFakePanes();
    const piMcp = mock(async () => "/state/pi/mcp-extension.ts");

    await createPane(panes, "w1:p1", { name: null, agent }, undefined, undefined, undefined, piMcp);

    expect(piMcp).not.toHaveBeenCalled();
  },
);

test("a Codex launch with auto review asks the CLI to route approvals to the reviewer", async () => {
  const { panes } = createFakePanes();
  const model = { provider: "example", id: "beam" };
  const models = {
    list: mock(async () => [model]),
    efforts: mock(async () => []),
    startArgs: mock(async () => ["--model", "beam"]),
  };
  await createPane(panes, "w1:p1", { name: null, agent: "codex", model, autoReview: true }, models);
  // サンドボックスは外さない。承認の要求だけをレビュアーへ回す。
  expect(panes.startAgent).toHaveBeenCalledWith({
    paneId: "w1:p3",
    kind: "codex",
    name: "hwc-w1-p3",
    args: [...CODEX_BASE_ARGS, "--approve-for-me", "--model", "beam"],
  });
});

test("auto review is not added to other agents", async () => {
  const { panes } = createFakePanes();
  await startAgentInPane(panes, "w1:p2", {
    agent: "pi",
    model: null,
    effort: null,
    autoReview: true,
    waitForShell: false,
  });
  expect(panes.startAgent).toHaveBeenCalledWith({
    paneId: "w1:p2",
    kind: "pi",
    name: expect.any(String),
    waitForShell: false,
  });
});

test("passes the prepared system prompt file to Claude and Pi", async () => {
  for (const [agent, flag] of [
    ["claude", "--append-system-prompt-file"],
    ["pi", "--append-system-prompt"],
  ] as const) {
    const { panes } = createFakePanes();
    const provider = mock(async (_role: string | null) => "/state/system-prompts/abc.md");

    await createPane(
      panes,
      "w1",
      { name: null, agent },
      undefined,
      undefined,
      undefined,
      undefined,
      provider,
    );

    expect(provider).toHaveBeenCalledWith(null, false);
    expect(panes.startAgent).toHaveBeenCalledWith({
      paneId: "w1:p3",
      kind: agent,
      name: expect.any(String),
      args: [flag, "/state/system-prompts/abc.md"],
    });
  }
});

test("hands the role prompt file to the provider and keeps it when preparation fails", async () => {
  const dir = mkdtempSync(join(tmpdir(), "hwc-create-pane-"));
  const roleFile = join(dir, "review.md");
  writeFileSync(roleFile, "指摘だけを返す");
  try {
    const { panes } = createFakePanes();
    const provider = mock(async (_role: string | null) => {
      throw new Error("unavailable");
    });

    await createPane(
      panes,
      "w1",
      { name: null, agent: "claude", systemPromptFile: roleFile },
      undefined,
      undefined,
      undefined,
      undefined,
      provider,
    );

    expect(provider).toHaveBeenCalledWith(roleFile, false);
    expect(panes.startAgent).toHaveBeenCalledWith({
      paneId: "w1:p3",
      kind: "claude",
      name: expect.any(String),
      args: ["--append-system-prompt-file", roleFile],
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// ノートだけが書けない場合は退避するが、役割の本文まで読めないなら、指示の無いまま起動しない。
test.each(["claude", "pi"] as const)(
  "does not start %s when preparation fails and the role prompt file is gone too",
  async (agent) => {
    const { panes } = createFakePanes();
    const provider = mock(async (_role: string | null) => {
      throw new Error("unavailable");
    });

    const result = await createPane(
      panes,
      "w1",
      { name: null, agent, systemPromptFile: "/state/role-prompts/gone.md" },
      undefined,
      undefined,
      undefined,
      undefined,
      provider,
    );

    expect(result).toMatchObject({ ok: false, error: "agent_start_failed" });
    expect(panes.startAgent).not.toHaveBeenCalled();
  },
);

test("passes the prepared system prompt to Antigravity through its plugin provider", async () => {
  const { panes } = createFakePanes();
  const systemPrompt = mock(async (_role: string | null) => "/state/system-prompts/abc.md");
  const agyMcp = mock(async () => [
    "--add-dir",
    "/state/agy-plugins/abc",
    "--settings",
    '{"permissions":{"allow":["mcp(hwc_hwc/*)"]}}',
  ]);

  const result = await createPane(
    panes,
    "w1",
    { name: null, agent: "agy", systemPromptFile: "/state/role-prompts/review.md" },
    undefined,
    undefined,
    undefined,
    undefined,
    systemPrompt,
    agyMcp,
  );

  expect(result).toEqual({ ok: true, paneId: "w1:p3" });
  expect(agyMcp).toHaveBeenCalledWith("/state/role-prompts/review.md", systemPrompt, null);
  expect(panes.startAgent).toHaveBeenCalledWith({
    paneId: "w1:p3",
    kind: "agy",
    name: expect.any(String),
    args: [
      "--add-dir",
      "/state/agy-plugins/abc",
      "--settings",
      '{"permissions":{"allow":["mcp(hwc_hwc/*)"]}}',
    ],
  });
});

test("trusts the pane's folder for Antigravity only inside the checkout the launch names", async () => {
  const root = mkdtempSync(join(tmpdir(), "hwc-create-pane-trust-"));
  const checkout = join(root, "checkout");
  const outside = join(root, "outside");
  mkdirSync(checkout);
  mkdirSync(outside);
  const folders: (string | null)[] = [];
  const agyMcp = mock(
    async (_role: string | null, _systemPrompt: unknown, folder?: string | null) => {
      folders.push(folder ?? null);
      return ["--add-dir", "/state/agy-plugins/abc"];
    },
  );
  const { panes } = createFakePanes();
  panes.directory.mockImplementation(async () => checkout);

  try {
    await createPane(
      panes,
      "w1",
      { name: null, agent: "agy", trustedCheckout: checkout },
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      agyMcp,
    );
    // チェックアウトの外へ cd したペインでは、従来どおり信頼確認の画面に任せる。
    await createPane(
      panes,
      "w1",
      { name: null, agent: "agy", trustedCheckout: outside },
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      agyMcp,
    );
    // 信頼するチェックアウトを指定しない起動も、従来どおり確認の画面に任せる。
    await createPane(
      panes,
      "w1",
      { name: null, agent: "agy" },
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      agyMcp,
    );

    expect(folders).toEqual([checkout, null, null]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("keeps Antigravity untrusted when the pane's folder cannot be read", async () => {
  const folders: (string | null)[] = [];
  const agyMcp = mock(
    async (_role: string | null, _systemPrompt: unknown, folder?: string | null) => {
      folders.push(folder ?? null);
      return ["--add-dir", "/state/agy-plugins/abc"];
    },
  );
  const { panes } = createFakePanes();
  panes.directory.mockImplementation(async () => {
    throw new Error("pane is gone");
  });

  const result = await createPane(
    panes,
    "w1",
    { name: null, agent: "agy", trustedCheckout: "/project" },
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    agyMcp,
  );

  expect(result).toEqual({ ok: true, paneId: "w1:p3" });
  expect(folders).toEqual([null]);
});

test("fails the Antigravity launch instead of dropping a role prompt when the plugin cannot be prepared", async () => {
  const { panes } = createFakePanes();
  const agyMcp = mock(async () => {
    throw new Error("disk full");
  });

  const result = await createPane(
    panes,
    "w1",
    { name: null, agent: "agy", systemPromptFile: "/state/role-prompts/review.md" },
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    agyMcp,
  );

  expect(result).toEqual({ ok: false, error: "agent_start_failed", paneId: "w1:p3" });
  expect(panes.startAgent).not.toHaveBeenCalled();
});

test("does not pass a system prompt to agents that cannot take one", async () => {
  const { panes } = createFakePanes();
  const provider = mock(async (_role: string | null) => "/state/system-prompts/abc.md");

  await createPane(
    panes,
    "w1",
    { name: null, agent: "codex" },
    undefined,
    undefined,
    undefined,
    undefined,
    provider,
  );

  expect(provider).not.toHaveBeenCalled();
  expect(panes.startAgent).toHaveBeenCalledWith({
    paneId: "w1:p3",
    kind: "codex",
    name: expect.any(String),
    args: expect.any(Array),
  });
});
