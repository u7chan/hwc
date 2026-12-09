import { expect, mock, test } from "bun:test";
import type { AppState } from "./herdr/state";
import {
  createTestApp,
  hostWorktreeState,
  state,
  unmanagedLinkedState,
  unmanagedHostState,
  worktreeState,
} from "./app.test-helpers";

function post(app: ReturnType<typeof createTestApp>["app"], path: string, body: unknown) {
  return app.request(path, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

const AGY_MCP_ARGS = ["--add-dir", "/state/agy-plugins/wt"];

// ペインの cwd を固定し、agy のプラグイン provider に渡った信頼先を記録する。
function trustApp(options: { state: AppState; directory: string }) {
  const folders: (string | null | undefined)[] = [];
  const { app } = createTestApp({
    state: options.state,
    panes: {
      createTab: async () => ({ paneId: "w1:p2" }),
      directory: async () => options.directory,
    },
    agyMcp: mock(async (_role: string | null, _systemPrompt: unknown, folder?: string | null) => {
      folders.push(folder);
      return AGY_MCP_ARGS;
    }),
  });
  return { app, folders };
}

// agy は起動時に cwd を信頼済みにするかを --settings で受け取る。信頼してよいのは、Herdr が
// 管理する linked worktree の中で、起動するペインの cwd がそのチェックアウトの中にあるときだけ。
test.each(["create-tab", "agent"] as const)(
  "agy %s inside a managed linked worktree trusts its folder",
  async (route) => {
    const { app, folders } = trustApp({ state: worktreeState, directory: "/project-worktree" });

    const response = await post(app, `/api/panes/w1:p1/${route}`, { agent: "agy" });

    expect(response.status).toBe(200);
    expect(folders).toEqual(["/project-worktree"]);
  },
);

test.each(["create-tab", "agent"] as const)(
  "agy %s in the host checkout keeps the trust screen",
  async (route) => {
    const { app, folders } = trustApp({ state: hostWorktreeState, directory: "/project" });

    const response = await post(app, `/api/panes/w1:p1/${route}`, { agent: "agy" });

    expect(response.status).toBe(200);
    expect(folders).toEqual([null]);
  },
);

test.each(["create-tab", "agent"] as const)(
  "agy %s outside the linked worktree keeps the trust screen",
  async (route) => {
    const { app, folders } = trustApp({
      state: worktreeState,
      directory: "/unregistered-project",
    });

    const response = await post(app, `/api/panes/w1:p1/${route}`, { agent: "agy" });

    expect(response.status).toBe(200);
    expect(folders).toEqual([null]);
  },
);

test.each([
  ["a space without Herdr's worktree", state],
  ["a worktree git found but Herdr does not manage", unmanagedLinkedState],
  ["the host checkout git found but Herdr does not manage", unmanagedHostState],
] as const)("agy create-tab in %s keeps the trust screen", async (_label, current) => {
  const { app, folders } = trustApp({ state: current, directory: "/project" });

  const response = await post(app, "/api/panes/w1:p1/create-tab", { agent: "agy" });

  expect(response.status).toBe(200);
  expect(folders).toEqual([null]);
});
