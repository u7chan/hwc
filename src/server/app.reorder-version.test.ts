import { expect, test } from "bun:test";
import { createActiveOrderStore } from "./active-order";
import { createApp } from "./app";
import {
  createFakeChat,
  createFakePanes,
  createFakeWorkspaces,
  createFakeWorktrees,
  createSseReader,
  openAuth,
} from "./app.test-helpers";
import type { HerdrSnapshot } from "./herdr/contract";
import { createStateStore, type AppState } from "./herdr/state";

// 並べ替えの応答が返す版を、実際の store が公開した状態と突き合わせる。
function reorderApp(options: { failRefreshAfterMove?: boolean } = {}) {
  let order = ["w1", "w2", "w3"];
  let failing = false;
  let saved: string[] = [];
  const snapshot = (): HerdrSnapshot => ({
    workspaces: order.map((id) => ({ workspace_id: id })),
    tabs: order.map((id) => ({ tab_id: `${id}:t1`, workspace_id: id })),
  });
  const store = createStateStore({
    load: async () => {
      if (failing) throw new Error("herdr went away");
      return snapshot();
    },
    activeOrder: { get: () => saved },
  });
  const app = createApp({
    auth: openAuth,
    store,
    chat: createFakeChat(),
    panes: createFakePanes(),
    worktrees: createFakeWorktrees(),
    workspaces: createFakeWorkspaces({
      moveBlock: async ({ workspaceIds, beforeWorkspaceId }) => {
        const rest = order.filter((id) => !workspaceIds.includes(id));
        const at = beforeWorkspaceId === null ? rest.length : rest.indexOf(beforeWorkspaceId);
        order = [...rest.slice(0, at), ...workspaceIds, ...rest.slice(at)];
        failing = options.failRefreshAfterMove === true;
      },
    }),
    activeOrder: {
      ...createActiveOrderStore({ read: () => null, write: () => {} }),
      save: (ids: string[]) => {
        saved = ids;
      },
    },
  });
  return { app, store };
}

async function readState(app: ReturnType<typeof createApp>): Promise<AppState> {
  const body = (await (await app.request("/api/state")).json()) as { state: AppState };
  return body.state;
}

function post(body: unknown, method = "POST"): RequestInit {
  return { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) };
}

test("a move answers with the version of the state that already shows it", async () => {
  const { app } = reorderApp();
  const before = await readState(app);

  const response = await app.request(
    "/api/workspaces/move",
    post({ workspaceIds: ["w3"], beforeWorkspaceId: "w1" }),
  );
  const { version } = (await response.json()) as { version: number | null };
  const after = await readState(app);

  expect(response.status).toBe(200);
  expect(version).toBe(after.version);
  expect(after.version).toBeGreaterThan(before.version);
  expect(after.workspaces.map((workspace) => workspace.id)).toEqual(["w3", "w1", "w2"]);
});

test("a move that Herdr took but the state could not confirm answers without a version", async () => {
  const { app } = reorderApp({ failRefreshAfterMove: true });
  await readState(app);

  const response = await app.request(
    "/api/workspaces/move",
    post({ workspaceIds: ["w3"], beforeWorkspaceId: "w1" }),
  );

  // 移動は済んでいるので失敗にはしない。反映を確かめられないことだけを伝える。
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ ok: true, version: null });
});

test("a saved active order answers with the version that shares it", async () => {
  const { app } = reorderApp();
  await readState(app);

  const response = await app.request(
    "/api/active-order",
    post({ workspaceIds: ["w2", "w1"] }, "PUT"),
  );
  const { version } = (await response.json()) as { version: number | null };
  const after = await readState(app);

  expect(response.status).toBe(200);
  expect(after.activeOrder).toEqual(["w2", "w1"]);
  expect(version).toBe(after.version);
});

test("an active order saved before any state answers without a version", async () => {
  const { app, store } = reorderApp();

  const response = await app.request(
    "/api/active-order",
    post({ workspaceIds: ["w2", "w1"] }, "PUT"),
  );

  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ ok: true, version: null });
  expect(store.get()).toBeNull();
});

test("the versions a move and a saved order answer with are the ones the stream delivered", async () => {
  const { app } = reorderApp();
  await readState(app);
  const controller = new AbortController();
  const response = await app.request("/api/events", { signal: controller.signal });
  if (!response.body) throw new Error("response has no body");
  const events = createSseReader(response.body);
  const initial = await events.next();

  const moved = await app.request(
    "/api/workspaces/move",
    post({ workspaceIds: ["w3"], beforeWorkspaceId: "w1" }),
  );
  const afterMove = await events.next();
  const saved = await app.request("/api/active-order", post({ workspaceIds: ["w2", "w1"] }, "PUT"));
  const afterSave = await events.next();

  expect(afterMove.workspaces.map((workspace) => workspace.id)).toEqual(["w3", "w1", "w2"]);
  expect(((await moved.json()) as { version: number }).version).toBe(afterMove.version);
  expect(afterSave.activeOrder).toEqual(["w2", "w1"]);
  expect(((await saved.json()) as { version: number }).version).toBe(afterSave.version);
  expect(afterMove.version).toBeGreaterThan(initial.version);
  expect(afterSave.version).toBeGreaterThan(afterMove.version);

  await events.cancel();
  controller.abort();
});
