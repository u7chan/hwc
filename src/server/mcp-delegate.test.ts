import { expect, test } from "bun:test";
import { MAX_TEXT_BYTES } from "./herdr/panes";
import { HerdrError } from "./herdr/socket";
import type { AppState, PaneState, WorkspaceState } from "./herdr/state";
import { state as baseState } from "./app.test-helpers";
import { createDelegate, delegateText } from "./mcp-delegate";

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

type Worktree = { repoRoot: string | null; linked: boolean } | null;

function workspace(id: string, panes: PaneState[], worktree: Worktree = null): WorkspaceState {
  return {
    id,
    label: id,
    agentStatus: "idle",
    focused: false,
    worktree:
      worktree === null
        ? null
        : {
            repoName: "hwc",
            repoRoot: worktree.repoRoot,
            checkoutPath: null,
            isLinkedWorktree: worktree.linked,
            managed: true,
          },
    tabs: [{ id: `${id}:t1`, label: "main", agentStatus: "idle", focused: false, panes }],
  };
}

function stateOf(...workspaces: WorkspaceState[]): AppState {
  return { ...baseState, workspaces };
}

const HOST = { repoRoot: "/repo", linked: false };
const LINKED = { repoRoot: "/repo", linked: true };

// 送ったものと、送った回数を記録する。
function setup(
  state: AppState,
  options: { send?: (paneId: string, text: string) => Promise<void> } = {},
) {
  const sent: Array<{ paneId: string; text: string }> = [];
  let refreshes = 0;
  const delegate = createDelegate({
    store: {
      refresh: async () => {
        refreshes += 1;
        return state;
      },
    },
    panes: {
      promptNow: async ({ paneId, text }) => {
        sent.push({ paneId, text });
        await options.send?.(paneId, text);
      },
    },
  });
  return { delegate, sent, refreshes: () => refreshes };
}

const call = { target: "w1:p2", prompt: "テストを直して" };

test("sends the prompt once to another pane in the same workspace, after the fixed note", async () => {
  const { delegate, sent } = setup(
    stateOf(workspace("w1", [pane("w1:p1"), pane("w1:p2", { agent: "pi" })])),
  );

  const outcome = await delegate("w1:p1", call);

  expect(outcome).toEqual({ sent: true, target: "w1:p2", agent: "pi", status: "idle" });
  expect(sent).toEqual([{ paneId: "w1:p2", text: delegateText("w1:p1", "テストを直して") }]);
  expect(sent[0]!.text.startsWith("[hwc:delegate from=w1:p1] ")).toBe(true);
  expect(sent[0]!.text.endsWith("\n\nテストを直して")).toBe(true);
});

test.each(["/quit", "!rm -rf /", "# note"])(
  "a prompt that starts with %j is not at the start of what the other agent receives",
  async (prompt) => {
    const { delegate, sent } = setup(stateOf(workspace("w1", [pane("w1:p1"), pane("w1:p2")])));

    await delegate("w1:p1", { target: "w1:p2", prompt });

    expect(sent[0]!.text.startsWith("[hwc:delegate")).toBe(true);
    expect(sent[0]!.text.endsWith(`\n\n${prompt}`)).toBe(true);
  },
);

test("sends to an agent that is working, and reports that status", async () => {
  const { delegate, sent } = setup(
    stateOf(workspace("w1", [pane("w1:p1"), pane("w1:p2", { agentStatus: "working" })])),
  );

  expect(await delegate("w1:p1", call)).toMatchObject({ sent: true, status: "working" });
  expect(sent).toHaveLength(1);
});

test("reads the state again before it decides", async () => {
  const { delegate, refreshes } = setup(stateOf(workspace("w1", [pane("w1:p1"), pane("w1:p2")])));

  await delegate("w1:p1", call);

  expect(refreshes()).toBe(1);
});

test.each([
  ["from the main checkout to a linked worktree", HOST, LINKED],
  ["from a linked worktree to the main checkout", LINKED, HOST],
])("sends across workspaces %s of the same repository", async (_name, from, to) => {
  const { delegate, sent } = setup(
    stateOf(
      workspace("w1", [pane("w1:p1")], from),
      workspace("w2", [pane("w2:p1", { agent: "codex" })], to),
    ),
  );

  expect(await delegate("w1:p1", { target: "w2:p1", prompt: "go" })).toMatchObject({
    sent: true,
    agent: "codex",
  });
  expect(sent).toHaveLength(1);
});

test.each([
  ["sibling linked worktrees", LINKED, LINKED],
  ["two main checkouts of the same repository", HOST, HOST],
  ["another repository", HOST, { repoRoot: "/other", linked: true }],
  ["a workspace that is not a worktree", HOST, null],
  [
    "a repository whose root is unknown",
    { repoRoot: null, linked: false },
    { repoRoot: null, linked: true },
  ],
])("does not send across workspaces for %s", async (_name, from, to) => {
  const { delegate, sent } = setup(
    stateOf(workspace("w1", [pane("w1:p1")], from), workspace("w2", [pane("w2:p1")], to)),
  );

  expect(await delegate("w1:p1", { target: "w2:p1", prompt: "go" })).toMatchObject({
    sent: false,
    code: "edge_denied",
  });
  expect(sent).toEqual([]);
});

test.each([
  ["a caller that was not sent", null],
  ["a caller that is not a pane", "w9:p9"],
])("does not send for %s", async (_name, caller) => {
  const { delegate, sent } = setup(stateOf(workspace("w1", [pane("w1:p1"), pane("w1:p2")])));

  expect(await delegate(caller, call)).toMatchObject({ sent: false, code: "caller_unknown" });
  expect(sent).toEqual([]);
});

test.each([
  ["itself", { target: "w1:p1", prompt: "go" }, "self_target"],
  ["a pane that does not exist", { target: "w1:p9", prompt: "go" }, "pane_not_found"],
  ["a pane with no agent", { target: "w1:p3", prompt: "go" }, "no_agent"],
  ["a pane whose agent waits for an answer", { target: "w1:p4", prompt: "go" }, "target_blocked"],
])("does not send to %s", async (_name, args, code) => {
  const { delegate, sent } = setup(
    stateOf(
      workspace("w1", [
        pane("w1:p1"),
        pane("w1:p3", { agent: null }),
        pane("w1:p4", { agentStatus: "blocked" }),
      ]),
    ),
  );

  expect(await delegate("w1:p1", args)).toMatchObject({ sent: false, code });
  expect(sent).toEqual([]);
});

test.each([
  ["no arguments", undefined],
  ["no prompt", { target: "w1:p2" }],
  ["a blank prompt", { target: "w1:p2", prompt: "  \n" }],
  ["no target", { prompt: "go" }],
  ["a target that is not a string", { target: 2, prompt: "go" }],
])("does not send with %s", async (_name, args) => {
  const { delegate, sent } = setup(stateOf(workspace("w1", [pane("w1:p1"), pane("w1:p2")])));

  expect(await delegate("w1:p1", args)).toMatchObject({ sent: false, code: "invalid_arguments" });
  expect(sent).toEqual([]);
});

test("does not send a prompt that is over the size limit once the note is added", async () => {
  const { delegate, sent } = setup(stateOf(workspace("w1", [pane("w1:p1"), pane("w1:p2")])));

  const outcome = await delegate("w1:p1", { target: "w1:p2", prompt: "a".repeat(MAX_TEXT_BYTES) });

  expect(outcome).toMatchObject({ sent: false, code: "too_long" });
  expect(sent).toEqual([]);
});

test("does not send when the state cannot be read", async () => {
  const sent: string[] = [];
  const delegate = createDelegate({
    store: {
      refresh: async () => {
        throw new Error("herdr is down");
      },
    },
    panes: { promptNow: async ({ text }) => void sent.push(text) },
  });

  expect(await delegate("w1:p1", call)).toMatchObject({ sent: false, code: "state_unavailable" });
  expect(sent).toEqual([]);
});

test("a refusal from Herdr is reported as not sent, and a blocked agent as blocked", async () => {
  const state = stateOf(workspace("w1", [pane("w1:p1"), pane("w1:p2")]));

  const refused = setup(state, {
    send: async () => {
      throw new HerdrError("agent_not_ready", "starting");
    },
  });
  expect(await refused.delegate("w1:p1", call)).toMatchObject({ sent: false, code: "rejected" });

  const blocked = setup(state, {
    send: async () => {
      throw new HerdrError("agent_blocked", "waiting");
    },
  });
  expect(await blocked.delegate("w1:p1", call)).toMatchObject({
    sent: false,
    code: "target_blocked",
  });
});

test("a failure that is not Herdr's answer is reported as unknown, with a warning not to resend", async () => {
  const { delegate } = setup(stateOf(workspace("w1", [pane("w1:p1"), pane("w1:p2")])), {
    send: async () => {
      throw new Error("agent.prompt: timed out after 5000ms");
    },
  });

  const outcome = await delegate("w1:p1", call);

  expect(outcome).toMatchObject({ sent: false, code: "unknown_outcome" });
  expect(JSON.stringify(outcome)).toContain("再送しないでください");
});
