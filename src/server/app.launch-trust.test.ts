import { expect, mock, test } from "bun:test";
import { createTestApp, state, worktreeState } from "./app.test-helpers";

function post(app: ReturnType<typeof createTestApp>["app"], path: string, body: unknown) {
  return app.request(path, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

const AGY_MCP_ARGS = ["--add-dir", "/state/agy-plugins/wt"];

// agy は起動時に cwd を信頼済みにするかを --settings で受け取る。Herdr の管理する worktree だけ
// それを渡し、worktree でない場所では従来どおり信頼確認の画面に任せる。
test.each(["create-tab", "agent"] as const)(
  "agy %s in a managed worktree trusts the pane's folder",
  async (route) => {
    const folders: (string | null | undefined)[] = [];
    const { app } = createTestApp({
      state: worktreeState,
      panes: {
        createTab: async () => ({ paneId: "w1:p2" }),
        directory: async () => "/project-worktree",
      },
      agyMcp: mock(async (_role: string | null, _systemPrompt: unknown, folder?: string | null) => {
        folders.push(folder);
        return AGY_MCP_ARGS;
      }),
    });

    const response = await post(app, `/api/panes/w1:p1/${route}`, { agent: "agy" });

    expect(response.status).toBe(200);
    expect(folders).toEqual(["/project-worktree"]);
  },
);

test.each(["create-tab", "agent"] as const)(
  "agy %s outside a managed worktree leaves the trust screen to the user",
  async (route) => {
    const folders: (string | null | undefined)[] = [];
    const { app } = createTestApp({
      state,
      panes: {
        createTab: async () => ({ paneId: "w1:p2" }),
        directory: async () => "/project",
      },
      agyMcp: mock(async (_role: string | null, _systemPrompt: unknown, folder?: string | null) => {
        folders.push(folder);
        return AGY_MCP_ARGS;
      }),
    });

    const response = await post(app, `/api/panes/w1:p1/${route}`, { agent: "agy" });

    expect(response.status).toBe(200);
    expect(folders).toEqual([null]);
  },
);
