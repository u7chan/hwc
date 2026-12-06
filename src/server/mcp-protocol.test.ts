import { expect, test } from "bun:test";
import type { DelegateOutcome } from "./mcp-delegate";
import { handleMcpMessage as handle, type McpContext } from "./mcp-protocol";

const sentOutcome: DelegateOutcome = {
  sent: true,
  target: "w1:p2",
  agent: "claude",
  status: "idle",
};

// 委譲の中身は mcp-delegate.test.ts が見る。ここでは、呼び出し元と引数が渡ることだけを見る。
function handleMcpMessage(message: unknown, context: Partial<McpContext> = {}) {
  return handle(message, {
    caller: "w1:p1",
    delegate: async () => sentOutcome,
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

test("tools/list offers delegate, which takes a target pane and a prompt", async () => {
  const response = await handleMcpMessage(request("tools/list"));

  expect(response).toMatchObject({
    id: 1,
    result: {
      tools: [
        {
          name: "delegate",
          inputSchema: { required: ["target", "prompt"] },
        },
      ],
    },
  });
});

test("tools/call delegate hands the caller and the arguments to the delegation", async () => {
  const calls: Array<{ caller: string | null; args: unknown }> = [];
  const response = await handleMcpMessage(
    request("tools/call", { name: "delegate", arguments: { target: "w1:p2", prompt: "do it" } }),
    {
      caller: "w1:p1",
      delegate: async (caller, args) => {
        calls.push({ caller, args });
        return sentOutcome;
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

test("a delegation that did not send is a tool error the model can read, not a JSON-RPC error", async () => {
  const refused: DelegateOutcome = { sent: false, code: "edge_denied", message: "no" };
  const response = await handleMcpMessage(
    request("tools/call", { name: "delegate", arguments: {} }),
    { delegate: async () => refused },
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
