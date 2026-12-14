import { expect, test } from "bun:test";
import { chatState, createFakeStore, createTestApp, emptyChat } from "./app.test-helpers";
import type { AppState } from "./herdr/state";

function agentState(agent: "agy" | "codex" | "opencode"): AppState {
  return {
    ...chatState,
    workspaces: chatState.workspaces.map((workspace) => ({
      ...workspace,
      tabs: workspace.tabs.map((tab) => ({
        ...tab,
        panes: tab.panes.map((pane) => ({ ...pane, agent })),
      })),
    })),
  };
}

const oldSnapshot = {
  ...emptyChat,
  etag: "old",
  messages: [{ id: "old:0", role: "user" as const, text: "old history", at: 1 }],
};
const newSnapshot = {
  ...emptyChat,
  etag: "new",
  messages: [{ id: "new:0", role: "user" as const, text: "new history", at: 2 }],
};

test.each(["agy", "codex", "opencode"] as const)(
  "%s shares the new view until the next session is reported",
  async (agent) => {
    const store = createFakeStore(agentState(agent));
    store.setChatSource("w1:p1", { agent, sessionId: "old" });
    const client = { snapshot: async (id: string) => (id === "old" ? oldSnapshot : newSnapshot) };
    const { app } = createTestApp({ store, [agent]: client });
    const input = (body: unknown) =>
      app.request("/api/panes/w1:p1/input", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
    expect((await app.request("/api/panes/w1:p1/chat")).status).toBe(200);
    expect((await input({ text: "/new", submit: true })).status).toBe(200);

    const cleared = await app.request("/api/panes/w1:p1/chat", {
      headers: { "if-none-match": '"old"' },
    });
    expect(cleared.status).toBe(200);
    expect(cleared.headers.get("etag")).toBe('"old+new"');
    expect(await cleared.json()).toMatchObject({ messages: [], context: null });
    const secondClient = await app.request("/api/panes/w1:p1/chat");
    expect(await secondClient.json()).toMatchObject({ messages: [] });
    expect(
      (await app.request("/api/panes/w1:p1/chat", { headers: { "if-none-match": '"old+new"' } }))
        .status,
    ).toBe(304);

    expect((await input({ text: "new history", submit: true })).status).toBe(200);
    store.setChatSource("w1:p1", { agent, sessionId: "new" });
    const next = await app.request("/api/panes/w1:p1/chat", {
      headers: { "if-none-match": '"old+new"' },
    });
    expect(next.status).toBe(200);
    expect(await next.json()).toEqual(newSnapshot);
  },
);

test.each([
  ["codex", "/new", true, "/clear"],
  ["codex", "/new", false, "/new"],
  ["codex", "/new topic", true, "/new topic"],
  ["agy", "/new", true, "/new"],
] as const)("%s receives %s (submit: %p) as %s", async (agent, text, submit, expected) => {
  const sent: string[] = [];
  const { app } = createTestApp({
    store: createFakeStore(agentState(agent)),
    panes: {
      send: async (params) => {
        sent.push(params.text);
      },
    },
  });
  const response = await app.request("/api/panes/w1:p1/input", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ text, submit }),
  });
  expect(response.status).toBe(200);
  expect(sent).toEqual([expected]);
});

test("an unsuccessful or unsubmitted input does not clear the shared conversation", async () => {
  const agent = "agy";
  const store = createFakeStore(agentState(agent));
  store.setChatSource("w1:p1", { agent, sessionId: "old" });
  let fail = false;
  const { app } = createTestApp({
    store,
    agy: { snapshot: async () => oldSnapshot },
    panes: {
      send: async () => {
        if (fail) throw new Error("send failed");
      },
    },
  });
  const input = (submit: boolean) =>
    app.request("/api/panes/w1:p1/input", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text: "/new", submit }),
    });
  expect((await input(false)).status).toBe(200);
  expect(await (await app.request("/api/panes/w1:p1/chat")).json()).toEqual(oldSnapshot);
  fail = true;
  expect((await input(true)).status).toBe(502);
  expect(await (await app.request("/api/panes/w1:p1/chat")).json()).toEqual(oldSnapshot);
});

test("an agent that exits and resumes cannot inherit an earlier reset", async () => {
  const agent = "agy";
  const state = agentState(agent);
  const store = createFakeStore(state);
  store.setChatSource("w1:p1", { agent, sessionId: "old" });
  const { app } = createTestApp({ store, agy: { snapshot: async () => oldSnapshot } });
  const sent = await app.request("/api/panes/w1:p1/input", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ text: "/new", submit: true }),
  });
  expect(sent.status).toBe(200);
  expect(store.listenerCount()).toBe(1);
  store.push(chatState, true);
  expect(store.listenerCount()).toBe(0);
  store.push(state, true);
  expect(await (await app.request("/api/panes/w1:p1/chat")).json()).toEqual(oldSnapshot);
});

test("a read that finishes after the session changed cannot return the old conversation", async () => {
  const agent = "agy";
  const store = createFakeStore(agentState(agent));
  store.setChatSource("w1:p1", { agent, sessionId: "old" });
  let changeDuringRead = false;
  const { app } = createTestApp({
    store,
    agy: {
      snapshot: async (id) => {
        if (changeDuringRead && id === "old")
          store.setChatSource("w1:p1", { agent, sessionId: "new" });
        return id === "old" ? oldSnapshot : newSnapshot;
      },
    },
  });
  changeDuringRead = true;
  expect((await app.request("/api/panes/w1:p1/chat")).status).toBe(502);
  expect(await (await app.request("/api/panes/w1:p1/chat")).json()).toEqual(newSnapshot);
});
