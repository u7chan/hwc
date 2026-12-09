import { afterEach, beforeEach, expect, mock, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AppState } from "./herdr/state";
import { createTestApp, state } from "./app.test-helpers";

function post(app: ReturnType<typeof createTestApp>["app"], path: string, body: unknown) {
  return app.request(path, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

const AGY_MCP_ARGS = ["--add-dir", "/state/agy-plugins/wt"];

let root = "";
let checkout = "";
let outside = "";

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "hwc-launch-trust-"));
  checkout = join(root, "worktree");
  outside = join(root, "outside");
  mkdirSync(checkout);
  mkdirSync(outside);
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

// Herdr が報告する worktree。managed は本体のチェックアウトにも付くので、linked かどうかを分ける。
function worktreeState(
  path: string,
  options: { linked?: boolean; managed?: boolean } = {},
): AppState {
  return {
    ...state,
    workspaces: state.workspaces.map((workspace) => ({
      ...workspace,
      worktree: {
        repoName: "hwc",
        repoRoot: path,
        checkoutPath: path,
        isLinkedWorktree: options.linked ?? true,
        managed: options.managed ?? true,
      },
    })),
  };
}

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

test.each(["create-tab", "agent"] as const)(
  "agy %s inside a managed linked worktree trusts its folder",
  async (route) => {
    const { app, folders } = trustApp({
      state: worktreeState(checkout),
      directory: checkout,
    });

    const response = await post(app, `/api/panes/w1:p1/${route}`, { agent: "agy" });

    expect(response.status).toBe(200);
    expect(folders).toEqual([checkout]);
  },
);

test.each(["create-tab", "agent"] as const)(
  "agy %s in the host checkout keeps the trust screen",
  async (route) => {
    const { app, folders } = trustApp({
      state: worktreeState(checkout, { linked: false }),
      directory: checkout,
    });

    const response = await post(app, `/api/panes/w1:p1/${route}`, { agent: "agy" });

    expect(response.status).toBe(200);
    expect(folders).toEqual([null]);
  },
);

test.each(["create-tab", "agent"] as const)(
  "agy %s outside the linked worktree keeps the trust screen",
  async (route) => {
    const { app, folders } = trustApp({ state: worktreeState(checkout), directory: outside });

    const response = await post(app, `/api/panes/w1:p1/${route}`, { agent: "agy" });

    expect(response.status).toBe(200);
    expect(folders).toEqual([null]);
  },
);

test.each(["create-tab", "agent"] as const)(
  "agy %s in a worktree Herdr does not manage keeps the trust screen",
  async (route) => {
    const { app, folders } = trustApp({
      state: worktreeState(checkout, { managed: false }),
      directory: checkout,
    });

    const response = await post(app, `/api/panes/w1:p1/${route}`, { agent: "agy" });

    expect(response.status).toBe(200);
    expect(folders).toEqual([null]);
  },
);

test.each(["create-tab", "agent"] as const)(
  "agy %s in a space without Herdr's worktree keeps the trust screen",
  async (route) => {
    const { app, folders } = trustApp({ state, directory: checkout });

    const response = await post(app, `/api/panes/w1:p1/${route}`, { agent: "agy" });

    expect(response.status).toBe(200);
    expect(folders).toEqual([null]);
  },
);
