import { expect, mock, test } from "bun:test";
import type { AgentModel } from "../shared/agents";
import { type DelegateRole, presetRole, presetRoles } from "../shared/delegate-roles";
import type { LaunchDefaults } from "../shared/launch-defaults";
import { state as baseState } from "./app.test-helpers";
import type { AgyMcpProvider, SystemPromptProvider } from "./create-pane";
import type { AgentStartOptions, CreateTabOptions, RenameOptions } from "./herdr/panes";
import { HerdrError } from "./herdr/socket";
import type { AppState, PaneState, WorkspaceState } from "./herdr/state";
import { createLaunchModels } from "./launch-models";
import { createLaunchAgent } from "./mcp-launch";

function pane(id: string, patch: Partial<PaneState> = {}): PaneState {
  return {
    id,
    title: null,
    label: null,
    agent: "claude",
    agentStatus: "idle",
    focused: false,
    chat: true,
    ...patch,
  };
}

function workspace(id: string, panes: PaneState[]): WorkspaceState {
  return {
    id,
    label: id,
    agentStatus: "idle",
    focused: false,
    worktree: null,
    tabs: [{ id: `${id}:t1`, label: "main", agentStatus: "idle", focused: false, panes }],
  };
}

const TWO_SPACES: AppState = {
  ...baseState,
  workspaces: [workspace("w1", [pane("w1:p1")]), workspace("w2", [pane("w2:p1")])],
};

const OPUS: AgentModel = { provider: "claude", id: "opus" };
const PI_BEAM: AgentModel = { provider: "example", id: "beam" };

function setup(
  options: {
    state?: AppState | Error;
    defaults?: LaunchDefaults;
    roles?: DelegateRole[];
    rolePromptFile?: (prompt: string) => string;
    createTab?: (options: CreateTabOptions) => Promise<{ paneId: string }>;
    startAgent?: (options: AgentStartOptions) => Promise<void>;
    rename?: (options: RenameOptions) => Promise<void>;
    piMcp?: () => Promise<string | null>;
    agyMcp?: AgyMcpProvider;
    systemPrompt?: SystemPromptProvider;
  } = {},
) {
  const calls: string[] = [];
  const remembered: string[] = [];
  const panes = {
    directory: mock(async (_options: { paneId: string }) => "/project"),
    createTab: mock(
      options.createTab ??
        (async (_options: CreateTabOptions) => {
          calls.push("createTab");
          return { paneId: "w1:p3" };
        }),
    ),
    startAgent: mock(
      options.startAgent ??
        (async (_options: AgentStartOptions) => {
          calls.push("start");
        }),
    ),
    rename: mock(
      options.rename ??
        (async (_options: RenameOptions) => {
          calls.push("rename");
        }),
    ),
  };
  const models = {
    list: mock(async () => []),
    efforts: mock(async () => []),
    startArgs: mock(
      async (agent: string, model: AgentModel, _dir: string, effort?: string | null) =>
        agent === "pi"
          ? [
              "--model",
              `${model.provider}/${model.id}`,
              ...(effort == null ? [] : ["--thinking", effort]),
            ]
          : agent === "agy"
            ? ["--model", effort == null ? model.id : `${model.id}-${effort}`]
            : ["--model", model.id, ...(effort == null ? [] : ["--effort", effort])],
    ),
  };
  const launchModels = createLaunchModels();
  const piDefaults = {
    remember: (paneId: string) => void remembered.push(`remember ${paneId}`),
    forget: (paneId: string) => void remembered.push(`forget ${paneId}`),
  };
  const state = options.state ?? TWO_SPACES;
  const launchAgent = createLaunchAgent({
    store: {
      chatSource: () => null,
      refresh: async () => {
        if (state instanceof Error) throw state;
        return state;
      },
    },
    panes,
    launchDefaults: { get: () => options.defaults ?? {} },
    roles: { get: () => options.roles ?? presetRoles() },
    rolePromptFile: options.rolePromptFile ?? (() => "/state/role-prompts/review.md"),
    launchModels,
    models,
    piDefaults,
    piMcp: options.piMcp,
    agyMcp: options.agyMcp,
    systemPrompt: options.systemPrompt,
  });
  return { launchAgent, panes, models, launchModels, calls, remembered };
}

test("makes a tab in the caller's own workspace, starts Claude in it and returns its pane id", async () => {
  const { launchAgent, panes, calls } = setup();

  const { outcome: omitted } = await launchAgent("w2:p1", {});

  expect(omitted).toEqual({
    launched: true,
    target: "w1:p3",
    agent: "claude",
    role: null,
    model: null,
    effort: null,
    note: "role の指定が無いので、呼び出し元と同じ Claude（CLI の既定）で起動しました。",
  });
  expect(panes.createTab).toHaveBeenCalledWith({ workspaceId: "w2" });
  expect(calls).toEqual(["createTab", "start"]);
  expect(panes.startAgent).toHaveBeenCalledWith({
    paneId: "w1:p3",
    kind: "claude",
    name: "hwc-w1-p3",
  });
});

test("starts with the model and effort saved for Claude on the settings screen", async () => {
  const { launchAgent, panes, models, launchModels } = setup({
    defaults: { claude: { model: OPUS, effort: "high" } },
  });

  await launchAgent("w1:p1", {});

  expect(models.startArgs).toHaveBeenCalledWith("claude", OPUS, "/project", "high");
  expect(panes.startAgent).toHaveBeenCalledWith({
    paneId: "w1:p3",
    kind: "claude",
    name: "hwc-w1-p3",
    args: ["--model", "opus", "--effort", "high"],
  });
  // 最初の応答までの表示に使う。
  expect(launchModels.read("w1:p3", "claude")).toEqual({
    model: "opus",
    effort: "high",
    autoReview: false,
  });
});

test("ignores what is saved for the other agents", async () => {
  const { launchAgent, models } = setup({
    defaults: { pi: { model: { provider: "example", id: "beam" }, effort: "low" } },
  });

  await launchAgent("w1:p1", {});

  expect(models.startArgs).not.toHaveBeenCalled();
});

test("with nothing saved it starts with the CLI's own default", async () => {
  const { launchAgent, panes, models } = setup();

  const { outcome } = await launchAgent("w1:p1", {});

  expect(outcome).toMatchObject({ launched: true });
  expect(models.startArgs).not.toHaveBeenCalled();
  expect(panes.startAgent).toHaveBeenCalledWith({
    paneId: "w1:p3",
    kind: "claude",
    name: "hwc-w1-p3",
  });
});

test.each([undefined, null, {}])("takes no arguments: %j", async (args) => {
  const { launchAgent } = setup();

  expect((await launchAgent("w1:p1", args)).outcome).toMatchObject({ launched: true });
});

test("names the tab when asked, and leaves it unnamed when the name is blank", async () => {
  const named = setup();
  await named.launchAgent("w1:p1", { name: "  レビュー  " });
  expect(named.panes.rename).toHaveBeenCalledWith({ paneId: "w1:p3", label: "レビュー" });

  const blank = setup();
  await blank.launchAgent("w1:p1", { name: "   " });
  expect(blank.panes.rename).not.toHaveBeenCalled();
});

test.each([[{ name: 3 }], [{ name: "あ".repeat(81) }], ["name"], [["name"]]])(
  "refuses arguments it cannot read, and creates nothing: %j",
  async (args) => {
    const { launchAgent, panes } = setup();

    const { outcome } = await launchAgent("w1:p1", args);

    expect(outcome).toMatchObject({ launched: false, code: "invalid_arguments" });
    expect(panes.createTab).not.toHaveBeenCalled();
  },
);

test.each([null, "w9:p9"])("does not know the caller %j, so it creates nothing", async (caller) => {
  const { launchAgent, panes } = setup();

  const { outcome } = await launchAgent(caller, {});

  expect(outcome).toMatchObject({ launched: false, code: "caller_unknown" });
  expect(panes.createTab).not.toHaveBeenCalled();
});

test("creates nothing when it cannot read the state of Herdr", async () => {
  const { launchAgent, panes } = setup({ state: new Error("down") });

  const { outcome } = await launchAgent("w1:p1", {});

  expect(outcome).toMatchObject({ launched: false, code: "state_unavailable" });
  expect(panes.createTab).not.toHaveBeenCalled();
});

test("a tab that Herdr refused is reported as not created, and no agent is started", async () => {
  const { launchAgent, panes } = setup({
    createTab: async () => {
      throw new HerdrError("workspace_not_found", "gone");
    },
  });

  const { outcome } = await launchAgent("w1:p1", {});

  expect(outcome).toMatchObject({ launched: false, code: "rejected" });
  expect(outcome).not.toHaveProperty("target");
  expect(panes.startAgent).not.toHaveBeenCalled();
});

test("a timeout or a dropped connection is reported as unknown, so the model does not repeat it", async () => {
  const { launchAgent, panes } = setup({
    createTab: async () => {
      throw new Error("timeout");
    },
  });

  const { outcome } = await launchAgent("w1:p1", {});

  expect(outcome).toMatchObject({ launched: false, code: "unknown_outcome" });
  expect(panes.startAgent).not.toHaveBeenCalled();
});

test("a failed start leaves the shell tab, and says which one", async () => {
  const { launchAgent, launchModels } = setup({
    defaults: { claude: { model: OPUS, effort: null } },
    startAgent: async () => {
      throw new HerdrError("agent_start_failed", "no");
    },
  });

  const { outcome } = await launchAgent("w1:p1", {});

  expect(outcome).toMatchObject({ launched: false, code: "agent_start_failed", target: "w1:p3" });
  expect(launchModels.read("w1:p3", "claude")).toBeNull();
});

test("a saved model that is no longer available fails the start instead of falling back", async () => {
  const { launchAgent, models, panes } = setup({
    defaults: { claude: { model: OPUS, effort: null } },
  });
  models.startArgs.mockRejectedValueOnce(new Error("The selected model is not available"));

  const { outcome } = await launchAgent("w1:p1", {});

  expect(outcome).toMatchObject({ launched: false, code: "agent_start_failed", target: "w1:p3" });
  expect(panes.startAgent).not.toHaveBeenCalled();
});

test("a failed rename is reported with the pane id, because the agent is already running", async () => {
  const { launchAgent, launchModels } = setup({
    defaults: { claude: { model: OPUS, effort: null } },
    rename: async () => {
      throw new Error("no");
    },
  });

  const { outcome } = await launchAgent("w1:p1", { name: "レビュー" });

  expect(outcome).toMatchObject({
    launched: false,
    code: "pane_rename_failed",
    target: "w1:p3",
  });
  expect(launchModels.read("w1:p3", "claude")).toEqual({
    model: "opus",
    effort: null,
    autoReview: false,
  });
});

test("starts Pi with its saved default and MCP extension when called from a Pi pane", async () => {
  const piState: AppState = {
    ...baseState,
    workspaces: [workspace("w1", [pane("w1:p1", { agent: "pi" })])],
  };
  const { launchAgent, panes, models, launchModels, remembered } = setup({
    state: piState,
    defaults: {
      claude: { model: OPUS, effort: "high" },
      pi: { model: PI_BEAM, effort: "low" },
    },
    piMcp: async () => "/state/pi/mcp-extension.ts",
  });

  const { outcome } = await launchAgent("w1:p1", { name: "調査" });

  expect(outcome).toEqual({
    launched: true,
    target: "w1:p3",
    agent: "pi",
    role: null,
    model: PI_BEAM,
    effort: "low",
    note: "role の指定が無いので、呼び出し元と同じ Pi（エージェント画面の既定）で起動しました。",
  });
  expect(models.startArgs).toHaveBeenCalledWith("pi", PI_BEAM, "/project", "low");
  expect(panes.startAgent).toHaveBeenCalledWith({
    paneId: "w1:p3",
    kind: "pi",
    name: "hwc-w1-p3",
    args: ["-e", "/state/pi/mcp-extension.ts", "--model", "example/beam", "--thinking", "low"],
  });
  expect(panes.rename).toHaveBeenCalledWith({ paneId: "w1:p3", label: "調査" });
  expect(launchModels.read("w1:p3", "pi")).toEqual({
    model: "beam",
    effort: "low",
    autoReview: false,
  });
  expect(remembered).toEqual([]);
});

test("remembers a default-model Pi launch so the chat view can resolve its default model", async () => {
  const piState: AppState = {
    ...baseState,
    workspaces: [workspace("w1", [pane("w1:p1", { agent: "pi" })])],
  };
  const { launchAgent, panes, remembered } = setup({
    state: piState,
    piMcp: async () => "/state/pi/mcp-extension.ts",
  });

  const { outcome } = await launchAgent("w1:p1", {});

  expect(outcome).toEqual({
    launched: true,
    target: "w1:p3",
    agent: "pi",
    role: null,
    model: null,
    effort: null,
    note: "role の指定が無いので、呼び出し元と同じ Pi（CLI の既定）で起動しました。",
  });
  expect(panes.startAgent).toHaveBeenCalledWith({
    paneId: "w1:p3",
    kind: "pi",
    name: "hwc-w1-p3",
    args: ["-e", "/state/pi/mcp-extension.ts"],
  });
  expect(remembered).toEqual(["remember w1:p3"]);
});

test.each([null, "codex", "opencode"] as const)(
  "refuses to launch when the caller pane runs an unsupported agent: %j",
  async (agent) => {
    const callerState: AppState = {
      ...baseState,
      workspaces: [workspace("w1", [pane("w1:p1", { agent })])],
    };
    const { launchAgent, panes } = setup({ state: callerState });

    const { outcome } = await launchAgent("w1:p1", {});

    expect(outcome).toMatchObject({
      launched: false,
      code: "unsupported_agent",
      message: "このエージェントからは起動できません（対応: Claude / Antigravity / Pi）。",
    });
    expect(panes.createTab).not.toHaveBeenCalled();
  },
);

const REVIEW: DelegateRole = {
  ...presetRole("レビュー"),
  model: OPUS,
  effort: "high",
  prompt: "コードは変更せず、指摘だけを返してください。",
};

const RESEARCH_ON_PI: DelegateRole = {
  name: "調査",
  hint: "調べものを別のエージェントに任せるとき。",
  provider: "pi",
  model: null,
  effort: null,
  prompt: "",
};

const AGY_MODEL: AgentModel = { provider: "agy", id: "gemini-4-neon" };

const REVIEW_ON_AGY: DelegateRole = {
  name: "AGYレビュー",
  hint: "Antigravity にレビューを任せるとき。",
  provider: "agy",
  model: AGY_MODEL,
  effort: "high",
  prompt: "コードは変更せず、指摘だけを返してください。",
};

test("starts Antigravity with its saved default when called from an agy pane without a matching role", async () => {
  const agyMcp = mock(async () => [
    "--add-dir",
    "/state/agy-plugins/default",
    "--settings",
    '{"permissions":{"allow":["mcp(hwc_hwc/*)"]}}',
  ]);
  const { launchAgent, panes, models, launchModels } = setup({
    state: { ...baseState, workspaces: [workspace("w2", [pane("w2:p1", { agent: "agy" })])] },
    roles: [REVIEW, RESEARCH_ON_PI],
    defaults: { agy: { model: AGY_MODEL, effort: "medium" } },
    agyMcp,
  });

  const { outcome: omitted } = await launchAgent("w2:p1", {});
  expect(omitted).toEqual({
    launched: true,
    target: "w1:p3",
    agent: "agy",
    role: null,
    model: AGY_MODEL,
    effort: "medium",
    note: "role の指定が無いので、呼び出し元と同じ Antigravity（エージェント画面の既定）で起動しました。",
  });
  expect(models.startArgs).toHaveBeenCalledWith("agy", AGY_MODEL, "/project", "medium");
  expect(panes.startAgent).toHaveBeenCalledWith({
    paneId: "w1:p3",
    kind: "agy",
    name: "hwc-w1-p3",
    args: [
      "--add-dir",
      "/state/agy-plugins/default",
      "--settings",
      '{"permissions":{"allow":["mcp(hwc_hwc/*)"]}}',
      "--model",
      "gemini-4-neon-medium",
    ],
  });
  expect(launchModels.read("w1:p3", "agy")).toEqual({
    model: "gemini-4-neon",
    effort: "medium",
    autoReview: false,
  });

  const { outcome: missing } = await launchAgent("w2:p1", { role: "missing" });
  expect(missing).toEqual({
    launched: true,
    target: "w1:p3",
    agent: "agy",
    role: null,
    model: AGY_MODEL,
    effort: "medium",
    requested: "missing",
    note: "「missing」というロールが無いので、呼び出し元と同じ Antigravity（エージェント画面の既定）で起動しました。使えるロール: レビュー、調査",
  });
});

test("starts an Antigravity role with its model, effort, plugin prompt and MCP", async () => {
  const rolePromptFile = mock((_prompt: string) => "/state/role-prompts/agy-review.md");
  const systemPrompt = mock(async () => "/state/system-prompts/agy.md");
  const agyMcp = mock(async () => [
    "--add-dir",
    "/state/agy-plugins/review",
    "--settings",
    '{"permissions":{"allow":["mcp(hwc_hwc/*)"]}}',
  ]);
  const { launchAgent, panes, launchModels } = setup({
    roles: [...presetRoles(), REVIEW_ON_AGY],
    rolePromptFile,
    systemPrompt,
    agyMcp,
  });

  const { outcome } = await launchAgent("w1:p1", { role: "AGYレビュー" });

  expect(outcome).toEqual({
    launched: true,
    target: "w1:p3",
    agent: "agy",
    role: "AGYレビュー",
    model: AGY_MODEL,
    effort: "high",
  });
  expect(rolePromptFile).toHaveBeenCalledWith("コードは変更せず、指摘だけを返してください。");
  expect(agyMcp).toHaveBeenCalledWith("/state/role-prompts/agy-review.md", systemPrompt);
  expect(panes.startAgent).toHaveBeenCalledWith({
    paneId: "w1:p3",
    kind: "agy",
    name: "hwc-w1-p3",
    args: [
      "--add-dir",
      "/state/agy-plugins/review",
      "--settings",
      '{"permissions":{"allow":["mcp(hwc_hwc/*)"]}}',
      "--model",
      "gemini-4-neon-high",
    ],
  });
  expect(panes.rename).toHaveBeenCalledWith({ paneId: "w1:p3", label: "AGYレビュー" });
  expect(launchModels.read("w1:p3", "agy")).toEqual({
    model: "gemini-4-neon",
    effort: "high",
    autoReview: false,
  });
});

test("starts the role's model and effort with its prompt in a file, and names the tab after the role", async () => {
  const rolePromptFile = mock((_prompt: string) => "/state/role-prompts/review.md");
  const { launchAgent, panes } = setup({ roles: [presetRole("実装"), REVIEW], rolePromptFile });

  const { outcome } = await launchAgent("w1:p1", { role: "レビュー" });

  expect(outcome).toEqual({
    launched: true,
    target: "w1:p3",
    agent: "claude",
    role: "レビュー",
    model: OPUS,
    effort: "high",
  });
  expect(panes.startAgent).toHaveBeenCalledWith({
    paneId: "w1:p3",
    kind: "claude",
    name: "hwc-w1-p3",
    args: [
      "--model",
      "opus",
      "--effort",
      "high",
      "--append-system-prompt-file",
      "/state/role-prompts/review.md",
    ],
  });
  expect(rolePromptFile).toHaveBeenCalledWith("コードは変更せず、指摘だけを返してください。");
  expect(panes.rename).toHaveBeenCalledWith({ paneId: "w1:p3", label: "レビュー" });
});

test("adds the Herdr note through the provider, with the role prompt when there is one", async () => {
  const systemPrompt = mock(async (_role: string | null) => "/state/system-prompts/abc.md");
  const { launchAgent, panes } = setup({ roles: [presetRole("実装"), REVIEW], systemPrompt });

  await launchAgent("w1:p1", { role: "レビュー" });

  expect(systemPrompt).toHaveBeenCalledWith("/state/role-prompts/review.md", false);
  expect(panes.startAgent).toHaveBeenCalledWith({
    paneId: "w1:p3",
    kind: "claude",
    name: "hwc-w1-p3",
    args: [
      "--model",
      "opus",
      "--effort",
      "high",
      "--append-system-prompt-file",
      "/state/system-prompts/abc.md",
    ],
  });
});

test("asks for the note without a role prompt when the role is omitted", async () => {
  const systemPrompt = mock(async (_role: string | null) => "/state/system-prompts/abc.md");
  const { launchAgent } = setup({ systemPrompt });

  await launchAgent("w1:p1", {});

  expect(systemPrompt).toHaveBeenCalledWith(null, false);
});

test("hands Pi the prompt file through its text flag, since Pi reads a path that exists", async () => {
  const { launchAgent, panes } = setup({
    roles: [...presetRoles(), { ...RESEARCH_ON_PI, prompt: "調べた結果だけを返してください。" }],
    rolePromptFile: () => "/state/role-prompts/research.md",
  });

  await launchAgent("w1:p1", { role: "調査" });

  expect(panes.startAgent).toHaveBeenCalledWith({
    paneId: "w1:p3",
    kind: "pi",
    name: "hwc-w1-p3",
    args: ["--append-system-prompt", "/state/role-prompts/research.md"],
  });
});

test("creates nothing when it cannot write the role's prompt", async () => {
  const { launchAgent, panes } = setup({
    roles: [presetRole("実装"), REVIEW],
    rolePromptFile: () => {
      throw new Error("disk full");
    },
  });

  const { outcome } = await launchAgent("w1:p1", { role: "レビュー" });

  expect(outcome).toMatchObject({ launched: false, code: "prompt_unavailable" });
  expect(panes.createTab).not.toHaveBeenCalled();
});

test.each(["claude", "agy"] as const)(
  "from %s starts the role's Pi with its saved default",
  async (agent) => {
    const { launchAgent, panes } = setup({
      state: { ...baseState, workspaces: [workspace("w1", [pane("w1:p1", { agent })])] },
      roles: [...presetRoles(), RESEARCH_ON_PI],
      defaults: { pi: { model: PI_BEAM, effort: "low" } },
      piMcp: async () => "/state/pi/mcp-extension.ts",
    });

    const { outcome } = await launchAgent("w1:p1", { role: "調査", name: "API の調査" });

    expect(outcome).toEqual({
      launched: true,
      target: "w1:p3",
      agent: "pi",
      role: "調査",
      model: PI_BEAM,
      effort: "low",
    });
    expect(panes.startAgent).toHaveBeenCalledWith({
      paneId: "w1:p3",
      kind: "pi",
      name: "hwc-w1-p3",
      args: ["-e", "/state/pi/mcp-extension.ts", "--model", "example/beam", "--thinking", "low"],
    });
    expect(panes.rename).toHaveBeenCalledWith({ paneId: "w1:p3", label: "API の調査" });
  },
);

test("starts the caller's agent with its default for a role it does not know, and lists the roles", async () => {
  const { launchAgent, panes } = setup({
    roles: [...presetRoles(), RESEARCH_ON_PI],
    defaults: { claude: { model: OPUS, effort: "high" } },
  });

  const { outcome } = await launchAgent("w1:p1", { role: "設計" });

  expect(outcome).toEqual({
    launched: true,
    target: "w1:p3",
    agent: "claude",
    role: null,
    model: OPUS,
    effort: "high",
    requested: "設計",
    note: "「設計」というロールが無いので、呼び出し元と同じ Claude（エージェント画面の既定）で起動しました。使えるロール: 実装、レビュー、調査",
  });
  expect(panes.startAgent).toHaveBeenCalledWith({
    paneId: "w1:p3",
    kind: "claude",
    name: "hwc-w1-p3",
    args: ["--model", "opus", "--effort", "high"],
  });
  expect(panes.rename).not.toHaveBeenCalled();
});

test("refuses a role that is not a string and creates nothing", async () => {
  const { launchAgent, panes } = setup();

  const { outcome } = await launchAgent("w1:p1", { role: 1 });

  expect(outcome).toMatchObject({ launched: false, code: "invalid_arguments" });
  expect(panes.createTab).not.toHaveBeenCalled();
});
