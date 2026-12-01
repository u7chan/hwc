import { expect, test } from "bun:test";
import { type AppState, NO_TIMES, type WorkspaceState } from "../server/herdr/state";
import type { PullRequest } from "../shared/pull-request";
import {
  createPullRequestStore,
  pullRequestKey,
  pullRequestTargets,
  type PullRequestReader,
  type PullRequestTarget,
} from "./pull-request-store";

const open: PullRequest = {
  number: 481,
  url: "https://github.com/example/acme-dashboard/pull/481",
  title: "Add an empty state to the dashboard",
  state: "OPEN",
  headRefOid: "1".repeat(40),
};

const merged: PullRequest = {
  ...open,
  number: 482,
  url: "https://github.com/example/acme-dashboard/pull/482",
  title: "Write the quickstart guide",
  state: "MERGED",
};

const target = (overrides: Partial<PullRequestTarget> = {}): PullRequestTarget => ({
  workspaceId: "w1",
  branch: "feat/empty-state",
  upstreamBranch: "feat/empty-state",
  ...overrides,
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { promise, resolve, reject };
}

// 読み込みはマイクロタスクで返る。store の then を 1 回進める。
async function flush(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
}

test("one initial request is shared by the list and the detail of the same workspace", async () => {
  const requests: { workspaceId: string; refresh: boolean }[] = [];
  const first = deferred<PullRequest | null>();
  const read: PullRequestReader = (workspaceId, options) => {
    requests.push({ workspaceId, refresh: options.refresh === true });
    return first.promise;
  };
  const store = createPullRequestStore(read);
  const key = pullRequestKey(target());
  const seen: (PullRequest | null)[] = [];
  // 一覧と、同じスペースを開いた詳細・分割セル。それぞれが購読してから引く。
  const unwatchList = store.watch([key], () => seen.push(store.read(key)));
  store.load(target());
  const unwatchDetail = store.watch([key], () => seen.push(store.read(key)));
  store.load(target());
  const unwatchCell = store.watch([key], () => seen.push(store.read(key)));
  store.load(target());

  expect(requests).toEqual([{ workspaceId: "w1", refresh: false }]);
  expect(store.read(key)).toBeNull();

  first.resolve(open);
  await flush();
  // 1 つの応答で、購読しているすべての表示が同じ値になる。
  expect(seen).toEqual([open, open, open]);
  expect(store.read(key)).toEqual(open);

  unwatchList();
  unwatchDetail();
  unwatchCell();
});

test("the refresh on returning to the page replaces the shared value, so the chip disappears", async () => {
  const refreshes: boolean[] = [];
  const reads = [deferred<PullRequest | null>(), deferred<PullRequest | null>()];
  const read: PullRequestReader = (_workspaceId, options) => {
    refreshes.push(options.refresh === true);
    return reads[refreshes.length - 1]!.promise;
  };
  const store = createPullRequestStore(read);
  const key = pullRequestKey(target());
  const listSeen: (PullRequest | null)[] = [];
  const detailSeen: (PullRequest | null)[] = [];
  const unwatchList = store.watch([key], () => listSeen.push(store.read(key)));
  const unwatchDetail = store.watch([key], () => detailSeen.push(store.read(key)));

  store.load(target());
  reads[0]!.resolve(open);
  await flush();
  expect(store.read(key)).toEqual(open);

  // 可視復帰。BFF のキャッシュを飛ばして引き直す。
  store.load(target(), { refresh: true });
  reads[1]!.resolve(merged);
  await flush();

  expect(refreshes).toEqual([false, true]);
  // 一覧も詳細も、open 用のチップを出さないマージ済みになる。
  expect(listSeen).toEqual([open, merged]);
  expect(detailSeen).toEqual([open, merged]);
  expect(store.read(key)).toEqual(merged);

  unwatchList();
  unwatchDetail();
});

test("workspaces and branches keep their own results", async () => {
  const requests: string[] = [];
  const store = createPullRequestStore(async (workspaceId) => {
    requests.push(workspaceId);
    return workspaceId === "w1" ? open : merged;
  });
  const first = target();
  const second = target({ workspaceId: "w2", branch: "docs/quickstart", upstreamBranch: null });
  const unwatch = store.watch([pullRequestKey(first), pullRequestKey(second)], () => {});

  store.load(first);
  store.load(second);
  await flush();

  expect(requests).toEqual(["w1", "w2"]);
  expect(store.read(pullRequestKey(first))).toEqual(open);
  expect(store.read(pullRequestKey(second))).toEqual(merged);
  // 上流が違えば同じブランチ名でも別の条件として引く。
  expect(pullRequestKey(second)).not.toBe(pullRequestKey({ ...second, upstreamBranch: "main" }));

  unwatch();
});

test("a response for the previous branch does not reach the new branch", async () => {
  const reads = [deferred<PullRequest | null>(), deferred<PullRequest | null>()];
  let count = 0;
  const store = createPullRequestStore(() => reads[count++]!.promise);
  const before = target();
  const after = target({ branch: "feat/other" });
  const unwatchBefore = store.watch([pullRequestKey(before)], () => {});
  store.load(before);

  // ブランチが変わった。前の条件の購読を外し、新しい条件で引き直す。
  unwatchBefore();
  const unwatchAfter = store.watch([pullRequestKey(after)], () => {});
  store.load(after);
  expect(count).toBe(2);

  // 先に古い応答が届いても、新しい条件の表示には残らない。
  reads[0]!.resolve(open);
  await flush();
  expect(store.read(pullRequestKey(after))).toBeNull();
  expect(store.read(pullRequestKey(before))).toBeNull();

  reads[1]!.resolve(merged);
  await flush();
  expect(store.read(pullRequestKey(after))).toEqual(merged);

  unwatchAfter();
});

test("nobody watching a result drops it, so opening the branch again fetches again", async () => {
  const requests: boolean[] = [];
  const store = createPullRequestStore(async () => {
    requests.push(true);
    return open;
  });
  const key = pullRequestKey(target());
  const unwatch = store.watch([key], () => {});
  store.load(target());
  await flush();
  expect(store.read(key)).toEqual(open);

  unwatch();
  expect(store.read(key)).toBeNull();

  const again = store.watch([key], () => {});
  store.load(target());
  await flush();
  expect(requests).toHaveLength(2);
  expect(store.read(key)).toEqual(open);
  again();
});

test("a failure counts as having no pull request and is not retried until the key changes", async () => {
  let calls = 0;
  const store = createPullRequestStore(async () => {
    calls += 1;
    throw new Error("gh: not authenticated");
  });
  const key = pullRequestKey(target());
  const seen: (PullRequest | null)[] = [];
  const unwatch = store.watch([key], () => seen.push(store.read(key)));

  store.load(target());
  await flush();
  expect(calls).toBe(1);
  expect(store.read(key)).toBeNull();
  expect(seen).toEqual([null]);

  // 同じ条件の間は引き直さない。BFF も失敗を同じ TTL で覚えている。
  store.load(target());
  await flush();
  expect(calls).toBe(1);

  unwatch();
});

test("targets come from the snapshot and skip spaces without a branch", () => {
  const workspace = (overrides: Partial<WorkspaceState>): WorkspaceState => ({
    id: "w1",
    label: "acme-dashboard",
    agentStatus: "idle",
    focused: false,
    worktree: null,
    path: "/home/example/acme-dashboard",
    branch: "feat/empty-state",
    sync: {
      upstream: "origin/feat/empty-state",
      upstreamBranch: "feat/empty-state",
      ahead: 0,
      behind: 0,
      hasRemote: true,
      repoUrl: null,
    },
    tabs: [],
    ...overrides,
  });
  const state: AppState = {
    focusedWorkspaceId: "w1",
    focusedTabId: null,
    focusedPaneId: null,
    activeOrder: [],
    times: NO_TIMES,
    workspaces: [
      workspace({}),
      // git 管理外・detached HEAD のスペースには PR が無い。
      workspace({ id: "w2", branch: null, sync: null }),
      workspace({ id: "w3", branch: "worktree/review-checks", sync: null }),
    ],
  };

  expect(pullRequestTargets(state)).toEqual([
    { workspaceId: "w1", branch: "feat/empty-state", upstreamBranch: "feat/empty-state" },
    { workspaceId: "w3", branch: "worktree/review-checks", upstreamBranch: null },
  ]);
  expect(pullRequestTargets(null)).toEqual([]);
});
