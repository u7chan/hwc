import { expect, test } from "bun:test";
import { handleMcpMessage } from "./mcp-protocol";

function request(method: string, params?: unknown, id: unknown = 1) {
  return { jsonrpc: "2.0", id, method, ...(params === undefined ? {} : { params }) };
}

test("initialize answers with the version the client asked for, and the tools capability", () => {
  const response = handleMcpMessage(request("initialize", { protocolVersion: "2025-03-26" }));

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
  (params) => {
    const response = handleMcpMessage(request("initialize", params));

    expect(response).toMatchObject({ result: { protocolVersion: "2025-11-25" } });
  },
);

test("the reply carries the id of the request, whether it is a number or a string", () => {
  expect(handleMcpMessage(request("ping", undefined, 7))).toEqual({
    jsonrpc: "2.0",
    id: 7,
    result: {},
  });
  expect(handleMcpMessage(request("ping", undefined, "abc"))).toMatchObject({ id: "abc" });
});

test("tools/list has no tool yet, because the tools come with the delegation", () => {
  expect(handleMcpMessage(request("tools/list"))).toEqual({
    jsonrpc: "2.0",
    id: 1,
    result: { tools: [] },
  });
});

test("tools/call for a tool that does not exist is an invalid-params error", () => {
  expect(handleMcpMessage(request("tools/call", { name: "delegate", arguments: {} }))).toEqual({
    jsonrpc: "2.0",
    id: 1,
    error: { code: -32602, message: "unknown tool: delegate" },
  });
});

test("an unknown method with an id is answered with method-not-found, so the client can fall back", () => {
  // Claude は最初に server/discover を送り、エラーが返ると initialize へ進む。
  expect(handleMcpMessage(request("server/discover"))).toEqual({
    jsonrpc: "2.0",
    id: 1,
    error: { code: -32601, message: "unknown method: server/discover" },
  });
});

test("a message without an id is a notification and gets no answer, even for an unknown method", () => {
  expect(handleMcpMessage({ jsonrpc: "2.0", method: "notifications/initialized" })).toBeNull();
  expect(handleMcpMessage({ jsonrpc: "2.0", method: "no/such/method" })).toBeNull();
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
)("%j is an invalid request", (message) => {
  expect(handleMcpMessage(message)).toEqual({
    jsonrpc: "2.0",
    id: null,
    error: { code: -32600, message: "invalid request" },
  });
});
