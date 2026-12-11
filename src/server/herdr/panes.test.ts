import { expect, test } from "bun:test";
import { HerdrError } from "./socket";
import {
  agentNameForPane,
  createPaneClient,
  exceedsTextLimit,
  isAgentNameForPane,
  isInvalidRequest,
  isPaneNotFound,
  parseProcessInfo,
  restartAgentName,
} from "./panes";

type Call = { method: string; params: unknown; options: unknown };

function recordingCaller(replies: Record<string, unknown> = {}) {
  const calls: Call[] = [];
  const call = async <T>(method: string, params?: unknown, options?: unknown): Promise<T> => {
    calls.push({ method, params, options });
    if (!(method in replies)) return {} as T;
    const reply = replies[method];
    if (reply instanceof Error) throw reply;
    return reply as T;
  };
  return { calls, call };
}

const paneReadReply = {
  type: "pane_read",
  read: {
    pane_id: "w1:p1",
    text: "hello\n",
    truncated: true,
    revision: 12,
    format: "ansi",
    source: "recent",
  },
};

test("read maps the request to pane.read and returns the output", async () => {
  const { calls, call } = recordingCaller({ "pane.read": paneReadReply });
  const client = createPaneClient({ path: "/tmp/test.sock", call });

  const output = await client.read({ paneId: "w1:p1", source: "recent", lines: 40 });

  expect(calls).toEqual([
    {
      method: "pane.read",
      params: { pane_id: "w1:p1", source: "recent", lines: 40, format: "ansi", strip_ansi: false },
      options: { path: "/tmp/test.sock" },
    },
  ]);
  expect(output).toEqual({ paneId: "w1:p1", text: "hello\n", truncated: true, revision: 12 });
});

test("read omits lines when the request does not set one", async () => {
  const { calls, call } = recordingCaller({ "pane.read": paneReadReply });
  const client = createPaneClient({ call });

  await client.read({ paneId: "w1:p1", source: "visible" });

  expect(calls[0]?.params).toEqual({
    pane_id: "w1:p1",
    source: "visible",
    format: "ansi",
    strip_ansi: false,
  });
});

test("read fails when Herdr answers with something else than a pane read", async () => {
  const { call } = recordingCaller({ "pane.read": { type: "ok" } });
  const client = createPaneClient({ call });

  await expect(client.read({ paneId: "w1:p1", source: "recent" })).rejects.toThrow(
    "pane_read.type must be pane_read",
  );
});

test("send sends the text only when submit is false", async () => {
  const { calls, call } = recordingCaller();
  const client = createPaneClient({ call });

  await client.send({ paneId: "w1:p1", text: "hello", submit: false });

  expect(calls.map((call) => call.method)).toEqual(["pane.send_input"]);
  expect(calls[0]?.params).toEqual({ pane_id: "w1:p1", text: "hello" });
});

test("send sends the text and Enter in one request when submit is true", async () => {
  const { calls, call } = recordingCaller();
  const client = createPaneClient({ call });

  await client.send({ paneId: "w1:p1", text: "hello", submit: true });

  expect(calls).toHaveLength(1);
  expect(calls[0]?.params).toEqual({ pane_id: "w1:p1", text: "hello", keys: ["enter"] });
});

test("sendCommand sends the text and a second Enter after the command menu opens", async () => {
  const { calls, call } = recordingCaller();
  const client = createPaneClient({ path: "/tmp/test.sock", call });

  await client.sendCommand({ paneId: "w1:p1", text: "/compact" });

  expect(calls).toEqual([
    {
      method: "pane.send_input",
      params: { pane_id: "w1:p1", text: "/compact", keys: ["enter"] },
      options: { path: "/tmp/test.sock" },
    },
    {
      method: "pane.send_keys",
      params: { pane_id: "w1:p1", keys: ["enter"] },
      options: { path: "/tmp/test.sock" },
    },
  ]);
});

test("send keeps multi-line text as it is and leaves Enter to submit", async () => {
  const { calls, call } = recordingCaller();
  const client = createPaneClient({ call });

  await client.send({ paneId: "w1:p1", text: "line 1\nline 2", submit: false });

  expect(calls[0]?.params).toEqual({ pane_id: "w1:p1", text: "line 1\nline 2" });
});

test("send reports the failure without a second request", async () => {
  const { calls, call } = recordingCaller({
    "pane.send_input": new HerdrError("pane_not_found", "pane w1:p1 not found"),
  });
  const client = createPaneClient({ call });

  await expect(client.send({ paneId: "w1:p1", text: "hello", submit: true })).rejects.toThrow(
    "pane_not_found",
  );
  expect(calls.map((call) => call.method)).toEqual(["pane.send_input"]);
});

test("stop sends Escape to the pane", async () => {
  const { calls, call } = recordingCaller();
  const client = createPaneClient({ path: "/tmp/test.sock", call });

  await client.stop({ paneId: "w1:p1" });

  expect(calls).toEqual([
    {
      method: "pane.send_keys",
      params: { pane_id: "w1:p1", keys: ["esc"] },
      options: { path: "/tmp/test.sock" },
    },
  ]);
});

test("stop sends Escape twice to OpenCode", async () => {
  const { calls, call } = recordingCaller();
  const client = createPaneClient({ path: "/tmp/test.sock", call });

  await client.stop({ paneId: "w1:p1", agent: "opencode" });

  expect(calls).toEqual([
    {
      method: "pane.send_keys",
      params: { pane_id: "w1:p1", keys: ["esc", "esc"] },
      options: { path: "/tmp/test.sock" },
    },
  ]);
});

test("sendKeys sends only the given keys, with no text", async () => {
  const { calls, call } = recordingCaller();
  const client = createPaneClient({ path: "/tmp/test.sock", call });

  await client.sendKeys({ paneId: "w1:p1", keys: ["esc"] });

  expect(calls).toEqual([
    {
      method: "pane.send_keys",
      params: { pane_id: "w1:p1", keys: ["esc"] },
      options: { path: "/tmp/test.sock" },
    },
  ]);
});

test("folder trust confirmation sends Enter without text or other keys", async () => {
  const { calls, call } = recordingCaller();
  await createPaneClient({ path: "/tmp/test.sock", call }).confirmFolderTrust({ paneId: "w1:p1" });
  expect(calls).toEqual([
    {
      method: "pane.send_keys",
      params: { pane_id: "w1:p1", keys: ["enter"] },
      options: { path: "/tmp/test.sock" },
    },
  ]);
});

test("stop reports the failure so the route can map it", async () => {
  const { call } = recordingCaller({
    "pane.send_keys": new HerdrError("pane_not_found", "no pane w1:p9"),
  });
  const client = createPaneClient({ call });

  await expect(client.stop({ paneId: "w1:p9" })).rejects.toThrow("pane_not_found");
});

test("clear asks Herdr to clear the pane screen and scrollback", async () => {
  const { calls, call } = recordingCaller();
  const client = createPaneClient({ path: "/tmp/test.sock", call });

  await client.clear({ paneId: "w1:p1" });

  expect(calls).toEqual([
    { method: "pane.clear", params: { pane_id: "w1:p1" }, options: { path: "/tmp/test.sock" } },
  ]);
});

test("clear reports the failure so the route can map it", async () => {
  const { call } = recordingCaller({
    "pane.clear": new HerdrError("pane_not_found", "no pane w1:p9"),
  });
  const client = createPaneClient({ call });

  await expect(client.clear({ paneId: "w1:p9" })).rejects.toThrow("pane_not_found");
});

test("focus asks Herdr to focus the pane by id", async () => {
  const { calls, call } = recordingCaller();
  const client = createPaneClient({ path: "/tmp/test.sock", call });

  await client.focus({ paneId: "w1:p1" });

  expect(calls).toEqual([
    { method: "agent.focus", params: { target: "w1:p1" }, options: { path: "/tmp/test.sock" } },
  ]);
});

test("focus reports the failure so the route can map it", async () => {
  const { call } = recordingCaller({
    "agent.focus": new HerdrError("agent_not_found", "no agent in w1:p9"),
  });
  const client = createPaneClient({ call });

  await expect(client.focus({ paneId: "w1:p9" })).rejects.toThrow("agent_not_found");
});

test("close asks Herdr to close the pane by id", async () => {
  const { calls, call } = recordingCaller();
  const client = createPaneClient({ path: "/tmp/test.sock", call });

  await client.close({ paneId: "w1:p1" });

  expect(calls).toEqual([
    { method: "pane.close", params: { pane_id: "w1:p1" }, options: { path: "/tmp/test.sock" } },
  ]);
});

test("close reports the failure so the route can map it", async () => {
  const { call } = recordingCaller({
    "pane.close": new HerdrError("pane_not_found", "no pane w1:p9"),
  });
  const client = createPaneClient({ call });

  await expect(client.close({ paneId: "w1:p9" })).rejects.toThrow("pane_not_found");
});

const processInfoReply = {
  type: "pane_process_info",
  process_info: { pane_id: "w1:p1", shell_pid: 100, foreground_process_group_id: 200 },
};

test("exit requests /quit through the guarded agent API only when a parent shell remains", async () => {
  const { calls, call } = recordingCaller({ "pane.process_info": processInfoReply });
  const client = createPaneClient({ path: "/tmp/test.sock", call });

  await client.exit({ paneId: "w1:p1" });

  expect(calls).toEqual([
    {
      method: "pane.process_info",
      params: { pane_id: "w1:p1" },
      options: { path: "/tmp/test.sock" },
    },
    {
      method: "agent.get",
      params: { target: "w1:p1" },
      options: { path: "/tmp/test.sock", timeoutMs: 2_000 },
    },
    {
      method: "agent.prompt",
      params: { target: "w1:p1", text: "/quit" },
      options: { path: "/tmp/test.sock" },
    },
  ]);
});

test.each([
  null,
  {},
  { ...processInfoReply, type: "ok" },
  { ...processInfoReply, process_info: { ...processInfoReply.process_info, pane_id: "w1:p2" } },
  { ...processInfoReply, process_info: { ...processInfoReply.process_info, shell_pid: null } },
  { ...processInfoReply, process_info: { ...processInfoReply.process_info, shell_pid: 0 } },
  {
    ...processInfoReply,
    process_info: { ...processInfoReply.process_info, foreground_process_group_id: null },
  },
  {
    ...processInfoReply,
    process_info: { ...processInfoReply.process_info, foreground_process_group_id: 100 },
  },
])(
  "exit refuses missing process facts and agents running directly under the PTY: %j",
  async (reply) => {
    const { calls, call } = recordingCaller({ "pane.process_info": reply });
    const client = createPaneClient({ call });

    await expect(client.exit({ paneId: "w1:p1" })).rejects.toThrow("agent_exit_unsafe");
    expect(calls.map((call) => call.method)).toEqual(["pane.process_info"]);
  },
);

test.each(["agent_not_ready", "agent_blocked"])(
  "exit never falls back to pane.close after %s",
  async (code) => {
    const { calls, call } = recordingCaller({
      "pane.process_info": processInfoReply,
      "agent.prompt": new HerdrError(code, "cannot send input"),
    });
    const client = createPaneClient({ call });

    await expect(client.exit({ paneId: "w1:p1" })).rejects.toThrow(code);
    expect(calls.map((call) => call.method)).toEqual([
      "pane.process_info",
      "agent.get",
      "agent.prompt",
    ]);
  },
);

test("exit still prompts when the launch lookup fails", async () => {
  const { calls, call } = recordingCaller({
    "pane.process_info": processInfoReply,
    "agent.get": new HerdrError("agent_not_found", "no agent"),
  });
  const client = createPaneClient({ call });

  await client.exit({ paneId: "w1:p1" });

  expect(calls.map((call) => call.method)).toEqual([
    "pane.process_info",
    "agent.get",
    "agent.prompt",
  ]);
});

test("prompt reconciles the launch and sends the text through the guarded agent API", async () => {
  const { calls, call } = recordingCaller({
    "agent.get": { type: "agent_info", agent: { name: "hwc-w1-p2", agent_status: "idle" } },
  });
  const client = createPaneClient({ path: "/tmp/test.sock", call });

  await client.prompt({ paneId: "w1:p2", text: "[引継ぎ]\n続けて", expectName: "hwc-w1-p2" });

  expect(calls).toEqual([
    {
      method: "agent.get",
      params: { target: "w1:p2" },
      options: { path: "/tmp/test.sock", timeoutMs: 2_000 },
    },
    {
      method: "agent.prompt",
      params: { target: "hwc-w1-p2", text: "[引継ぎ]\n続けて" },
      options: { path: "/tmp/test.sock", timeoutMs: 8_000 },
    },
  ]);
});

test("promptNow reconciles a pending launch, then sends to the pane once without waiting", async () => {
  const { calls, call } = recordingCaller({
    "agent.get": { type: "agent_info", agent: { name: "hwc-w1-p2", agent_status: "idle" } },
    "agent.prompt": new HerdrError("agent_not_ready", "starting"),
  });
  const client = createPaneClient({ path: "/tmp/test.sock", call });

  await expect(client.promptNow({ paneId: "w1:p2", text: "依頼" })).rejects.toThrow(
    "agent_not_ready",
  );

  expect(calls).toEqual([
    {
      method: "agent.get",
      params: { target: "w1:p2" },
      options: { path: "/tmp/test.sock", timeoutMs: 2_000 },
    },
    {
      method: "agent.prompt",
      params: { target: "w1:p2", text: "依頼" },
      options: { path: "/tmp/test.sock" },
    },
  ]);
});

test("prompt reports a refusal instead of falling back to plain input", async () => {
  const { calls, call } = recordingCaller({
    "agent.get": { type: "agent_info", agent: { name: "hwc-w1-p2", agent_status: "idle" } },
    "agent.prompt": new HerdrError("agent_blocked", "waiting for an answer"),
  });
  const client = createPaneClient({ call });

  await expect(
    client.prompt({ paneId: "w1:p2", text: "続けて", expectName: "hwc-w1-p2" }),
  ).rejects.toThrow("agent_blocked");
  expect(calls.map((call) => call.method)).toEqual(["agent.get", "agent.prompt"]);
});

test("prompt waits for an agent that is still starting and sends the text once", async () => {
  let attempts = 0;
  const calls: Call[] = [];
  const call = async <T>(method: string, params?: unknown, options?: unknown): Promise<T> => {
    calls.push({ method, params, options });
    if (method === "agent.get") {
      return { type: "agent_info", agent: { name: "hwc-w1-p2", agent_status: "unknown" } } as T;
    }
    attempts += 1;
    if (attempts === 1) {
      throw new HerdrError("agent_not_ready", "agent w1:p2 is not an active named agent");
    }
    return {} as T;
  };
  const client = createPaneClient({ call });

  await client.prompt({ paneId: "w1:p2", text: "[引継ぎ]\n続けて", expectName: "hwc-w1-p2" });

  expect(calls.map((call) => call.method)).toEqual([
    "agent.get",
    "agent.prompt",
    "agent.get",
    "agent.prompt",
  ]);
});

test("prompt does not wait while the agent is waiting for an answer", async () => {
  const { calls, call } = recordingCaller({
    "agent.get": { type: "agent_info", agent: { pane_id: "w1:p2", agent_status: "blocked" } },
  });
  const client = createPaneClient({ call });

  await expect(
    client.prompt({ paneId: "w1:p2", text: "続けて", expectName: "hwc-w1-p2" }),
  ).rejects.toThrow("agent_blocked");
  expect(calls.map((call) => call.method)).toEqual(["agent.get"]);
});

test("prompt does not send to a pane that has no agent", async () => {
  const { calls, call } = recordingCaller({
    "agent.get": new HerdrError("agent_not_found", "no agent"),
    "agent.prompt": new HerdrError("agent_not_ready", "not an active named agent"),
  });
  const client = createPaneClient({ call });

  await expect(
    client.prompt({ paneId: "w1:p2", text: "続けて", expectName: "hwc-w1-p2" }),
  ).rejects.toThrow("agent_not_found");
  expect(calls.map((call) => call.method)).toEqual(["agent.get"]);
});

test("prompt keeps checking the agent before sending again", async () => {
  const calls: Call[] = [];
  let lookups = 0;
  let prompts = 0;
  const call = async <T>(method: string, params?: unknown, options?: unknown): Promise<T> => {
    calls.push({ method, params, options });
    if (method === "agent.get") {
      lookups += 1;
      const agent = { name: "hwc-w1-p2", agent_status: "unknown" };
      // 2 回目だけ照会が期限切れになる。不在とは違うので、待ちを打ち切らない。
      if (lookups === 2) throw new Error("socket timeout");
      return { type: "agent_info", agent } as T;
    }
    prompts += 1;
    if (prompts === 1) {
      throw new HerdrError("agent_not_ready", "agent w1:p2 is not an active named agent");
    }
    return { type: "ok" } as T;
  };
  const client = createPaneClient({ call });

  await client.prompt({ paneId: "w1:p2", text: "続けて", expectName: "hwc-w1-p2" });

  // 照会できなかった間は送らない（2 回目の照会の後に送信がない）。
  expect(calls.map((call) => call.method)).toEqual([
    "agent.get",
    "agent.prompt",
    "agent.get",
    "agent.get",
    "agent.prompt",
  ]);
});

test("prompt does not send after the pane got another agent while waiting", async () => {
  let lookups = 0;
  let prompts = 0;
  const call = async <T>(method: string): Promise<T> => {
    if (method === "agent.get") {
      lookups += 1;
      const name = lookups === 1 ? "hwc-w1-p2" : "my-agent";
      return { type: "agent_info", agent: { name, agent_status: "unknown" } } as T;
    }
    prompts += 1;
    throw new HerdrError("agent_not_ready", "agent w1:p2 is not an active named agent");
  };
  const client = createPaneClient({ call });

  await expect(
    client.prompt({ paneId: "w1:p2", text: "続けて", expectName: "hwc-w1-p2" }),
  ).rejects.toThrow("agent_changed");
  expect(prompts).toBe(1);
});

test("prompt does not send to another agent with a valid hwc name", async () => {
  // 名前の形は同じでも、起動したときの名前と違えば別の相手。
  const { calls, call } = recordingCaller({
    "agent.get": { type: "agent_info", agent: { name: "hwc-w1-p2-zz99", agent_status: "idle" } },
  });
  const client = createPaneClient({ call });

  await expect(
    client.prompt({ paneId: "w1:p2", text: "続けて", expectName: "hwc-w1-p2-ab12" }),
  ).rejects.toThrow("agent_changed");
  expect(calls.map((call) => call.method)).toEqual(["agent.get"]);
});

test("prompt caps the caller's wait at the ready wait", async () => {
  let clock = 0;
  let prompts = 0;
  const call = async <T>(method: string): Promise<T> => {
    if (method === "agent.get") {
      clock += 600;
      return { type: "agent_info", agent: { name: "hwc-w1-p2", agent_status: "unknown" } } as T;
    }
    prompts += 1;
    throw new HerdrError("agent_not_ready", "agent w1:p2 is not an active named agent");
  };
  // 呼び出し元が 60 秒を渡しても、待ちは上限の 1 秒を越えない。
  const client = createPaneClient({ call, readyWaitMs: 1_000, now: () => clock });

  await expect(
    client.prompt({ paneId: "w1:p2", text: "続けて", expectName: "hwc-w1-p2", budgetMs: 60_000 }),
  ).rejects.toThrow("agent_not_ready");
  expect(prompts).toBe(1);
});

test("prompt does not send after the wait deadline", async () => {
  let clock = 0;
  let prompts = 0;
  const call = async <T>(method: string): Promise<T> => {
    if (method === "agent.get") {
      // 照会のたびに 600ms 進む。2 回目の照会で 1 秒の期限を越える。
      clock += 600;
      return { type: "agent_info", agent: { name: "hwc-w1-p2", agent_status: "unknown" } } as T;
    }
    prompts += 1;
    throw new HerdrError("agent_not_ready", "agent w1:p2 is not an active named agent");
  };
  const client = createPaneClient({ call, readyWaitMs: 1_000, now: () => clock });

  await expect(
    client.prompt({ paneId: "w1:p2", text: "続けて", expectName: "hwc-w1-p2" }),
  ).rejects.toThrow("agent_not_ready");
  expect(prompts).toBe(1);
});

test("prompt bounds the lookup by the remaining wait", async () => {
  let clock = 0;
  let lookups = 0;
  const calls: Call[] = [];
  const call = async <T>(method: string, params?: unknown, options?: unknown): Promise<T> => {
    calls.push({ method, params, options });
    if (method === "agent.get") {
      lookups += 1;
      if (lookups === 1) {
        clock = 1_000;
        return { type: "agent_info", agent: { name: "hwc-w1-p2", agent_status: "unknown" } } as T;
      }
      throw new HerdrError("agent_not_found", "gone");
    }
    throw new HerdrError("agent_not_ready", "agent w1:p2 is not an active named agent");
  };
  const client = createPaneClient({ call, readyWaitMs: 1_500, now: () => clock });

  await expect(
    client.prompt({ paneId: "w1:p2", text: "続けて", expectName: "hwc-w1-p2" }),
  ).rejects.toThrow("agent_not_ready");

  const timeoutOf = (call: Call) => (call.options as { timeoutMs: number }).timeoutMs;
  const agentCalls = calls.filter((call) => call.method === "agent.get");
  expect(timeoutOf(agentCalls[0]!)).toBe(1_500);
  // 2 回目は、期限の残り（1,500 - 1,000）が照会の期限になる。
  expect(timeoutOf(agentCalls[1]!)).toBe(500);
});

test("createTab asks Herdr to create a tab in the workspace without moving focus", async () => {
  const { calls, call } = recordingCaller({
    "tab.create": {
      type: "tab_created",
      tab: { tab_id: "w1:t2" },
      root_pane: { pane_id: "w1:p2" },
    },
  });
  const client = createPaneClient({ path: "/tmp/test.sock", call });

  const created = await client.createTab({ workspaceId: "w1" });

  expect(calls).toEqual([
    {
      method: "tab.create",
      params: { workspace_id: "w1" },
      options: { path: "/tmp/test.sock" },
    },
  ]);
  expect(created).toEqual({ paneId: "w1:p2" });
});

test("createTab fails when the response has no root pane id", async () => {
  const { call } = recordingCaller({ "tab.create": { type: "tab_created", root_pane: {} } });
  const client = createPaneClient({ call });

  await expect(client.createTab({ workspaceId: "w1" })).rejects.toThrow(
    "tab_created.root_pane.pane_id",
  );
});

test("createTab fails when Herdr answers with something else", async () => {
  const { call } = recordingCaller({ "tab.create": { type: "ok" } });
  const client = createPaneClient({ call });

  await expect(client.createTab({ workspaceId: "w1" })).rejects.toThrow(
    "tab_created.type must be tab_created",
  );
});

test("createTab reports the failure so the route can map it", async () => {
  const { call } = recordingCaller({
    "tab.create": new HerdrError("workspace_not_found", "no workspace"),
  });
  const client = createPaneClient({ call });

  await expect(client.createTab({ workspaceId: "w1" })).rejects.toThrow("workspace_not_found");
});

test("exceedsTextLimit counts the bytes of the text it is given", () => {
  expect(exceedsTextLimit("a".repeat(16_384))).toBe(false);
  expect(exceedsTextLimit("a".repeat(16_385))).toBe(true);
  // 3 バイト文字はバイト数で数える。
  expect(exceedsTextLimit("あ".repeat(5_462))).toBe(true);
});

test("isPaneNotFound tells a missing pane apart from other failures", () => {
  expect(isPaneNotFound(new HerdrError("pane_not_found", "pane w1:p1 not found"))).toBe(true);
  expect(isPaneNotFound(new HerdrError("invalid_params", "bad params"))).toBe(false);
  expect(isPaneNotFound(new Error("pane_not_found"))).toBe(false);
});

test("isInvalidRequest tells a rejected request apart from other failures", () => {
  expect(isInvalidRequest(new HerdrError("invalid_params", "bad params"))).toBe(true);
  expect(isInvalidRequest(new HerdrError("invalid_request", "bad request"))).toBe(true);
  expect(isInvalidRequest(new HerdrError("pane_not_found", "missing"))).toBe(false);
  expect(isInvalidRequest(new Error("invalid_params"))).toBe(false);
});

test("directory reads the requested pane's actual cwd without changing it", async () => {
  const { calls, call } = recordingCaller({
    "pane.get": { type: "pane_info", pane: { pane_id: "w1:p3", cwd: "/project" } },
  });
  const client = createPaneClient({ call });
  expect(await client.directory({ paneId: "w1:p3" })).toBe("/project");
  expect(calls[0]).toEqual({
    method: "pane.get",
    params: { pane_id: "w1:p3" },
    options: { path: undefined },
  });
});

test.each([
  { type: "ok", pane: { pane_id: "w1:p3", cwd: "/project" } },
  { type: "pane_info", pane: { pane_id: "w1:p4", cwd: "/project" } },
  { type: "pane_info", pane: { pane_id: "w1:p3", cwd: "relative" } },
  { type: "pane_info", pane: { pane_id: "w1:p3" } },
])("directory rejects an unknown or mismatched cwd: %j", async (reply) => {
  const { call } = recordingCaller({ "pane.get": reply });
  await expect(createPaneClient({ call }).directory({ paneId: "w1:p3" })).rejects.toThrow();
});

test("agentState reads the status and session of the requested pane straight from Herdr", async () => {
  const { calls, call } = recordingCaller({
    "pane.get": {
      type: "pane_info",
      pane: {
        pane_id: "w1:p3",
        agent_status: "working",
        agent_session: { agent: "opencode", source: "herdr:opencode", kind: "id", value: "ses_1" },
      },
    },
  });

  expect(await createPaneClient({ call }).agentState({ paneId: "w1:p3" })).toEqual({
    status: "working",
    session: { agent: "opencode", source: "herdr:opencode", kind: "id", value: "ses_1" },
  });
  expect(calls[0]?.method).toBe("pane.get");
});

// 読めない状態は idle とみなさない。
test("agentState reads a missing status as unknown and a missing session as none", async () => {
  const { call } = recordingCaller({
    "pane.get": { type: "pane_info", pane: { pane_id: "w1:p3" } },
  });

  expect(await createPaneClient({ call }).agentState({ paneId: "w1:p3" })).toEqual({
    status: "unknown",
    session: null,
  });
});

test.each([
  { type: "ok", pane: { pane_id: "w1:p3", agent_status: "idle" } },
  { type: "pane_info", pane: { pane_id: "w1:p4", agent_status: "idle" } },
])("agentState rejects an answer about another pane: %j", async (reply) => {
  const { call } = recordingCaller({ "pane.get": reply });
  await expect(createPaneClient({ call }).agentState({ paneId: "w1:p3" })).rejects.toThrow();
});

test("startAgent forwards the argument array without a shell command string", async () => {
  const { calls, call } = recordingCaller();
  await createPaneClient({ call }).startAgent({
    paneId: "w1:p3",
    kind: "pi",
    name: "hwc-w1-p3",
    args: ["--model", "example/beam"],
  });
  expect(calls[0]?.params).toEqual({
    pane_id: "w1:p3",
    kind: "pi",
    name: "hwc-w1-p3",
    timeout_ms: 30_000,
    args: ["--model", "example/beam"],
  });
});

test("agentNameForPane makes a name Herdr accepts even for a non-ASCII pane label", () => {
  expect(agentNameForPane("w1:p3")).toBe("hwc-w1-p3");
  expect(agentNameForPane("w1:p3")).toMatch(/^[a-z][a-z0-9_-]{0,31}$/);
  expect(agentNameForPane("w1:p3").length).toBeLessThanOrEqual(32);
});

test("startAgent asks Herdr to start the kind and gives it a longer deadline", async () => {
  const { calls, call } = recordingCaller({ "agent.start": { type: "agent_started" } });
  const client = createPaneClient({ path: "/tmp/test.sock", call });

  await client.startAgent({ paneId: "w1:p3", kind: "claude", name: "実装" });

  expect(calls).toEqual([
    {
      method: "agent.start",
      params: { pane_id: "w1:p3", kind: "claude", name: "実装", timeout_ms: 30_000 },
      options: { path: "/tmp/test.sock", timeoutMs: 35_000 },
    },
  ]);
});

test("startAgent waits for the shell that the split just created", async () => {
  let attempts = 0;
  const call = async <T>(): Promise<T> => {
    attempts += 1;
    if (attempts === 1) throw new HerdrError("agent_pane_busy", "not an available shell");
    return { type: "agent_started" } as T;
  };
  const client = createPaneClient({ call });

  await client.startAgent({ paneId: "w1:p3", kind: "pi", name: "hwc-w1-p3" });

  expect(attempts).toBe(2);
});

test("startAgent reports the failure so the route can keep the pane", async () => {
  const { call } = recordingCaller({
    "agent.start": new HerdrError("agent_spawn_failed", "not installed"),
  });
  const client = createPaneClient({ call });

  await expect(
    client.startAgent({ paneId: "w1:p3", kind: "codex", name: "codex" }),
  ).rejects.toThrow("agent_spawn_failed");
});

test("rename sets the pane label", async () => {
  const { calls, call } = recordingCaller({ "pane.rename": { type: "ok" } });
  const client = createPaneClient({ path: "/tmp/test.sock", call });

  await client.rename({ paneId: "w1:p3", label: "実装" });

  expect(calls).toEqual([
    {
      method: "pane.rename",
      params: { pane_id: "w1:p3", label: "実装" },
      options: { path: "/tmp/test.sock" },
    },
  ]);
});

test("rename with a null label removes the pane label", async () => {
  const { calls, call } = recordingCaller({ "pane.rename": { type: "ok" } });
  const client = createPaneClient({ path: "/tmp/test.sock", call });

  await client.rename({ paneId: "w1:p3", label: null });

  expect(calls).toEqual([
    {
      method: "pane.rename",
      params: { pane_id: "w1:p3", label: null },
      options: { path: "/tmp/test.sock" },
    },
  ]);
});

test("interrupt sends Ctrl+C to the foreground process", async () => {
  const { calls, call } = recordingCaller();
  await createPaneClient({ path: "/tmp/test.sock", call }).interrupt({ paneId: "w1:p2" });

  expect(calls).toEqual([
    {
      method: "pane.send_keys",
      params: { pane_id: "w1:p2", keys: ["C-c"] },
      options: { path: "/tmp/test.sock" },
    },
  ]);
});

test("process reads the pane and reports the deepest command", async () => {
  const { calls, call } = recordingCaller({
    "pane.process_info": {
      type: "pane_process_info",
      process_info: {
        pane_id: "w1:p2",
        shell_pid: 100,
        foreground_process_group_id: 300,
        foreground_processes: [
          { pid: 300, name: "bun", cmdline: "bun run dev" },
          { pid: 301, name: "bun", cmdline: "bun --watch src/server.ts" },
        ],
      },
    },
  });
  const client = createPaneClient({ path: "/tmp/test.sock", call });

  expect(await client.process({ paneId: "w1:p2" })).toEqual({
    running: true,
    command: "bun --watch src/server.ts",
    ports: [],
  });
  expect(calls).toEqual([
    {
      method: "pane.process_info",
      params: { pane_id: "w1:p2" },
      options: { path: "/tmp/test.sock" },
    },
  ]);
});

test("a pane whose foreground group is the shell is idle", () => {
  expect(
    parseProcessInfo(
      {
        type: "pane_process_info",
        process_info: {
          pane_id: "w1:p2",
          shell_pid: 100,
          foreground_process_group_id: 100,
          foreground_processes: [{ pid: 100, name: "bash", cmdline: "/bin/bash" }],
        },
      },
      "w1:p2",
    ),
  ).toEqual({ process: { running: false, command: null, ports: [] }, pids: [] });
});

test("a foreground group without a readable command still counts as running", () => {
  expect(
    parseProcessInfo(
      {
        type: "pane_process_info",
        process_info: {
          pane_id: "w1:p2",
          shell_pid: 100,
          foreground_process_group_id: 300,
          foreground_processes: [],
        },
      },
      "w1:p2",
    ),
  ).toEqual({ process: { running: true, command: null, ports: [] }, pids: [] });
});

test("process info for another pane or a malformed reply is ignored", () => {
  const reply = (paneId: string) => ({
    type: "pane_process_info",
    process_info: {
      pane_id: paneId,
      shell_pid: 100,
      foreground_process_group_id: 300,
      foreground_processes: [{ pid: 300, name: "bun", cmdline: "bun run dev" }],
    },
  });

  const idle = { process: { running: false, command: null, ports: [] }, pids: [] };
  expect(parseProcessInfo(reply("w1:p3"), "w1:p2")).toEqual(idle);
  expect(parseProcessInfo({ type: "pane_read" }, "w1:p2")).toEqual(idle);
  expect(parseProcessInfo(null, "w1:p2")).toEqual(idle);
});

test("a long command line is cut before it reaches the tab", () => {
  const command = `bun ${"x".repeat(400)}`;
  const parsed = parseProcessInfo(
    {
      type: "pane_process_info",
      process_info: {
        pane_id: "w1:p2",
        shell_pid: 100,
        foreground_process_group_id: 300,
        foreground_processes: [{ pid: 300, name: "bun", cmdline: command }],
      },
    },
    "w1:p2",
  );

  expect(parsed.process.command).toHaveLength(200);
});

test("restartAgentName stays within the 32 characters Herdr accepts", () => {
  const name = restartAgentName("w80:p50", 0);
  expect(name).toMatch(/^[a-z0-9_-]{1,32}$/);
  expect(name.length).toBeLessThanOrEqual(32);
  // 同じペインで起動し直しても、前回と同じ名前にならない。
  expect(restartAgentName("w80:p50", 1)).not.toBe(name);
});

test("isAgentNameForPane accepts only the names hwc derives from that pane", () => {
  expect(isAgentNameForPane("w1:p3", agentNameForPane("w1:p3"))).toBe(true);
  // 起動し直した名前（接尾辞付き）も、長い id で切り詰めた名前も同じペインのもの。
  expect(isAgentNameForPane("w1:p3", restartAgentName("w1:p3"))).toBe(true);
  expect(isAgentNameForPane("w80:p50", restartAgentName("w80:p50"))).toBe(true);
  expect(isAgentNameForPane("w1234567890abcdef:p1", restartAgentName("w1234567890abcdef:p1"))).toBe(
    true,
  );
  // 番号の前方一致で、別のペインの名前を拾わない。
  expect(isAgentNameForPane("w1:p3", agentNameForPane("w1:p30"))).toBe(false);
  expect(isAgentNameForPane("w1:p3", restartAgentName("w1:p30"))).toBe(false);
  // hwc の外の道具が付けた名前や、名前の無いエージェントは hwc の起動ではない。同じ接頭辞でも、
  // 起動し直しの接尾辞（小文字英数字 4 文字）の形でなければ拾わない。
  expect(isAgentNameForPane("w1:p3", "hwc-w1-p3-review")).toBe(false);
  expect(isAgentNameForPane("w1:p3", "hwc-w1-p3-ab-c")).toBe(false);
  expect(isAgentNameForPane("w1:p3", "hwc-w1-p3-ABCD")).toBe(false);
  expect(isAgentNameForPane("w1:p3", "hwc-w1-p3-ab12")).toBe(true);
  expect(isAgentNameForPane("w1:p3", "hwc-pr-review")).toBe(false);
  expect(isAgentNameForPane("w1:p3", "codex")).toBe(false);
  expect(isAgentNameForPane("w1:p3", null)).toBe(false);
  expect(isAgentNameForPane("w1:p3", undefined)).toBe(false);
});

test("startAgent does not wait for a shell that is running a foreground command", async () => {
  let attempts = 0;
  const call = async <T>(): Promise<T> => {
    attempts += 1;
    throw new HerdrError("agent_pane_busy", "foreground command is running");
  };
  const client = createPaneClient({ call });

  await expect(
    client.startAgent({
      paneId: "w1:p1",
      kind: "pi",
      name: "hwc-w1-p1-0000",
      waitForShell: false,
    }),
  ).rejects.toThrow("agent_pane_busy");
  expect(attempts).toBe(1);
});
