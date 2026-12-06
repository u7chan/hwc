import { expect, mock, test } from "bun:test";
import type { AgentModel } from "../shared/agents";
import type { LaunchDefaults } from "../shared/launch-defaults";
import { state as baseState } from "./app.test-helpers";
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

function setup(
  options: {
    state?: AppState | Error;
    defaults?: LaunchDefaults;
    createTab?: (options: CreateTabOptions) => Promise<{ paneId: string }>;
    startAgent?: (options: AgentStartOptions) => Promise<void>;
    rename?: (options: RenameOptions) => Promise<void>;
  } = {},
) {
  const calls: string[] = [];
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
      async (_agent: string, model: AgentModel, _dir: string, effort?: string | null) => [
        "--model",
        model.id,
        ...(effort == null ? [] : ["--effort", effort]),
      ],
    ),
  };
  const launchModels = createLaunchModels();
  const state = options.state ?? TWO_SPACES;
  const launchAgent = createLaunchAgent({
    store: {
      refresh: async () => {
        if (state instanceof Error) throw state;
        return state;
      },
    },
    panes,
    launchDefaults: { get: () => options.defaults ?? {} },
    launchModels,
    models,
  });
  return { launchAgent, panes, models, launchModels, calls };
}

test("makes a tab in the caller's own workspace, starts Claude in it and returns its pane id", async () => {
  const { launchAgent, panes, calls } = setup();

  const outcome = await launchAgent("w2:p1", {});

  expect(outcome).toEqual({ launched: true, target: "w1:p3", agent: "claude" });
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
  expect(launchModels.read("w1:p3", "claude")).toEqual({ model: "opus", effort: "high" });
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

  const outcome = await launchAgent("w1:p1", {});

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

  expect(await launchAgent("w1:p1", args)).toMatchObject({ launched: true });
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

    const outcome = await launchAgent("w1:p1", args);

    expect(outcome).toMatchObject({ launched: false, code: "invalid_arguments" });
    expect(panes.createTab).not.toHaveBeenCalled();
  },
);

test.each([null, "w9:p9"])("does not know the caller %j, so it creates nothing", async (caller) => {
  const { launchAgent, panes } = setup();

  const outcome = await launchAgent(caller, {});

  expect(outcome).toMatchObject({ launched: false, code: "caller_unknown" });
  expect(panes.createTab).not.toHaveBeenCalled();
});

test("creates nothing when it cannot read the state of Herdr", async () => {
  const { launchAgent, panes } = setup({ state: new Error("down") });

  const outcome = await launchAgent("w1:p1", {});

  expect(outcome).toMatchObject({ launched: false, code: "state_unavailable" });
  expect(panes.createTab).not.toHaveBeenCalled();
});

test("a tab that Herdr refused is reported as not created, and no agent is started", async () => {
  const { launchAgent, panes } = setup({
    createTab: async () => {
      throw new HerdrError("workspace_not_found", "gone");
    },
  });

  const outcome = await launchAgent("w1:p1", {});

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

  const outcome = await launchAgent("w1:p1", {});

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

  const outcome = await launchAgent("w1:p1", {});

  expect(outcome).toMatchObject({ launched: false, code: "agent_start_failed", target: "w1:p3" });
  expect(launchModels.read("w1:p3", "claude")).toBeNull();
});

test("a saved model that is no longer available fails the start instead of falling back", async () => {
  const { launchAgent, models, panes } = setup({
    defaults: { claude: { model: OPUS, effort: null } },
  });
  models.startArgs.mockRejectedValueOnce(new Error("The selected model is not available"));

  const outcome = await launchAgent("w1:p1", {});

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

  const outcome = await launchAgent("w1:p1", { name: "レビュー" });

  expect(outcome).toMatchObject({
    launched: false,
    code: "pane_rename_failed",
    target: "w1:p3",
  });
  expect(launchModels.read("w1:p3", "claude")).toEqual({ model: "opus", effort: null });
});
