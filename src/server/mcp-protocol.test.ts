import { expect, test } from "bun:test";
import type { McpCallEntry } from "../shared/mcp";
import type { McpCaller } from "./mcp-caller";
import type { DelegateOutcome } from "./mcp-delegate";
import type { LaunchOutcome } from "./mcp-launch";
import { handleMcpMessage as handle, type McpContext } from "./mcp-protocol";

const sentOutcome: DelegateOutcome = {
  sent: true,
  target: "w1:p2",
  agent: "claude",
  status: "idle",
};

const launchedOutcome: LaunchOutcome = {
  launched: true,
  target: "w1:p3",
  agent: "claude",
  role: "レビュー",
  model: null,
  effort: null,
};

const catalog = { roles: [{ name: "実装", hint: "" }], fallback: "role を省く" };

// ツールの中身は mcp-delegate.test.ts と mcp-launch.test.ts が見る。ここでは、呼び出し元と引数が渡ることだけを見る。
function handleMcpMessage(message: unknown, context: Partial<McpContext> = {}) {
  return handle(message, {
    paneHeader: "w1:p1",
    delegate: async () => ({ outcome: sentOutcome, pane: "w1:p1" }),
    delegateReply: async () => ({ outcome: sentOutcome, pane: "w1:p1" }),
    launchAgent: async () => ({ outcome: launchedOutcome, pane: "w1:p1" }),
    listRoles: async () => catalog,
    calls: { append: () => {} },
    ...context,
  });
}

function request(method: string, params?: unknown, id: unknown = 1) {
  return { jsonrpc: "2.0", id, method, ...(params === undefined ? {} : { params }) };
}

test("initialize answers with the version the client asked for, and the tools capability", async () => {
  const response = await handleMcpMessage(request("initialize", { protocolVersion: "2025-03-26" }));

  expect(response).toEqual({
    jsonrpc: "2.0",
    id: 1,
    result: {
      protocolVersion: "2025-03-26",
      capabilities: { tools: { listChanged: false } },
      serverInfo: { name: "hwc", version: "0.0.0" },
    },
  });
});

test.each([{ protocolVersion: "1999-01-01" }, { protocolVersion: 3 }, {}, undefined])(
  "initialize falls back to the newest version it knows for %j",
  async (params) => {
    const response = await handleMcpMessage(request("initialize", params));

    expect(response).toMatchObject({ result: { protocolVersion: "2025-11-25" } });
  },
);

test("the reply carries the id of the request, whether it is a number or a string", async () => {
  expect(await handleMcpMessage(request("ping", undefined, 7))).toEqual({
    jsonrpc: "2.0",
    id: 7,
    result: {},
  });
  expect(await handleMcpMessage(request("ping", undefined, "abc"))).toMatchObject({ id: "abc" });
});

test("tools/list offers delegate, delegate_reply, launch_agent and list_roles, each with the arguments it needs", async () => {
  const response = await handleMcpMessage(request("tools/list"));

  expect(response).toMatchObject({
    id: 1,
    result: {
      tools: [
        {
          name: "delegate",
          inputSchema: {
            required: ["target", "prompt"],
            properties: { reply: { type: "boolean" } },
          },
        },
        {
          name: "delegate_reply",
          inputSchema: {
            required: ["target", "status", "body"],
            properties: { status: { enum: ["completed", "blocked"] } },
          },
        },
        {
          name: "launch_agent",
          inputSchema: { properties: { role: { type: "string" }, name: { type: "string" } } },
        },
        { name: "list_roles", inputSchema: { properties: {} } },
      ],
    },
  });
});

test("launch_agent requires nothing, and takes a role but no model or effort", async () => {
  const response = await handleMcpMessage(request("tools/list"));
  const launch = (
    response as {
      result: { tools: Array<{ name: string; inputSchema: Record<string, unknown> }> };
    }
  ).result.tools.find((tool) => tool.name === "launch_agent")!;

  expect(launch.inputSchema.required).toBeUndefined();
  expect(Object.keys(launch.inputSchema.properties as object)).toEqual(["role", "name"]);
});

test("tools/call delegate hands the caller and the arguments to the delegation", async () => {
  const calls: Array<{ caller: McpCaller; args: unknown }> = [];
  const response = await handleMcpMessage(
    request("tools/call", { name: "delegate", arguments: { target: "w1:p2", prompt: "do it" } }),
    {
      paneHeader: "w1:p1",
      delegate: async (caller, args) => {
        calls.push({ caller, args });
        return { outcome: sentOutcome, pane: "w1:p1" };
      },
    },
  );

  expect(calls).toEqual([{ caller: "w1:p1", args: { target: "w1:p2", prompt: "do it" } }]);
  expect(response).toEqual({
    jsonrpc: "2.0",
    id: 1,
    result: { content: [{ type: "text", text: JSON.stringify(sentOutcome) }] },
  });
});

test("tools/call delegate_reply hands the caller and the arguments to the return, not to the delegation", async () => {
  const calls: Array<{ caller: McpCaller; args: unknown }> = [];
  const args = { target: "w1:p1", status: "completed", body: "done" };
  const response = await handleMcpMessage(
    request("tools/call", { name: "delegate_reply", arguments: args }),
    {
      paneHeader: "w1:p2",
      delegate: async () => {
        throw new Error("must not be called");
      },
      delegateReply: async (caller, received) => {
        calls.push({ caller, args: received });
        return { outcome: sentOutcome, pane: "w1:p2" };
      },
    },
  );

  expect(calls).toEqual([{ caller: "w1:p2", args }]);
  expect(response).toMatchObject({ id: 1, result: { content: [{ type: "text" }] } });
});

test("tools/call launch_agent hands the caller and the arguments to the launch, not to the delegation", async () => {
  const calls: Array<{ caller: McpCaller; args: unknown }> = [];
  const response = await handleMcpMessage(
    request("tools/call", { name: "launch_agent", arguments: { name: "review" } }),
    {
      paneHeader: "w1:p1",
      delegate: async () => {
        throw new Error("must not be called");
      },
      launchAgent: async (caller, args) => {
        calls.push({ caller, args });
        return { outcome: launchedOutcome, pane: "w1:p1" };
      },
    },
  );

  expect(calls).toEqual([{ caller: "w1:p1", args: { name: "review" } }]);
  expect(response).toEqual({
    jsonrpc: "2.0",
    id: 1,
    result: { content: [{ type: "text", text: JSON.stringify(launchedOutcome) }] },
  });
});

test("a launch that did not happen is a tool error the model can read, not a JSON-RPC error", async () => {
  const refused: LaunchOutcome = { launched: false, code: "rejected", message: "no" };
  const response = await handleMcpMessage(request("tools/call", { name: "launch_agent" }), {
    launchAgent: async () => ({ outcome: refused, pane: null }),
  });

  expect(response).toEqual({
    jsonrpc: "2.0",
    id: 1,
    result: { content: [{ type: "text", text: JSON.stringify(refused) }], isError: true },
  });
});

test("a delegation that did not send is a tool error the model can read, not a JSON-RPC error", async () => {
  const refused: DelegateOutcome = { sent: false, code: "edge_denied", message: "no" };
  const response = await handleMcpMessage(
    request("tools/call", { name: "delegate", arguments: {} }),
    { delegate: async () => ({ outcome: refused, pane: null }) },
  );

  expect(response).toEqual({
    jsonrpc: "2.0",
    id: 1,
    result: { content: [{ type: "text", text: JSON.stringify(refused) }], isError: true },
  });
});

test("tools/call for a tool that does not exist is an invalid-params error", async () => {
  expect(await handleMcpMessage(request("tools/call", { name: "nope", arguments: {} }))).toEqual({
    jsonrpc: "2.0",
    id: 1,
    error: { code: -32602, message: "unknown tool: nope" },
  });
});

test("an unknown method with an id is answered with method-not-found, so the client can fall back", async () => {
  // Claude は最初に server/discover を送り、エラーが返ると initialize へ進む。
  expect(await handleMcpMessage(request("server/discover"))).toEqual({
    jsonrpc: "2.0",
    id: 1,
    error: { code: -32601, message: "unknown method: server/discover" },
  });
});

test("a message without an id is a notification and gets no answer, even for an unknown method", async () => {
  expect(
    await handleMcpMessage({ jsonrpc: "2.0", method: "notifications/initialized" }),
  ).toBeNull();
  expect(await handleMcpMessage({ jsonrpc: "2.0", method: "no/such/method" })).toBeNull();
});

// 配列の行は引数に展開されるので、1 件ずつ包んで渡す。
test.each(
  [
    null,
    "text",
    42,
    [],
    {},
    { jsonrpc: "1.0", id: 1, method: "ping" },
    { jsonrpc: "2.0", id: 1 },
    { jsonrpc: "2.0", id: 1, method: 5 },
    { jsonrpc: "2.0", id: null, method: "ping" },
    { jsonrpc: "2.0", id: true, method: "ping" },
  ].map((message) => [message]),
)("%j is an invalid request", async (message) => {
  expect(await handleMcpMessage(message)).toEqual({
    jsonrpc: "2.0",
    id: null,
    error: { code: -32600, message: "invalid request" },
  });
});

test("tools/call list_roles returns the roles as they are now, as a result and not an error", async () => {
  const response = await handleMcpMessage(request("tools/call", { name: "list_roles" }));

  expect(response).toEqual({
    jsonrpc: "2.0",
    id: 1,
    result: { content: [{ type: "text", text: JSON.stringify(catalog) }] },
  });
});

// 呼び出しの記録は、CLI の履歴では作れない（docs/adr/mcp-server.md）。
function recorded() {
  const entries: McpCallEntry[] = [];
  return { entries, calls: { append: (entry: McpCallEntry) => entries.push(entry) } };
}

test("a tool call is recorded with the resolved caller, a summary of its arguments and the result", async () => {
  const { entries, calls } = recorded();
  const prompt = "p".repeat(300);

  await handleMcpMessage(
    request("tools/call", { name: "delegate", arguments: { target: "w1:p2", prompt } }),
    { calls, delegate: async () => ({ outcome: sentOutcome, pane: "w1:p1" }) },
  );

  expect(entries).toHaveLength(1);
  expect(entries[0]).toMatchObject({
    tool: "delegate",
    pane: "w1:p1",
    via: "header",
    ok: true,
    args: { target: "w1:p2", promptLength: 300, promptHead: "p".repeat(120) },
  });
  expect(entries[0]!.ms).toBeGreaterThanOrEqual(0);
});

test("a call the tool refused is recorded with its code", async () => {
  const { entries, calls } = recorded();

  await handleMcpMessage(
    request("tools/call", { name: "launch_agent", arguments: { role: "レビュー" } }),
    {
      calls,
      launchAgent: async () => ({
        outcome: { launched: false, code: "unsupported_agent", message: "no" },
        pane: "w1:p1",
      }),
    },
  );

  expect(entries[0]).toMatchObject({ tool: "launch_agent", ok: false, code: "unsupported_agent" });
});

test("a launch records the pane it created", async () => {
  const { entries, calls } = recorded();

  await handleMcpMessage(request("tools/call", { name: "launch_agent", arguments: {} }), {
    calls,
    launchAgent: async () => ({ outcome: launchedOutcome, pane: "w1:p1" }),
  });

  expect(entries[0]).toMatchObject({ launched: "w1:p3", ok: true });
});

test("a launch that left a shell behind still records the pane", async () => {
  const { entries, calls } = recorded();

  await handleMcpMessage(request("tools/call", { name: "launch_agent", arguments: {} }), {
    calls,
    launchAgent: async () => ({
      outcome: { launched: false, code: "agent_start_failed", message: "no", target: "w1:p9" },
      pane: "w1:p1",
    }),
  });

  expect(entries[0]).toMatchObject({ ok: false, code: "agent_start_failed", launched: "w1:p9" });
});

test("an agy conversation that resolved is recorded with the pane, not the conversation id", async () => {
  const { entries, calls } = recorded();

  await handleMcpMessage(
    request("tools/call", {
      name: "delegate",
      _meta: { "antigravity.google/conversation_id": "conv-1" },
      arguments: { target: "w3:p12", prompt: "x" },
    }),
    { calls, paneHeader: null, delegate: async () => ({ outcome: sentOutcome, pane: "w3:p6" }) },
  );

  expect(entries[0]).toMatchObject({ pane: "w3:p6", via: "conversation" });
});

test("an unresolved caller is recorded with how it named itself", async () => {
  const { entries, calls } = recorded();

  await handleMcpMessage(request("tools/call", { name: "list_roles" }), { calls });
  await handleMcpMessage(
    request("tools/call", {
      name: "list_roles",
      _meta: { "antigravity.google/conversation_id": "conv-1" },
    }),
    { calls, paneHeader: null },
  );
  await handleMcpMessage(request("tools/call", { name: "list_roles" }), {
    calls,
    paneHeader: null,
  });

  expect(entries.map((entry) => entry.via)).toEqual(["header", "conversation", null]);
  // ヘッダの ID は、ツールが解決しなくても名乗りとして残す。会話 ID はペイン ID ではない。
  expect(entries.map((entry) => entry.pane)).toEqual(["w1:p1", null, null]);
});

test("tools/list and an unknown tool are not recorded", async () => {
  const { entries, calls } = recorded();

  await handleMcpMessage(request("tools/list"), { calls });
  await handleMcpMessage(request("tools/call", { name: "echo" }), { calls });

  expect(entries).toEqual([]);
});
