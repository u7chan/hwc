import { expect, mock, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AgentModel } from "../shared/agents";
import { type DelegateRole, presetRole, presetRoles } from "../shared/delegate-roles";
import type { EndpointView } from "../shared/endpoints";
import type { LaunchDefaults } from "../shared/launch-defaults";
import { state as baseState } from "./app.test-helpers";
import type {
  AgyMcpProvider,
  ClaudeSettingsProvider,
  CodexReplyLaunch,
  SystemPromptProvider,
} from "./create-pane";
import { agentLineBytes, codexArgs, codexModelArgs, MAX_AGENT_LINE_BYTES } from "./codex-launch";
import { herdrNoteText } from "./herdr-note";
import { tomlBasicString } from "./toml-string";
import type { AgentStartOptions, CreateTabOptions, RenameOptions } from "./herdr/panes";
import { HerdrError } from "./herdr/socket";
import type { AppState, PaneState, WorkspaceState } from "./herdr/state";
import { createLaunchModels } from "./launch-models";
import type { ModelAllowlistStore } from "./model-allowlist";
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
    codexReply?: CodexReplyLaunch;
    openCodeSession?: (directory: string, instructions?: string) => Promise<string[]>;
    allowlist?: Pick<ModelAllowlistStore, "allowed">;
    directory?: string;
    endpoints?: EndpointView[];
    claudeSettings?: ClaudeSettingsProvider;
  } = {},
) {
  const calls: string[] = [];
  const remembered: string[] = [];
  const panes = {
    directory: mock(async (_options: { paneId: string }) => options.directory ?? "/project"),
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
      async (
        agent: string,
        model: AgentModel,
        _dir: string,
        effort?: string | null,
        _instructions?: string,
      ) =>
        agent === "opencode"
          ? ["--session", "ses_role"]
          : agent === "pi"
            ? [
                "--model",
                `${model.provider}/${model.id}`,
                ...(effort == null ? [] : ["--thinking", effort]),
              ]
            : agent === "agy"
              ? ["--model", effort == null ? model.id : `${model.id}-${effort}`]
              : ["--model", model.id, ...(effort == null ? [] : ["--effort", effort])],
    ),
    openCodeSession: options.openCodeSession,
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
    allowlist: options.allowlist,
    endpoints: { list: () => options.endpoints ?? [] },
    claudeSettings: options.claudeSettings,
    rolePromptFile: options.rolePromptFile ?? (() => "/state/role-prompts/review.md"),
    launchModels,
    models,
    piDefaults,
    piMcp: options.piMcp,
    agyMcp: options.agyMcp,
    systemPrompt: options.systemPrompt,
    codexReply: options.codexReply,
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

test("refuses a role whose model is taken off the list before making a tab", async () => {
  const role: DelegateRole = {
    ...presetRole("実装"),
    provider: "pi",
    model: PI_BEAM,
  };
  const { launchAgent, panes, calls } = setup({
    roles: [role, presetRole("レビュー")],
    allowlist: { allowed: () => ["example/other"] },
  });

  const { outcome } = await launchAgent("w1:p1", { role: "実装" });

  expect(outcome).toMatchObject({ launched: false, code: "model_not_allowed" });
  expect(outcome).toMatchObject({ message: expect.stringContaining("example/beam") });
  expect(panes.createTab).not.toHaveBeenCalled();
  expect(calls).toEqual([]);
});

test("a role that inherits a model taken off the list is refused too", async () => {
  const role: DelegateRole = {
    ...presetRole("実装"),
    provider: "pi",
    model: null,
    effort: null,
  };
  const { launchAgent, panes } = setup({
    roles: [role, presetRole("レビュー")],
    defaults: { pi: { model: PI_BEAM, effort: null } },
    allowlist: { allowed: () => ["example/other"] },
  });

  const { outcome } = await launchAgent("w1:p1", { role: "実装" });

  expect(outcome).toMatchObject({ launched: false, code: "model_not_allowed" });
  expect(panes.createTab).not.toHaveBeenCalled();
});

test("a model on the list still launches through delegation", async () => {
  const role: DelegateRole = {
    ...presetRole("実装"),
    provider: "pi",
    model: PI_BEAM,
  };
  const { launchAgent, panes } = setup({
    roles: [role, presetRole("レビュー")],
    allowlist: { allowed: () => ["example/beam"] },
  });

  const { outcome } = await launchAgent("w1:p1", { role: "実装" });

  expect(outcome).toMatchObject({ launched: true, model: PI_BEAM });
  expect(panes.createTab).toHaveBeenCalledTimes(1);
});

test("without an allowlist, a saved model is launched as before", async () => {
  const role: DelegateRole = {
    ...presetRole("実装"),
    provider: "pi",
    model: PI_BEAM,
  };
  const { launchAgent } = setup({ roles: [role, presetRole("レビュー")] });

  const { outcome } = await launchAgent("w1:p1", { role: "実装" });

  expect(outcome).toMatchObject({ launched: true, model: PI_BEAM });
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
  endpoint: null,
  model: null,
  effort: null,
  prompt: "",
};

const AGY_MODEL: AgentModel = { provider: "agy", id: "gemini-4-neon" };

const REVIEW_ON_AGY: DelegateRole = {
  name: "AGYレビュー",
  hint: "Antigravity にレビューを任せるとき。",
  provider: "agy",
  endpoint: null,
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
  expect(agyMcp).toHaveBeenCalledWith("/state/role-prompts/agy-review.md", systemPrompt, null);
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

test.each([
  ["a managed linked worktree", true],
  ["the host checkout", false],
] as const)(
  "a role in %s trusts the folder for Antigravity accordingly",
  async (_label, linked) => {
    const root = mkdtempSync(join(tmpdir(), "hwc-mcp-launch-trust-"));
    const checkout = join(root, "worktree");
    mkdirSync(checkout);
    const folders: (string | null | undefined)[] = [];
    const agyMcp = mock(
      async (_role: string | null, _systemPrompt: unknown, folder?: string | null) => {
        folders.push(folder);
        return ["--add-dir", "/state/agy-plugins/review"];
      },
    );
    const managed: AppState = {
      ...TWO_SPACES,
      workspaces: TWO_SPACES.workspaces.map((space) =>
        space.id === "w1"
          ? {
              ...space,
              worktree: {
                repoName: "hwc",
                repoRoot: checkout,
                checkoutPath: checkout,
                isLinkedWorktree: linked,
                managed: true,
              },
            }
          : space,
      ),
    };
    const { launchAgent } = setup({
      state: managed,
      roles: [...presetRoles(), REVIEW_ON_AGY],
      agyMcp,
      directory: checkout,
    });

    try {
      await launchAgent("w1:p1", { role: "AGYレビュー" });

      expect(folders).toEqual([linked ? checkout : null]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  },
);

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

// Codex・OpenCode のロール。指示は、ファイルでなく本文のまま起動に渡る（docs/adr/mcp-server.md）。
const CODEX_MODEL: AgentModel = { provider: "openai", id: "gpt-6-luna" };
const OPENCODE_MODEL: AgentModel = { provider: "opencode", id: "deepseek-v4.1-flash" };

const RESEARCH_ON_CODEX: DelegateRole = {
  name: "Codex調査",
  hint: "Codex に調べものを任せるとき。",
  provider: "codex",
  endpoint: null,
  model: CODEX_MODEL,
  effort: "high",
  prompt: "根拠を 3 行で返す。引用符 \" と 'a' と \\ を含む。",
};

const RESEARCH_ON_OPENCODE: DelegateRole = {
  name: "OpenCode調査",
  hint: "OpenCode に調べものを任せるとき。",
  provider: "opencode",
  endpoint: null,
  model: OPENCODE_MODEL,
  effort: null,
  prompt: "根拠を 3 行で返す。",
};

function fakeReplyLaunch(args: string[]) {
  const deposits = new Map<string, string>();
  const launch: CodexReplyLaunch = {
    args: () => args,
    routes: {
      remember: (paneId, agent) => void deposits.set(paneId, agent),
      forget: (paneId) => void deposits.delete(paneId),
    },
  };
  return { launch, deposits };
}

const RETURN_MCP = ["--config", 'mcp_servers.hwc.url="http://127.0.0.1:3000/mcp"'];

test.each(["claude", "pi", "agy"] as const)(
  "from %s starts a Codex role with its model, effort and the role before the note in developer_instructions",
  async (caller) => {
    const rolePromptFile = mock((_prompt: string) => "/state/role-prompts/unused.md");
    const { launch, deposits } = fakeReplyLaunch(RETURN_MCP);
    const state: AppState = {
      ...baseState,
      workspaces: [workspace("w1", [pane("w1:p1", { agent: caller })])],
    };
    const { launchAgent, panes } = setup({
      state,
      roles: [presetRole("実装"), RESEARCH_ON_CODEX],
      rolePromptFile,
      codexReply: launch,
    });

    const { outcome } = await launchAgent("w1:p1", { role: "Codex調査" });

    expect(outcome).toEqual({
      launched: true,
      target: "w1:p3",
      agent: "codex",
      role: "Codex調査",
      model: CODEX_MODEL,
      effort: "high",
    });
    const started = panes.startAgent.mock.calls[0]?.[0];
    expect(started).toMatchObject({ kind: "codex", name: "hwc-w1-p3" });
    expect(started?.args).toEqual(expect.arrayContaining(["--model", "gpt-6-luna", ...RETURN_MCP]));
    // 指示はロールのあとにノートが続く 1 つの TOML の文字列で、Codex が読めば元の文字列に戻る。
    const entry = started?.args?.find((arg) => arg.startsWith("developer_instructions=")) ?? "";
    expect(Bun.TOML.parse(entry)).toEqual({
      developer_instructions: herdrNoteText(RESEARCH_ON_CODEX.prompt, false),
    });
    expect(entry).toBe(
      `developer_instructions=${tomlBasicString(herdrNoteText(RESEARCH_ON_CODEX.prompt, false))}`,
    );
    expect(rolePromptFile).not.toHaveBeenCalled();
    expect(panes.rename).toHaveBeenCalledWith({ paneId: "w1:p3", label: "Codex調査" });
    // 返却を頼める Codex として預かる。委譲の案内は、この預かりで決まる。
    expect(deposits).toEqual(new Map([["w1:p3", "codex"]]));
  },
);

test("a Codex role whose instructions do not fit the argument line creates no tab", async () => {
  const long = { ...RESEARCH_ON_CODEX, prompt: "あ".repeat(4_000) };
  const rolePromptFile = mock((_prompt: string) => "/state/role-prompts/unused.md");
  const { launchAgent, panes } = setup({ roles: [presetRole("実装"), long], rolePromptFile });

  const { outcome } = await launchAgent("w1:p1", { role: "Codex調査" });

  expect(outcome).toMatchObject({ launched: false, code: "prompt_too_long" });
  expect(panes.createTab).not.toHaveBeenCalled();
  expect(rolePromptFile).not.toHaveBeenCalled();
});

// ロールの長さが、モデルと effort の引数を足した最終の行で初めて超える幅。事前に断らないと、タブが残る。
test("a Codex role that fits only without its model and effort is refused before the tab is made", async () => {
  const { launch } = fakeReplyLaunch(RETURN_MCP);
  const fits = (role: string, model: AgentModel | null, effort: string | null) =>
    agentLineBytes(
      "codex",
      codexArgs({
        reply: RETURN_MCP,
        autoReview: false,
        extra: model === null ? [] : codexModelArgs(model, effort),
        role,
      }),
    ) <= MAX_AGENT_LINE_BYTES;
  const prompt = "あ".repeat(
    [...Array(1_200).keys()].findLast(
      (n) => fits("あ".repeat(n), null, null) && !fits("あ".repeat(n), CODEX_MODEL, "high"),
    ) ?? 0,
  );
  expect(prompt.length).toBeGreaterThan(0);
  const role = { ...RESEARCH_ON_CODEX, prompt };
  const { launchAgent, panes } = setup({ roles: [presetRole("実装"), role], codexReply: launch });

  const { outcome } = await launchAgent("w1:p1", { role: "Codex調査" });

  expect(outcome).toMatchObject({ launched: false, code: "prompt_too_long" });
  expect(panes.createTab).not.toHaveBeenCalled();
});

test("a Codex role that stops at the folder trust screen still counts as launched, and keeps its deposit", async () => {
  const { launch, deposits } = fakeReplyLaunch(RETURN_MCP);
  const { launchAgent } = setup({
    roles: [presetRole("実装"), RESEARCH_ON_CODEX],
    codexReply: launch,
    startAgent: async () => {
      throw new HerdrError("agent_not_ready", "folder trust");
    },
  });

  const { outcome } = await launchAgent("w1:p1", { role: "Codex調査" });

  expect(outcome).toMatchObject({ launched: true, target: "w1:p3", agent: "codex" });
  expect(deposits.get("w1:p3")).toBe("codex");
});

test("starts an OpenCode role with the role and the note in the session's instruction entry", async () => {
  const rolePromptFile = mock((_prompt: string) => "/state/role-prompts/unused.md");
  const { launchAgent, panes, models } = setup({
    roles: [presetRole("実装"), RESEARCH_ON_OPENCODE],
    rolePromptFile,
  });

  const { outcome } = await launchAgent("w1:p1", { role: "OpenCode調査" });

  expect(outcome).toMatchObject({ launched: true, agent: "opencode", role: "OpenCode調査" });
  expect(models.startArgs).toHaveBeenCalledWith(
    "opencode",
    OPENCODE_MODEL,
    "/project",
    null,
    herdrNoteText(RESEARCH_ON_OPENCODE.prompt, false),
  );
  expect(panes.startAgent).toHaveBeenCalledWith({
    paneId: "w1:p3",
    kind: "opencode",
    name: "hwc-w1-p3",
    args: ["--session", "ses_role"],
  });
  expect(rolePromptFile).not.toHaveBeenCalled();
});

test("an OpenCode role with the CLI's default model opens a session that carries the instructions", async () => {
  const openCodeSession = mock(async (_directory: string, _instructions?: string) => [
    "--session",
    "ses_default",
  ]);
  const role = { ...RESEARCH_ON_OPENCODE, model: null };
  const { launchAgent, panes } = setup({
    roles: [presetRole("実装"), role],
    openCodeSession,
  });

  const { outcome } = await launchAgent("w1:p1", { role: "OpenCode調査" });

  expect(outcome).toMatchObject({ launched: true, agent: "opencode", model: null });
  expect(openCodeSession).toHaveBeenCalledWith("/project", herdrNoteText(role.prompt, false));
  expect(panes.startAgent.mock.calls[0]?.[0].args).toEqual(["--session", "ses_default"]);
});

test("an OpenCode role whose instructions cannot be set does not start the agent, and leaves the shell tab", async () => {
  const role = { ...RESEARCH_ON_OPENCODE, model: null };
  const { launchAgent, panes } = setup({
    roles: [presetRole("実装"), role],
    openCodeSession: async () => {
      throw new Error("PUT failed");
    },
  });

  const { outcome } = await launchAgent("w1:p1", { role: "OpenCode調査" });

  expect(outcome).toMatchObject({ launched: false, code: "agent_start_failed", target: "w1:p3" });
  expect(panes.startAgent).not.toHaveBeenCalled();
});

test("Codex and OpenCode stay out of the callers: a role on them does not make them one", async () => {
  const state: AppState = {
    ...baseState,
    workspaces: [workspace("w1", [pane("w1:p1", { agent: "codex" })])],
  };
  const { launchAgent, panes } = setup({
    state,
    roles: [presetRole("実装"), RESEARCH_ON_CODEX],
  });

  const { outcome } = await launchAgent("w1:p1", { role: "Codex調査" });

  expect(outcome).toMatchObject({ launched: false, code: "unsupported_agent" });
  expect(panes.createTab).not.toHaveBeenCalled();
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

const ENDPOINT: EndpointView = {
  id: "abc",
  name: "テスト接続先",
  url: "https://api.example.com",
  keyHint: "…0001",
  models: [{ id: "beam-code", efforts: ["low", "high"] }],
};

const ENDPOINT_ROLE: DelegateRole = {
  ...presetRole("実装"),
  endpoint: "abc",
  model: { provider: "claude", id: "beam-code" },
  effort: "high",
};

function endpointSetup(endpoints: EndpointView[], role: DelegateRole = ENDPOINT_ROLE) {
  const claudeSettings = mock<ClaudeSettingsProvider>(async () => ({
    settings: "/state/claude/endpoint-settings/a.json",
    pluginDir: null,
    mcpConfig: null,
  }));
  return {
    claudeSettings,
    ...setup({
      endpoints,
      claudeSettings,
      roles: [role, presetRole("レビュー")],
      // 接続先のモデルは CLI の候補に無いので、許可リストで絞っていても起動する。
      allowlist: { allowed: () => ["opus"] },
    }),
  };
}

test("a role with an endpoint starts Claude against it, and names the endpoint in the result", async () => {
  const { launchAgent, panes, models, launchModels, claudeSettings } = endpointSetup([ENDPOINT]);

  const { outcome } = await launchAgent("w1:p1", { role: "実装" });

  expect(claudeSettings).toHaveBeenCalledWith({
    endpointId: "abc",
    model: "beam-code",
    effort: "high",
    url: "https://api.example.com",
  });
  expect(panes.startAgent).toHaveBeenCalledWith({
    paneId: "w1:p3",
    kind: "claude",
    name: "hwc-w1-p3",
    args: ["--settings", "/state/claude/endpoint-settings/a.json", "--model", "beam-code"],
  });
  // エフォートは起動設定が持つので、CLI の候補とは照合しない。
  expect(models.startArgs).not.toHaveBeenCalled();
  expect(launchModels.read("w1:p3", "claude")).toMatchObject({
    model: "beam-code",
    effort: "high",
  });
  expect(outcome).toMatchObject({
    launched: true,
    endpoint: "テスト接続先",
    model: { provider: "claude", id: "beam-code" },
    effort: "high",
  });
});

test.each([
  ["the endpoint was removed", [], "endpoint_not_found"],
  ["its key cannot be read", [{ ...ENDPOINT, keyHint: null }], "endpoint_key_unavailable"],
  [
    "the model no longer takes the role's effort",
    [{ ...ENDPOINT, models: [{ id: "beam-code", efforts: ["low" as const] }] }],
    "endpoint_model_unavailable",
  ],
  [
    "the model was removed",
    [{ ...ENDPOINT, models: [{ id: "other", efforts: [] }] }],
    "endpoint_model_unavailable",
  ],
])("refuses before making a tab when %s", async (_name, endpoints, code) => {
  const { launchAgent, panes } = endpointSetup(endpoints);

  const { outcome } = await launchAgent("w1:p1", { role: "実装" });

  expect(outcome).toMatchObject({ launched: false, code });
  expect(panes.createTab).not.toHaveBeenCalled();
});

test("does not start Claude when the endpoint settings cannot be written", async () => {
  const { launchAgent, panes, claudeSettings } = endpointSetup([ENDPOINT]);
  claudeSettings.mockImplementation(async () => {
    throw new Error("disk full");
  });

  const { outcome } = await launchAgent("w1:p1", { role: "実装" });

  // 設定の無い Claude は Anthropic へ向く。
  expect(outcome).toMatchObject({ launched: false, code: "agent_start_failed" });
  expect(panes.startAgent).not.toHaveBeenCalled();
});

test("refuses an endpoint role without a model instead of starting a plain Claude", async () => {
  const { launchAgent, panes } = endpointSetup([ENDPOINT], {
    ...ENDPOINT_ROLE,
    model: null,
    effort: null,
  });

  const { outcome } = await launchAgent("w1:p1", { role: "実装" });

  // 保存時の検証は通らない形でも、指定なしの起動へは落とさない。
  expect(outcome).toMatchObject({ launched: false, code: "endpoint_model_unavailable" });
  expect(panes.createTab).not.toHaveBeenCalled();
});
