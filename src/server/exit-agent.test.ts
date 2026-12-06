import { DEFAULT_USAGE_PROVIDERS } from "../shared/usage-providers";
import { DEFAULT_MCP_SETTINGS } from "../shared/mcp";
import { expect, test } from "bun:test";
import { createAgentExit, EXIT_WAIT_MS } from "./exit-agent";
import { HerdrError } from "./herdr/socket";
import { type AgentStatus, type AppState, NO_TIMES, type PaneState } from "./herdr/state";

function stateWith(pane: PaneState | null): AppState {
  return {
    focusedWorkspaceId: "w1",
    focusedTabId: "w1:t1",
    focusedPaneId: "w1:p1",
    activeOrder: [],
    usageProviders: DEFAULT_USAGE_PROVIDERS,
    mcp: DEFAULT_MCP_SETTINGS,
    usage: [],
    version: 1,
    times: NO_TIMES,
    workspaces: [
      {
        id: "w1",
        label: "hwc",
        agentStatus: "unknown",
        focused: true,
        worktree: null,
        tabs: [
          {
            id: "w1:t1",
            label: "main",
            agentStatus: "unknown",
            focused: true,
            panes: pane === null ? [] : [pane],
          },
        ],
      },
    ],
  };
}

// 実機の agy の /usage を写す。overlay が開いている間は /quit を捨て、Herdr は idle のまま
// agent.prompt を通す。Esc で閉じたあとの /quit は通り、exitDelayMs 後にエージェントが消える。
function world(options: {
  status?: AgentStatus;
  overlay?: boolean;
  exitDelayMs?: number;
  // エージェントが消えたあと、同じペインで別のエージェントが起動される。
  replacedBy?: string;
  // Esc の応答を待つ間にエージェントが消える（replacedBy があれば、入れ替わる）。
  leavesDuringEsc?: boolean;
  // 2 回目以降の /quit を拒否する。agentLeft なら、拒否と同時にエージェントが消えている。
  refuseResend?: { error: HerdrError; agentLeft: boolean };
}) {
  const status = options.status ?? "idle";
  const exitDelayMs = options.exitDelayMs ?? 700;
  let clock = 0;
  let overlay = options.overlay ?? false;
  let exitAt: number | null = null;
  let quits = 0;
  const calls: string[] = [];

  const agentPane = (): PaneState | null => {
    const exited = exitAt !== null && clock >= exitAt;
    if (exited && options.replacedBy === undefined) return null;
    return {
      id: "w1:p1",
      title: null,
      label: null,
      agent: exited ? options.replacedBy! : "agy",
      agentStatus: status,
      focused: true,
      chat: true,
    };
  };
  const panes = {
    exit: async () => {
      calls.push("quit");
      quits += 1;
      if (quits > 1 && options.refuseResend !== undefined) {
        if (options.refuseResend.agentLeft) exitAt = clock;
        throw options.refuseResend.error;
      }
      if (!overlay && exitAt === null) exitAt = clock + exitDelayMs;
    },
    sendKeys: async ({ keys }: { keys: string[] }) => {
      calls.push(keys.join("+"));
      if (keys.includes("esc")) {
        overlay = false;
        if (options.leavesDuringEsc) exitAt = clock;
      }
    },
  };
  const store = { refresh: async () => stateWith(agentPane()) };
  const confirm = createAgentExit(
    { store, panes },
    {
      now: () => clock,
      sleep: async (ms) => {
        clock += ms;
      },
    },
  );
  // closer が送る最初の /quit まで済んだペインを確かめる。
  const run = async () => {
    await panes.exit();
    await confirm("w1:p1", "agy");
  };
  return { calls, run, elapsed: () => clock };
}

test("a /quit that the agent obeys is not followed by any other key", async () => {
  const { calls, run } = world({});

  await run();

  expect(calls).toEqual(["quit"]);
});

test("a slow exit within the wait is not mistaken for a swallowed /quit", async () => {
  const { calls, run, elapsed } = world({ exitDelayMs: EXIT_WAIT_MS - 400 });

  await run();

  expect(calls).toEqual(["quit"]);
  expect(elapsed()).toBeLessThanOrEqual(EXIT_WAIT_MS);
});

test("a pane that is gone counts as exited", async () => {
  const confirm = createAgentExit(
    {
      store: { refresh: async () => stateWith(null) },
      panes: {
        exit: async () => {
          throw new Error("must not resend");
        },
        sendKeys: async () => {
          throw new Error("must not send keys");
        },
      },
    },
    { sleep: async () => {} },
  );

  await confirm("w1:p1", "agy");
});

test("a different agent that took over the pane is not waited for and gets no keys", async () => {
  const { calls, run } = world({ replacedBy: "pi" });

  await run();

  expect(calls).toEqual(["quit"]);
});

test.each(["idle", "done"] as const)(
  "a %s agent whose screen swallowed /quit gets Esc, then /quit once more",
  async (status) => {
    const { calls, run } = world({ status, overlay: true });

    await run();

    expect(calls).toEqual(["quit", "esc", "quit"]);
  },
);

test.each(["working", "blocked", "unknown"] as const)(
  "a %s agent that stays is reported as unconfirmed without sending keys",
  async (status) => {
    const { calls, run } = world({ status, overlay: true });

    await expect(run()).rejects.toMatchObject({ code: "agent_exit_unconfirmed" });
    expect(calls).toEqual(["quit"]);
  },
);

test("an agent that left while Esc was being sent is not sent /quit again", async () => {
  const { calls, run } = world({ overlay: true, leavesDuringEsc: true });

  await run();

  expect(calls).toEqual(["quit", "esc"]);
});

test("a different agent that took over the pane while Esc was being sent gets no /quit", async () => {
  const { calls, run } = world({ overlay: true, leavesDuringEsc: true, replacedBy: "pi" });

  await run();

  expect(calls).toEqual(["quit", "esc"]);
});

test("an agent that still stays after the resend is reported as unconfirmed, not retried again", async () => {
  const { calls, run } = world({ exitDelayMs: 60_000 });

  await expect(run()).rejects.toMatchObject({ code: "agent_exit_unconfirmed" });
  expect(calls).toEqual(["quit", "esc", "quit"]);
});

test("a resend that is refused because the agent has just left is not a failure", async () => {
  const { calls, run } = world({
    overlay: true,
    refuseResend: { error: new HerdrError("agent_not_found", "no agent"), agentLeft: true },
  });

  await run();

  expect(calls).toEqual(["quit", "esc", "quit"]);
});

test("a resend refused while the agent remains surfaces the refusal", async () => {
  const { run } = world({
    overlay: true,
    refuseResend: { error: new HerdrError("agent_blocked", "needs attention"), agentLeft: false },
  });

  await expect(run()).rejects.toThrow("agent_blocked");
});
