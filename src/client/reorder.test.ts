import { DEFAULT_USAGE_PROVIDERS } from "../shared/usage-providers";
import { DEFAULT_MCP_SETTINGS } from "../shared/mcp";
import { expect, test } from "bun:test";
import type { AppState, WorkspaceState } from "../server/herdr/state";
import {
  afterResponse,
  intendedGroups,
  intendedWorkspaces,
  isSettled,
  moveIds,
  newIntent,
  orderShifted,
  type ReorderIntent,
  type StreamView,
} from "./reorder";
import type { ActiveGroup } from "./scope";

function workspace(id: string, options: { repo?: string; linked?: boolean } = {}): WorkspaceState {
  return {
    id,
    label: id,
    path: null,
    agentStatus: "idle",
    focused: false,
    worktree:
      options.repo === undefined
        ? null
        : {
            repoName: options.repo,
            repoRoot: `/work/${options.repo}`,
            checkoutPath: `/work/${id}`,
            isLinkedWorktree: options.linked === true,
            managed: true,
          },
    tabs: [],
  };
}

function stateOf(workspaces: readonly WorkspaceState[], version = 1): AppState {
  return {
    focusedWorkspaceId: null,
    focusedTabId: null,
    focusedPaneId: null,
    workspaces: [...workspaces],
    times: { workingSince: {}, finishedAt: {} },
    activeOrder: [],
    usageProviders: DEFAULT_USAGE_PROVIDERS,
    mcp: DEFAULT_MCP_SETTINGS,
    usage: [],
    version,
  };
}

function group(id: string): ActiveGroup {
  return { workspace: workspace(id), rows: [], counts: { blocked: 0, working: 0, done: 0 } };
}

const ids = (items: readonly WorkspaceState[] | null) => items?.map((item) => item.id) ?? null;
const bands = (items: readonly ActiveGroup[] | null) =>
  items?.map((item) => item.workspace.id) ?? null;

const live: StreamView = { epoch: 1, current: true, version: 5 };

function intent(overrides: Partial<ReorderIntent> = {}): ReorderIntent {
  return { ...newIntent(["w3"], "w1", live), ...overrides };
}

test("an intent moves the block before its anchor the way Herdr does", () => {
  expect(moveIds(["w1", "w2", "w3", "w4"], ["w3", "w4"], "w1")).toEqual(["w3", "w4", "w1", "w2"]);
  expect(moveIds(["w1", "w2", "w3"], ["w1"], null)).toEqual(["w2", "w3", "w1"]);
});

test("an intent cannot be applied once the moved block or its anchor is gone", () => {
  expect(moveIds(["w1", "w2"], ["w3"], "w1")).toBeNull();
  expect(moveIds(["w2", "w3"], ["w3"], "w1")).toBeNull();
  // 末尾への移動は落とし先が無くても当てられる。
  expect(moveIds(["w2", "w3"], ["w3"], null)).toEqual(["w2", "w3"]);
});

test("the moved block keeps its place while an unrelated space closes", () => {
  const before = stateOf([workspace("w1"), workspace("w2"), workspace("w3"), workspace("w4")]);
  const moving = intent({ moved: ["w4"], before: "w2" });
  expect(ids(intendedWorkspaces(before, moving))).toEqual(["w1", "w4", "w2", "w3"]);

  const closed = stateOf([workspace("w1"), workspace("w2"), workspace("w4")]);
  expect(ids(intendedWorkspaces(closed, moving))).toEqual(["w1", "w4", "w2"]);
});

test("members of a moved repository block that are still open move together", () => {
  const state = stateOf([
    workspace("w1"),
    workspace("w2", { repo: "acme" }),
    workspace("w3", { repo: "acme", linked: true }),
  ]);

  const moving = intent({ moved: ["w2", "w3"], before: "w1" });

  expect(ids(intendedWorkspaces(state, moving))).toEqual(["w2", "w3", "w1"]);
});

test("a space that joins the moved block after the commit moves with it", () => {
  // acme を末尾へ動かしている間に、acme の新しいワークツリー w4 ができ、その後ろに w5 が増えた。
  const state = stateOf([
    workspace("w2"),
    workspace("w4", { repo: "acme", linked: true }),
    workspace("w1", { repo: "acme" }),
    workspace("w3"),
    workspace("w5"),
  ]);

  const moving = intent({ moved: ["w1"], before: null });

  expect(ids(intendedWorkspaces(state, moving))).toEqual(["w2", "w3", "w5", "w4", "w1"]);
});

test("the moved block lands before whichever member now leads the anchor block", () => {
  // w3 を acme（先頭 w1）の前へ動かしている間に、別の端末で w4 が w1 の前へ動いた。
  const state = stateOf([
    workspace("w4", { repo: "acme", linked: true }),
    workspace("w1", { repo: "acme" }),
    workspace("w3"),
  ]);

  expect(ids(intendedWorkspaces(state, intent({ moved: ["w3"], before: "w1" })))).toEqual([
    "w3",
    "w4",
    "w1",
  ]);
});

test("an intent whose block and anchor end up in one block is dropped", () => {
  // 落とし先の w3 が、動かしている acme の束に入った。前後を決められない。
  const state = stateOf([
    workspace("w1", { repo: "acme" }),
    workspace("w2"),
    workspace("w3", { repo: "acme", linked: true }),
  ]);

  expect(intendedWorkspaces(state, intent({ moved: ["w1"], before: "w3" }))).toBeNull();
});

test("an active band moves before its anchor and is dropped once it leaves the list", () => {
  const groups = [group("w1"), group("w2"), group("w3")];

  expect(bands(intendedGroups(groups, intent({ moved: ["w1"], before: null })))).toEqual([
    "w2",
    "w3",
    "w1",
  ]);
  // エージェントがいなくなった帯は一覧から消える。ワークスペースが残っていても当てない。
  expect(
    intendedGroups([group("w2"), group("w3")], intent({ moved: ["w1"], before: null })),
  ).toBeNull();
});

test("an intent stays until the state at the answered version is on screen", () => {
  const answered = afterResponse(intent(), { ok: true, version: 7 });

  expect(answered?.confirmAt).toBe(7);
  expect(isSettled(answered as ReorderIntent, { ...live, version: 6 })).toBe(false);
  expect(isSettled(answered as ReorderIntent, { ...live, version: 7 })).toBe(true);
});

test("a pending intent is not settled by any version before the answer", () => {
  expect(isSettled(intent(), { ...live, version: 99 })).toBe(false);
});

test("versions are only compared on a state from the current connection", () => {
  const answered = afterResponse(intent(), { ok: true, version: 7 }) as ReorderIntent;

  // 初回の取得や前の接続の状態を描いている間は、版が大きくても外さない。
  expect(isSettled(answered, { ...live, current: false, version: 9 })).toBe(false);
});

test("an intent is dropped when the connection it was made on goes away", () => {
  expect(isSettled(intent(), { ...live, epoch: 2 })).toBe(true);
});

test("an answer without a version, a failure or an unmatched intent releases at once", () => {
  expect(afterResponse(intent(), { ok: true, version: null })).toBeNull();
  expect(afterResponse(intent(), { ok: false })).toBeNull();
  // 確定した時点でこの接続の状態を描いていなければ、受けた版を照合しない。
  const unmatched = newIntent(["w3"], "w1", { ...live, current: false });
  expect(afterResponse(unmatched, { ok: true, version: 7 })).toBeNull();
});

test("a release only animates when the blocks that stayed changed their order", () => {
  expect(orderShifted(["a", "d", "b", "c"], ["a", "d", "b", "c"])).toBe(false);
  // 動かした d 自身が消えても、残った並びは同じ。
  expect(orderShifted(["a", "d", "b", "c"], ["a", "b", "c"])).toBe(false);
  // 落とし先の b が消え、d がサーバーの位置へ戻る。
  expect(orderShifted(["a", "d", "c"], ["a", "c", "d"])).toBe(true);
  // 増えた帯は比べない。
  expect(orderShifted(["b", "c", "a"], ["b", "c", "a", "d"])).toBe(false);
});
