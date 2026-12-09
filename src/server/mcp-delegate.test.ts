import { expect, test } from "bun:test";
import { MAX_TEXT_BYTES } from "./herdr/panes";
import { HerdrError } from "./herdr/socket";
import type { AppState, PaneState, WorkspaceState } from "./herdr/state";
import { state as baseState } from "./app.test-helpers";
import {
  delegateReplyText,
  delegateText,
  type ReplyGuide,
  TOOL_REPLY_GUIDE,
} from "../shared/delegate-message";
import { createDelegate, createDelegateReply } from "./mcp-delegate";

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

// 送ったものと、送った回数を記録する。dialog は、確認ダイアログが出ているかの判定。
function setup(
  state: AppState,
  options: {
    send?: (paneId: string, text: string) => Promise<void>;
    dialog?: (pane: PaneState) => Promise<boolean>;
    guide?: (pane: PaneState) => Promise<ReplyGuide | null>;
  } = {},
) {
  const sent: Array<{ paneId: string; text: string }> = [];
  const looked: string[] = [];
  let refreshes = 0;
  const deps = {
    store: {
      chatSource: () => null,
      refresh: async () => {
        refreshes += 1;
        return state;
      },
    },
    panes: {
      promptNow: async ({ paneId, text }: { paneId: string; text: string }) => {
        sent.push({ paneId, text });
        await options.send?.(paneId, text);
      },
    },
    dialogs: {
      shown: async (pane: PaneState) => {
        looked.push(pane.id);
        return (await options.dialog?.(pane)) ?? false;
      },
    },
  };
  const replyGuide = options.guide ?? (async () => TOOL_REPLY_GUIDE);
  return {
    delegate: createDelegate({ ...deps, replyGuide }),
    delegateReply: createDelegateReply(deps),
    sent,
    looked,
    refreshes: () => refreshes,
  };
}

const call = { target: "w1:p2", prompt: "テストを直して" };

test("sends the prompt once to another pane in the same workspace, after the fixed note", async () => {
  const { delegate, sent } = setup(
    stateOf(workspace("w1", [pane("w1:p1"), pane("w1:p2", { agent: "pi" })])),
  );

  const { outcome } = await delegate("w1:p1", call);

  expect(outcome).toEqual({
    sent: true,
    target: "w1:p2",
    agent: "pi",
    status: "idle",
    reply: "asked",
  });
  expect(sent).toEqual([
    { paneId: "w1:p2", text: delegateText("w1:p1", "テストを直して", TOOL_REPLY_GUIDE) },
  ]);
  expect(sent[0]!.text.startsWith("[hwc:delegate from=w1:p1] ")).toBe(true);
  expect(sent[0]!.text.endsWith("\n\nテストを直して")).toBe(true);
});

test("asks the other agent to send the result back by default, in the note above the blank line", async () => {
  const { delegate, sent } = setup(stateOf(workspace("w1", [pane("w1:p1"), pane("w1:p2")])));

  await delegate("w1:p1", call);
  await delegate("w1:p1", { ...call, reply: true });

  expect(sent).toHaveLength(2);
  for (const { text } of sent) {
    const note = text.slice(0, text.indexOf("\n\n"));
    // サーバー名・ツール名・返却先のペイン ID が、モデルの目に入る位置にある。
    expect(note).toContain("hwc");
    expect(note).toContain("delegate_reply");
    expect(note).toContain("w1:p1");
    expect(text.endsWith("\n\nテストを直して")).toBe(true);
  }
});

test("with reply false it is a one-way note that asks for nothing back", async () => {
  const { delegate, sent } = setup(stateOf(workspace("w1", [pane("w1:p1"), pane("w1:p2")])));

  await delegate("w1:p1", { ...call, reply: false });

  expect(sent[0]!.text).toBe(delegateText("w1:p1", "テストを直して", null));
  expect(sent[0]!.text).not.toContain("delegate_reply");
  expect(sent[0]!.text.startsWith("[hwc:delegate from=w1:p1] ")).toBe(true);
});

test("with reply false it neither looks up the return route nor reports a reply state", async () => {
  const asked: string[] = [];
  const { delegate } = setup(stateOf(workspace("w1", [pane("w1:p1"), pane("w1:p2")])), {
    guide: async (target) => {
      asked.push(target.id);
      return null;
    },
  });

  const { outcome } = await delegate("w1:p1", { ...call, reply: false });

  expect(asked).toEqual([]);
  expect(outcome).toEqual({ sent: true, target: "w1:p2", agent: "claude", status: "idle" });
});

test("asks the target's agent and pane for its return route, and words the note for that route", async () => {
  const asked: Array<[string | null, string]> = [];
  const shell: ReplyGuide = { kind: "shell", command: "bun /state/reply.mjs w1:p2" };
  const { delegate, sent } = setup(
    stateOf(workspace("w1", [pane("w1:p1"), pane("w1:p2", { agent: "opencode" })])),
    {
      guide: async (target) => {
        asked.push([target.agent, target.id]);
        return shell;
      },
    },
  );

  const { outcome } = await delegate("w1:p1", call);

  expect(asked).toEqual([["opencode", "w1:p2"]]);
  expect(outcome).toMatchObject({ sent: true, reply: "asked" });
  expect(sent[0]!.text).toBe(delegateText("w1:p1", "テストを直して", shell));
  // 返却先は、依頼の送り元（w1:p1）。コマンドが名乗るのは、返す側（w1:p2）。
  const note = sent[0]!.text.slice(0, sent[0]!.text.indexOf("\n\n"));
  expect(note).toContain("bun /state/reply.mjs w1:p2 w1:p1 completed");
  expect(note).toContain("HWC_REPLY");
  expect(note).not.toContain("\n");
});

test("a target with no return route still gets the prompt, with no promise of a reply and a note saying so", async () => {
  const { delegate, sent } = setup(
    stateOf(workspace("w1", [pane("w1:p1"), pane("w1:p2", { agent: "codex" })])),
    { guide: async () => null },
  );

  const { outcome } = await delegate("w1:p1", call);

  expect(outcome).toMatchObject({ sent: true, agent: "codex", reply: "unavailable" });
  expect("note" in outcome && outcome.note).toContain("返却は頼んでいません");
  expect(sent[0]!.text).toBe(delegateText("w1:p1", "テストを直して", null));
  expect(sent[0]!.text).not.toContain("delegate_reply");
});

test.each([
  ["Codex", { agent: "codex" }],
  ["OpenCode", { agent: "opencode" }],
  ["an agent that Herdr has not reported yet", { agent: null }],
] as const)("does not delegate from %s, and sends nothing", async (_name, patch) => {
  const { delegate, sent, looked } = setup(
    stateOf(workspace("w1", [pane("w1:p1", patch), pane("w1:p2")])),
  );

  const { outcome, pane: recorded } = await delegate("w1:p1", call);

  expect(outcome).toMatchObject({ sent: false, code: "unsupported_agent" });
  expect("message" in outcome && outcome.message).toContain("Claude / Antigravity / Pi");
  // 呼び出し元は特定できているので、記録には残す。
  expect(recorded).toBe("w1:p1");
  expect(sent).toEqual([]);
  expect(looked).toEqual([]);
});

test.each(["claude", "agy", "pi"])("delegates from %s", async (agent) => {
  const { delegate, sent } = setup(
    stateOf(workspace("w1", [pane("w1:p1", { agent }), pane("w1:p2")])),
  );

  expect((await delegate("w1:p1", call)).outcome).toMatchObject({ sent: true });
  expect(sent).toHaveLength(1);
});

test.each(["/quit", "!rm -rf /", "# note"])(
  "a prompt that starts with %j is not at the start of what the other agent receives",
  async (prompt) => {
    const { delegate, sent } = setup(stateOf(workspace("w1", [pane("w1:p1"), pane("w1:p2")])));

    await delegate("w1:p1", { target: "w1:p2", prompt });

    expect(sent[0]!.text.startsWith("[hwc:delegate ")).toBe(true);
    expect(sent[0]!.text.endsWith(`\n\n${prompt}`)).toBe(true);
  },
);

test("sends to an agent that is working, and reports that status", async () => {
  const { delegate, sent } = setup(
    stateOf(workspace("w1", [pane("w1:p1"), pane("w1:p2", { agentStatus: "working" })])),
  );

  expect((await delegate("w1:p1", call)).outcome).toMatchObject({ sent: true, status: "working" });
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

  expect((await delegate("w1:p1", { target: "w2:p1", prompt: "go" })).outcome).toMatchObject({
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

  expect((await delegate("w1:p1", { target: "w2:p1", prompt: "go" })).outcome).toMatchObject({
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

  expect((await delegate(caller, call)).outcome).toMatchObject({
    sent: false,
    code: "caller_unknown",
  });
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

  expect((await delegate("w1:p1", args)).outcome).toMatchObject({ sent: false, code });
  expect(sent).toEqual([]);
});

test.each([
  ["no arguments", undefined],
  ["no prompt", { target: "w1:p2" }],
  ["a blank prompt", { target: "w1:p2", prompt: "  \n" }],
  ["no target", { prompt: "go" }],
  ["a target that is not a string", { target: 2, prompt: "go" }],
  ["a reply that is the string false", { target: "w1:p2", prompt: "go", reply: "false" }],
  ["a reply that is null", { target: "w1:p2", prompt: "go", reply: null }],
  ["a reply that is a number", { target: "w1:p2", prompt: "go", reply: 0 }],
])("does not send with %s", async (_name, args) => {
  const { delegate, sent } = setup(stateOf(workspace("w1", [pane("w1:p1"), pane("w1:p2")])));

  expect((await delegate("w1:p1", args)).outcome).toMatchObject({
    sent: false,
    code: "invalid_arguments",
  });
  expect(sent).toEqual([]);
});

test("does not send a prompt that is over the size limit once the note is added", async () => {
  const { delegate, sent } = setup(stateOf(workspace("w1", [pane("w1:p1"), pane("w1:p2")])));

  const { outcome } = await delegate("w1:p1", {
    target: "w1:p2",
    prompt: "a".repeat(MAX_TEXT_BYTES),
  });

  expect(outcome).toMatchObject({ sent: false, code: "too_long" });
  expect(sent).toEqual([]);
});

test("does not send when the state cannot be read", async () => {
  const sent: string[] = [];
  const delegate = createDelegate({
    store: {
      chatSource: () => null,
      refresh: async () => {
        throw new Error("herdr is down");
      },
    },
    panes: { promptNow: async ({ text }) => void sent.push(text) },
    dialogs: { shown: async () => false },
    replyGuide: async () => TOOL_REPLY_GUIDE,
  });

  expect((await delegate("w1:p1", call)).outcome).toMatchObject({
    sent: false,
    code: "state_unavailable",
  });
  expect(sent).toEqual([]);
});

test("a refusal from Herdr is reported as not sent, and a blocked agent as blocked", async () => {
  const state = stateOf(workspace("w1", [pane("w1:p1"), pane("w1:p2")]));

  const refused = setup(state, {
    send: async () => {
      throw new HerdrError("agent_not_ready", "starting");
    },
  });
  expect((await refused.delegate("w1:p1", call)).outcome).toMatchObject({
    sent: false,
    code: "rejected",
  });

  const blocked = setup(state, {
    send: async () => {
      throw new HerdrError("agent_blocked", "waiting");
    },
  });
  expect((await blocked.delegate("w1:p1", call)).outcome).toMatchObject({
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

  const { outcome } = await delegate("w1:p1", call);

  expect(outcome).toMatchObject({ sent: false, code: "unknown_outcome" });
  expect(JSON.stringify(outcome)).toContain("再送しないでください");
});

// 返却は、辺の検証と送信を delegate と同じ経路で行う。本文と引数だけが違う。
const back = { target: "w1:p1", status: "completed", body: "直しました" };

test("returns a result to the pane that delegated, after the fixed note", async () => {
  const { delegateReply, sent } = setup(
    stateOf(workspace("w1", [pane("w1:p1"), pane("w1:p2", { agent: "pi" })])),
  );

  const { outcome } = await delegateReply("w1:p2", back);

  expect(outcome).toEqual({ sent: true, target: "w1:p1", agent: "claude", status: "idle" });
  expect(sent).toEqual([
    { paneId: "w1:p1", text: delegateReplyText("w1:p2", "completed", "直しました") },
  ]);
  expect(sent[0]!.text.startsWith("[hwc:delegate_reply from=w1:p2 status=completed] ")).toBe(true);
  expect(sent[0]!.text.endsWith("\n\n直しました")).toBe(true);
});

test.each(["codex", "opencode"])(
  "accepts a return from a %s pane, which cannot delegate",
  async (agent) => {
    const { delegateReply, delegate, sent } = setup(
      stateOf(workspace("w1", [pane("w1:p1"), pane("w1:p2", { agent })])),
    );

    expect((await delegateReply("w1:p2", back)).outcome).toEqual({
      sent: true,
      target: "w1:p1",
      agent: "claude",
      status: "idle",
    });
    expect(sent).toEqual([
      { paneId: "w1:p1", text: delegateReplyText("w1:p2", "completed", "直しました") },
    ]);
    // 同じペインからの委譲は断る。返却の許可を、委譲の許可に広げない。
    expect((await delegate("w1:p2", { target: "w1:p1", prompt: "go" })).outcome).toMatchObject({
      sent: false,
      code: "unsupported_agent",
    });
  },
);

test.each(["completed", "blocked"])("carries the status %s in the note", async (status) => {
  const { delegateReply, sent } = setup(stateOf(workspace("w1", [pane("w1:p1"), pane("w1:p2")])));

  await delegateReply("w1:p2", { ...back, status });

  expect(sent[0]!.text.startsWith(`[hwc:delegate_reply from=w1:p2 status=${status}] `)).toBe(true);
});

test.each(["/quit", "!rm -rf /", "# note"])(
  "a result that starts with %j is not at the start of what the parent receives",
  async (body) => {
    const { delegateReply, sent } = setup(stateOf(workspace("w1", [pane("w1:p1"), pane("w1:p2")])));

    await delegateReply("w1:p2", { ...back, body });

    expect(sent[0]!.text.startsWith("[hwc:delegate_reply ")).toBe(true);
    expect(sent[0]!.text.endsWith(`\n\n${body}`)).toBe(true);
  },
);

test("returns to a parent that is working, and does not remember who delegated", async () => {
  const { delegateReply, sent, refreshes } = setup(
    stateOf(workspace("w1", [pane("w1:p1", { agentStatus: "working" }), pane("w1:p2")])),
  );

  expect((await delegateReply("w1:p2", back)).outcome).toMatchObject({
    sent: true,
    status: "working",
  });
  expect(sent).toHaveLength(1);
  expect(refreshes()).toBe(1);
});

test.each([
  ["from the main checkout to a linked worktree", HOST, LINKED, true],
  ["from a linked worktree to the main checkout", LINKED, HOST, true],
  ["between sibling linked worktrees", LINKED, LINKED, false],
  ["to another repository", HOST, { repoRoot: "/other", linked: true }, false],
  ["to a workspace that is not a worktree", HOST, null, false],
])("a result goes %s only where delegating would", async (_name, child, parent, allowed) => {
  const { delegateReply, sent } = setup(
    stateOf(workspace("w1", [pane("w1:p1")], child), workspace("w2", [pane("w2:p1")], parent)),
  );

  const { outcome } = await delegateReply("w1:p1", { ...back, target: "w2:p1" });

  expect(outcome).toMatchObject(allowed ? { sent: true } : { sent: false, code: "edge_denied" });
  expect(sent).toHaveLength(allowed ? 1 : 0);
});

test.each([
  ["a caller that was not sent", null, back, "caller_unknown"],
  ["itself", "w1:p2", { ...back, target: "w1:p2" }, "self_target"],
  ["a pane that does not exist", "w1:p2", { ...back, target: "w1:p9" }, "pane_not_found"],
  ["a pane with no agent", "w1:p2", { ...back, target: "w1:p3" }, "no_agent"],
  ["a parent that waits for an answer", "w1:p2", { ...back, target: "w1:p4" }, "target_blocked"],
])("does not return to %s", async (_name, caller, args, code) => {
  const { delegateReply, sent } = setup(
    stateOf(
      workspace("w1", [
        pane("w1:p1"),
        pane("w1:p2"),
        pane("w1:p3", { agent: null }),
        pane("w1:p4", { agentStatus: "blocked" }),
      ]),
    ),
  );

  expect((await delegateReply(caller, args)).outcome).toMatchObject({ sent: false, code });
  expect(sent).toEqual([]);
});

test.each([
  ["no arguments", undefined],
  ["no target", { status: "completed", body: "x" }],
  ["a target that is not a string", { target: 2, status: "completed", body: "x" }],
  ["no body", { target: "w1:p1", status: "completed" }],
  ["a blank body", { target: "w1:p1", status: "completed", body: " \n" }],
  ["no status", { target: "w1:p1", body: "x" }],
  [
    "a status that is neither completed nor blocked",
    { target: "w1:p1", status: "done", body: "x" },
  ],
  ["a status in the wrong case", { target: "w1:p1", status: "Completed", body: "x" }],
])("does not return with %s", async (_name, args) => {
  const { delegateReply, sent } = setup(stateOf(workspace("w1", [pane("w1:p1"), pane("w1:p2")])));

  expect((await delegateReply("w1:p2", args)).outcome).toMatchObject({
    sent: false,
    code: "invalid_arguments",
  });
  expect(sent).toEqual([]);
});

test("does not return a body that is over the size limit once the note is added", async () => {
  const { delegateReply, sent } = setup(stateOf(workspace("w1", [pane("w1:p1"), pane("w1:p2")])));

  const { outcome } = await delegateReply("w1:p2", { ...back, body: "a".repeat(MAX_TEXT_BYTES) });

  expect(outcome).toMatchObject({ sent: false, code: "too_long" });
  expect(sent).toEqual([]);
});

test("a refusal from Herdr is not sent, and a failure that is not Herdr's answer is unknown", async () => {
  const state = stateOf(workspace("w1", [pane("w1:p1"), pane("w1:p2")]));

  const refused = setup(state, {
    send: async () => {
      throw new HerdrError("agent_not_ready", "starting");
    },
  });
  expect((await refused.delegateReply("w1:p2", back)).outcome).toMatchObject({
    sent: false,
    code: "rejected",
  });

  const lost = setup(state, {
    send: async () => {
      throw new Error("agent.prompt: timed out after 5000ms");
    },
  });
  const { outcome } = await lost.delegateReply("w1:p2", back);
  expect(outcome).toMatchObject({ sent: false, code: "unknown_outcome" });
  expect(JSON.stringify(outcome)).toContain("再送しないでください");
});

// Herdr は信頼確認を blocked にしない。idle のまま止まる相手に本文を送ると、Enter が確認を確定させる。
// 3 つ目は、送り先のペイン。返却は子（w1:p2）から親（w1:p1）へ送る。
const SEND_BOTH = [
  ["delegate", (client: ReturnType<typeof setup>) => client.delegate("w1:p1", call), "w1:p2"],
  [
    "delegate_reply",
    (client: ReturnType<typeof setup>) => client.delegateReply("w1:p2", back),
    "w1:p1",
  ],
] as const;

test.each(SEND_BOTH)(
  "%s does not send to an agent that shows a confirmation dialog, though Herdr says it is idle",
  async (_name, send) => {
    const client = setup(stateOf(workspace("w1", [pane("w1:p1"), pane("w1:p2")])), {
      dialog: async () => true,
    });

    const { outcome } = await send(client);

    expect(outcome).toMatchObject({ sent: false, code: "target_blocked" });
    expect(JSON.stringify(outcome)).toContain("確認ダイアログ");
    expect(client.sent).toEqual([]);
  },
);

test.each(SEND_BOTH)(
  "%s looks at the target's screen once, just before it sends, and sends when no dialog shows",
  async (_name, send, target) => {
    const client = setup(stateOf(workspace("w1", [pane("w1:p1"), pane("w1:p2")])));

    expect((await send(client)).outcome).toMatchObject({ sent: true, target });

    expect(client.looked).toEqual([target]);
    expect(client.sent).toHaveLength(1);
  },
);

test.each(SEND_BOTH)(
  "%s does not send when it cannot tell whether a dialog shows",
  async (_name, send) => {
    const client = setup(stateOf(workspace("w1", [pane("w1:p1"), pane("w1:p2")])), {
      dialog: async () => {
        throw new Error("pane.read: timed out");
      },
    });

    const { outcome } = await send(client);

    expect(outcome).toMatchObject({ sent: false, code: "state_unavailable" });
    expect(JSON.stringify(outcome)).toContain("確認ダイアログの有無を確かめられなかった");
    expect(client.sent).toEqual([]);
  },
);

test("does not read the screen of a pane it has already refused", async () => {
  const client = setup(
    stateOf(
      workspace("w1", [pane("w1:p1"), pane("w1:p3", { agent: null })]),
      workspace("w2", [pane("w2:p1")]),
    ),
    { dialog: async () => true },
  );

  await client.delegate("w1:p1", { target: "w1:p3", prompt: "go" });
  await client.delegate("w1:p1", { target: "w2:p1", prompt: "go" });
  await client.delegate("w1:p1", { target: "w1:p1", prompt: "go" });
  await client.delegate("w1:p1", { target: "w1:p2", prompt: "a".repeat(MAX_TEXT_BYTES) });

  expect(client.looked).toEqual([]);
});
