import { expect, test } from "bun:test";
import { HerdrError } from "./herdr/socket";
import type { GitClient } from "./git";
import type { AppState } from "./herdr/state";
import {
  state,
  hostWorktreeState,
  worktreeState,
  threeWorkspaces,
  checkoutPath,
  createFakeRestart,
  createFakeStore,
  createTestApp,
  waitFor,
} from "./app.test-helpers";

const pullRequestState: AppState = {
  ...state,
  workspaces: [{ ...state.workspaces[0]!, branch: "feat/empty-state" }],
};

test("GET /api/workspaces/:id/pull-request returns the latest pull request of the branch", async () => {
  const calls: { checkoutPath: string; branches: readonly string[]; refresh?: boolean }[] = [];
  const pullRequest = {
    number: 123,
    url: "https://github.com/example/acme/pull/123",
    title: "Add an empty state",
    state: "MERGED" as const,
    headRefOid: "0123456789abcdef0123456789abcdef01234567",
  };
  const { app } = createTestApp({
    state: pullRequestState,
    pullRequests: async (options) => {
      calls.push(options);
      return pullRequest;
    },
  });

  const response = await app.request("/api/workspaces/w1/pull-request");

  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toBe("no-store");
  expect(await response.json()).toEqual({ pullRequest });
  expect(calls).toEqual([{ checkoutPath, branches: ["feat/empty-state"], refresh: false }]);
});

test("GET /api/workspaces/:id/pull-request passes refresh through to the reader", async () => {
  const calls: { checkoutPath: string; branches: readonly string[]; refresh?: boolean }[] = [];
  const { app } = createTestApp({
    state: pullRequestState,
    pullRequests: async (options) => {
      calls.push(options);
      return null;
    },
  });

  await app.request("/api/workspaces/w1/pull-request?refresh=1");
  await app.request("/api/workspaces/w1/pull-request?refresh=0");

  expect(calls).toEqual([
    { checkoutPath, branches: ["feat/empty-state"], refresh: true },
    { checkoutPath, branches: ["feat/empty-state"], refresh: false },
  ]);
});

test("GET /api/workspaces/:id/pull-request asks gh for the pushed branch before the local one", async () => {
  const calls: { checkoutPath: string; branches: readonly string[]; refresh?: boolean }[] = [];
  const { app } = createTestApp({
    state: {
      ...pullRequestState,
      workspaces: [
        {
          ...pullRequestState.workspaces[0]!,
          sync: {
            upstream: "origin/feat/renamed",
            upstreamBranch: "feat/renamed",
            ahead: 0,
            behind: 0,
            hasRemote: true,
            repoUrl: "https://github.com/example/acme-dashboard",
          },
        },
      ],
    },
    pullRequests: async (options) => {
      calls.push(options);
      return null;
    },
  });

  await app.request("/api/workspaces/w1/pull-request");

  // Herdr のワークツリー名のままでは PR を引けない。push 先（upstream）の名前を先に引く。
  expect(calls).toEqual([
    { checkoutPath, branches: ["feat/renamed", "feat/empty-state"], refresh: false },
  ]);
});

test("GET /api/workspaces/:id/pull-request answers null when the workspace has no branch", async () => {
  let called = false;
  const { app } = createTestApp({
    pullRequests: async () => {
      called = true;
      return null;
    },
  });

  const response = await app.request("/api/workspaces/w1/pull-request");

  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ pullRequest: null });
  expect(called).toBe(false);
});

test("GET /api/workspaces/:id/pull-request answers null when gh cannot be read", async () => {
  const { app } = createTestApp({
    state: pullRequestState,
    pullRequests: async () => {
      throw new Error("gh is not installed");
    },
  });

  const response = await app.request("/api/workspaces/w1/pull-request");

  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ pullRequest: null });
});

test("GET /api/workspaces/:id/pull-request returns 404 for an unknown workspace", async () => {
  const { app } = createTestApp({ state: pullRequestState });
  const response = await app.request("/api/workspaces/w9/pull-request");

  expect(response.status).toBe(404);
  expect(await response.json()).toEqual({ error: "workspace_not_found" });
});

test("GET /api/workspaces/:id/pull-request returns 502 when Herdr cannot be read", async () => {
  const { app } = createTestApp({ state: null, storeFailure: new Error("socket closed") });
  const response = await app.request("/api/workspaces/w1/pull-request");

  expect(response.status).toBe(502);
  expect(await response.json()).toEqual({ error: "herdr_unavailable" });
});

const syncState: AppState = {
  ...state,
  workspaces: [
    {
      ...state.workspaces[0]!,
      branch: "feat/empty-state",
      sync: {
        upstream: "origin/feat/empty-state",
        upstreamBranch: "feat/empty-state",
        ahead: 1,
        behind: 2,
        hasRemote: true,
        repoUrl: "https://github.com/o/r",
      },
    },
  ],
};

function createFakeGit(overrides: Partial<GitClient> = {}): GitClient {
  return {
    read: async () => null,
    readRepo: async () => null,
    invalidate: () => {},
    fetch: async () => {},
    pull: async () => {},
    switchToDefaultBranch: async () => ({ ok: true }),
    readToplevel: async () => null,
    readWorkingTree: async () => null,
    ...overrides,
  };
}

function postGit(action: unknown): RequestInit {
  return {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ action }),
  };
}

test("POST /api/workspaces/:id/git fetches and republishes the state", async () => {
  const calls: string[] = [];
  const invalidated: string[] = [];
  let refreshes = 0;
  const store = createFakeStore(syncState);
  const refresh = store.refresh;
  store.refresh = async () => {
    refreshes += 1;
    return refresh();
  };
  store.invalidateGit = (workspaceId) => invalidated.push(workspaceId);
  const { app } = createTestApp({
    state: syncState,
    store,
    git: createFakeGit({
      fetch: async (path) => {
        calls.push(path);
      },
    }),
  });

  const response = await app.request("/api/workspaces/w1/git", postGit("fetch"));

  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ ok: true });
  expect(calls).toEqual([checkoutPath]);
  expect(invalidated).toEqual(["w1"]);
  expect(refreshes).toBe(1);
});

test("POST /api/workspaces/:id/git pulls with fast-forward only", async () => {
  const calls: string[] = [];
  const { app } = createTestApp({
    state: syncState,
    git: createFakeGit({
      pull: async (path) => {
        calls.push(path);
      },
    }),
  });

  const response = await app.request("/api/workspaces/w1/git", postGit("pull"));

  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ ok: true });
  expect(calls).toEqual([checkoutPath]);
});

test("POST /api/workspaces/:id/git runs the restart command after a successful pull", async () => {
  const { restartSettings, restart, runs } = createFakeRestart({
    command: "/opt/hwc/restart",
    afterPull: true,
  });
  const { app } = createTestApp({
    state: syncState,
    git: createFakeGit(),
    restartSettings,
    restart,
    restartDelayMs: 0,
  });

  const response = await app.request("/api/workspaces/w1/git", postGit("pull"));

  expect(response.status).toBe(200);
  await waitFor(() => runs.length === 1);
  // どのリポジトリを pull したかをコマンドへ渡す。cwd が無いと、ガードが BFF 側の
  // チェックアウトを見てしまい、別のスペースの pull でも再起動する。
  expect(runs).toEqual([{ command: "/opt/hwc/restart", cwd: checkoutPath }]);
});

test("POST /api/workspaces/:id/git does not run the command without the toggle", async () => {
  const { restartSettings, restart, runs } = createFakeRestart({ command: "/opt/hwc/restart" });
  const { app } = createTestApp({
    state: syncState,
    git: createFakeGit(),
    restartSettings,
    restart,
    restartDelayMs: 0,
  });

  expect((await app.request("/api/workspaces/w1/git", postGit("pull"))).status).toBe(200);
  expect((await app.request("/api/workspaces/w1/git", postGit("fetch"))).status).toBe(200);
  await Bun.sleep(20);
  expect(runs).toEqual([]);
});

test("POST /api/workspaces/:id/git does not run the command on a fetch", async () => {
  const { restartSettings, restart, runs } = createFakeRestart({
    command: "/opt/hwc/restart",
    afterPull: true,
  });
  const { app } = createTestApp({
    state: syncState,
    git: createFakeGit(),
    restartSettings,
    restart,
    restartDelayMs: 0,
  });

  expect((await app.request("/api/workspaces/w1/git", postGit("fetch"))).status).toBe(200);
  await Bun.sleep(20);
  expect(runs).toEqual([]);
});

test("POST /api/workspaces/:id/git does not run the command when the pull fails", async () => {
  const { restartSettings, restart, runs } = createFakeRestart({
    command: "/opt/hwc/restart",
    afterPull: true,
  });
  const { app } = createTestApp({
    state: syncState,
    git: createFakeGit({
      pull: async () => {
        throw new Error("conflict");
      },
    }),
    restartSettings,
    restart,
    restartDelayMs: 0,
  });

  const response = await app.request("/api/workspaces/w1/git", postGit("pull"));

  expect(response.status).toBe(502);
  await Bun.sleep(20);
  expect(runs).toEqual([]);
});

test("POST /api/workspaces/:id/git refuses a fetch without a remote", async () => {
  let called = false;
  const stateWithoutRemote: AppState = {
    ...syncState,
    workspaces: [
      {
        ...syncState.workspaces[0]!,
        sync: {
          upstream: null,
          upstreamBranch: null,
          ahead: 0,
          behind: 0,
          hasRemote: false,
          repoUrl: null,
        },
      },
    ],
  };
  const { app } = createTestApp({
    state: stateWithoutRemote,
    git: createFakeGit({
      fetch: async () => {
        called = true;
      },
    }),
  });

  const response = await app.request("/api/workspaces/w1/git", postGit("fetch"));

  expect(response.status).toBe(409);
  expect(await response.json()).toEqual({ error: "no_remote" });
  expect(called).toBe(false);
});

test("POST /api/workspaces/:id/git refuses a pull without an upstream", async () => {
  let called = false;
  const stateWithoutUpstream: AppState = {
    ...syncState,
    workspaces: [
      {
        ...syncState.workspaces[0]!,
        sync: {
          upstream: null,
          upstreamBranch: null,
          ahead: 0,
          behind: 0,
          hasRemote: true,
          repoUrl: "https://github.com/o/r",
        },
      },
    ],
  };
  const { app } = createTestApp({
    state: stateWithoutUpstream,
    git: createFakeGit({
      pull: async () => {
        called = true;
      },
    }),
  });

  const response = await app.request("/api/workspaces/w1/git", postGit("pull"));

  expect(response.status).toBe(409);
  expect(await response.json()).toEqual({ error: "no_upstream" });
  expect(called).toBe(false);
});

test("POST /api/workspaces/:id/git requires a known action", async () => {
  const { app } = createTestApp({ state: syncState, git: createFakeGit() });
  const response = await app.request("/api/workspaces/w1/git", postGit("push"));
  expect(response.status).toBe(400);
  expect(await response.json()).toEqual({ error: "invalid_request" });
});

test("POST /api/workspaces/:id/git refuses a workspace without a checkout", async () => {
  const { app } = createTestApp({
    state: syncState,
    store: createFakeStore(syncState, undefined, null),
    git: createFakeGit(),
  });
  const response = await app.request("/api/workspaces/w1/git", postGit("fetch"));
  expect(response.status).toBe(409);
  expect(await response.json()).toEqual({ error: "not_git_worktree" });
});

test("POST /api/workspaces/:id/git refuses a workspace without a branch", async () => {
  const { app } = createTestApp({ state, git: createFakeGit() });
  const response = await app.request("/api/workspaces/w1/git", postGit("fetch"));
  expect(response.status).toBe(409);
  expect(await response.json()).toEqual({ error: "not_git_worktree" });
});

test("POST /api/workspaces/:id/git reports an unknown workspace", async () => {
  const { app } = createTestApp({ state: syncState, git: createFakeGit() });
  const response = await app.request("/api/workspaces/w9/git", postGit("fetch"));
  expect(response.status).toBe(404);
  expect(await response.json()).toEqual({ error: "workspace_not_found" });
});

test("POST /api/workspaces/:id/git reports a git failure", async () => {
  const { app } = createTestApp({
    state: syncState,
    git: createFakeGit({
      fetch: async () => {
        throw new Error("git failed");
      },
    }),
  });
  const response = await app.request("/api/workspaces/w1/git", postGit("fetch"));
  expect(response.status).toBe(502);
  expect(await response.json()).toEqual({ error: "git_fetch_failed" });
});

test("POST /api/workspaces/:id/git returns 502 when Herdr cannot be read", async () => {
  const { app } = createTestApp({
    state: null,
    storeFailure: new Error("socket closed"),
    git: createFakeGit(),
  });
  const response = await app.request("/api/workspaces/w1/git", postGit("fetch"));
  expect(response.status).toBe(502);
  expect(await response.json()).toEqual({ error: "herdr_unavailable" });
});

test("POST /api/workspaces/:id/git switches a detached main checkout to the default branch", async () => {
  const calls: string[] = [];
  const invalidated: string[] = [];
  const store = createFakeStore(hostWorktreeState);
  store.invalidateGit = (workspaceId) => invalidated.push(workspaceId);
  const { app, store: tracked } = createTestApp({
    state: hostWorktreeState,
    store,
    git: createFakeGit({
      switchToDefaultBranch: async (path) => {
        calls.push(path);
        return { ok: true };
      },
    }),
  });

  const response = await app.request("/api/workspaces/w1/git", postGit("switch"));

  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ ok: true });
  expect(calls).toEqual([checkoutPath]);
  // 切り替えでブランチが変わる。次の状態でそれを読み直させる。
  expect(invalidated).toEqual(["w1"]);
  expect(tracked.refreshCount()).toBe(1);
});

test("POST /api/workspaces/:id/git does not run the restart command after a switch", async () => {
  const { restartSettings, restart, runs } = createFakeRestart({
    command: "/opt/hwc/restart",
    afterPull: true,
  });
  const { app } = createTestApp({
    state: hostWorktreeState,
    git: createFakeGit(),
    restartSettings,
    restart,
    restartDelayMs: 0,
  });

  expect((await app.request("/api/workspaces/w1/git", postGit("switch"))).status).toBe(200);
  await Bun.sleep(20);
  expect(runs).toEqual([]);
});

test("POST /api/workspaces/:id/git refuses to switch a linked worktree", async () => {
  let called = false;
  const { app } = createTestApp({
    state: worktreeState,
    git: createFakeGit({
      switchToDefaultBranch: async () => {
        called = true;
        return { ok: true };
      },
    }),
  });

  const response = await app.request("/api/workspaces/w1/git", postGit("switch"));

  expect(response.status).toBe(409);
  expect(await response.json()).toEqual({ error: "linked_worktree" });
  expect(called).toBe(false);
});

test("POST /api/workspaces/:id/git refuses to switch a space outside git", async () => {
  const { app } = createTestApp({ state, git: createFakeGit() });

  const response = await app.request("/api/workspaces/w1/git", postGit("switch"));

  expect(response.status).toBe(409);
  expect(await response.json()).toEqual({ error: "not_git_worktree" });
});

test.each([
  ["not_detached", 409],
  ["no_branch_contains_head", 409],
  ["git_unavailable", 502],
  ["git_switch_failed", 502],
] as const)(
  "POST /api/workspaces/:id/git reports a switch that fails with %s",
  async (error, status) => {
    let refreshed = false;
    const store = createFakeStore(hostWorktreeState);
    store.invalidateGit = () => {
      refreshed = true;
    };
    const { app } = createTestApp({
      state: hostWorktreeState,
      store,
      git: createFakeGit({ switchToDefaultBranch: async () => ({ ok: false, error }) }),
    });

    const response = await app.request("/api/workspaces/w1/git", postGit("switch"));

    expect(response.status).toBe(status);
    expect(await response.json()).toEqual({ error });
    // 切り替わっていない。状態を読み直させない。
    expect(refreshed).toBe(false);
  },
);

function postMove(body: unknown): RequestInit {
  return {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  };
}

test("POST /api/workspaces/move moves the block and republishes the state", async () => {
  const seen: unknown[] = [];
  const { app, store } = createTestApp({
    state: threeWorkspaces,
    workspaces: {
      moveBlock: async (options) => {
        seen.push(options);
      },
    },
  });

  const response = await app.request(
    "/api/workspaces/move",
    postMove({ workspaceIds: ["w3", "w2"], beforeWorkspaceId: "w1" }),
  );

  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ ok: true, version: threeWorkspaces.version });
  expect(seen).toEqual([{ workspaceIds: ["w3", "w2"], beforeWorkspaceId: "w1" }]);
  expect(store.refreshCount()).toBe(1);
});

test("POST /api/workspaces/move moves the block to the end without an anchor", async () => {
  const seen: unknown[] = [];
  const { app } = createTestApp({
    state: threeWorkspaces,
    workspaces: {
      moveBlock: async (options) => {
        seen.push(options);
      },
    },
  });

  const response = await app.request(
    "/api/workspaces/move",
    postMove({ workspaceIds: ["w1", "w2"], beforeWorkspaceId: null }),
  );

  expect(response.status).toBe(200);
  expect(seen).toEqual([{ workspaceIds: ["w1", "w2"], beforeWorkspaceId: null }]);
});

test("POST /api/workspaces/move validates the block before moving", async () => {
  for (const body of [
    {},
    { workspaceIds: [] },
    { workspaceIds: ["w1", "w1"] },
    { workspaceIds: ["w1"], beforeWorkspaceId: "w1" },
    { workspaceIds: ["w1"], beforeWorkspaceId: 1 },
  ]) {
    const { app } = createTestApp({ state: threeWorkspaces });
    const response = await app.request("/api/workspaces/move", postMove(body));
    expect(response.status).toBe(400);
  }
});

test("POST /api/workspaces/move requires application/json", async () => {
  const { app } = createTestApp({ state: threeWorkspaces });
  const response = await app.request("/api/workspaces/move", { method: "POST" });

  expect(response.status).toBe(415);
});

test("POST /api/workspaces/move refuses ids that are not in the state", async () => {
  let called = false;
  const { app } = createTestApp({
    state: threeWorkspaces,
    workspaces: {
      moveBlock: async () => {
        called = true;
      },
    },
  });

  const missing = await app.request("/api/workspaces/move", postMove({ workspaceIds: ["w9"] }));
  const anchor = await app.request(
    "/api/workspaces/move",
    postMove({ workspaceIds: ["w1"], beforeWorkspaceId: "w9" }),
  );

  expect(missing.status).toBe(404);
  expect(await missing.json()).toEqual({ error: "workspace_not_found" });
  expect(anchor.status).toBe(404);
  expect(called).toBe(false);
});

test("POST /api/workspaces/move maps Herdr failures", async () => {
  const cases = [
    {
      error: new HerdrError("workspace_not_found", "w9"),
      status: 404,
      body: { error: "workspace_not_found" },
    },
    {
      error: new HerdrError("invalid_params", "block"),
      status: 400,
      body: { error: "invalid_request" },
    },
    {
      error: new HerdrError("herdr_internal", "boom"),
      status: 502,
      body: { error: "herdr_unavailable" },
    },
    { error: new Error("socket closed"), status: 502, body: { error: "herdr_unavailable" } },
  ];

  for (const item of cases) {
    const { app } = createTestApp({
      state: threeWorkspaces,
      workspaces: {
        moveBlock: async () => {
          throw item.error;
        },
      },
    });
    const response = await app.request(
      "/api/workspaces/move",
      postMove({ workspaceIds: ["w3"], beforeWorkspaceId: "w1" }),
    );

    expect(response.status).toBe(item.status);
    expect(await response.json()).toEqual(item.body);
  }
});

test("POST /api/workspaces/move returns 502 when Herdr cannot be read", async () => {
  const { app } = createTestApp({ state: null, storeFailure: new Error("socket closed") });
  const response = await app.request(
    "/api/workspaces/move",
    postMove({ workspaceIds: ["w3"], beforeWorkspaceId: null }),
  );

  expect(response.status).toBe(502);
  expect(await response.json()).toEqual({ error: "herdr_unavailable" });
});
