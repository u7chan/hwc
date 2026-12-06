import { expect, test } from "bun:test";
import type { PaneState, WorkspaceState, WorktreeState } from "../server/herdr/state";
import {
  agentGlyph,
  paneDisplayName,
  placeChip,
  pullRequestLabel,
  pullRequestTone,
  shortenBranchName,
  shortenPath,
  shortenPaneName,
  shortenSpaceName,
  statusLabel,
  statusTone,
  tabLabel,
  tabLabelText,
} from "./labels";
import { state } from "./select.test-helpers";

test("a place chip shows only the parent space", () => {
  expect(placeChip("hwc", "silver-harbor-4da7")).toEqual({ parent: "hwc" });
  // 作成元が無ければ、場所はタブ列が言うのでチップは出さない。
  expect(placeChip(null, "hwc")).toBeNull();
  expect(placeChip("", "hwc")).toBeNull();
  // 同じ名前のスペースを作成元にしていたら、繰り返さない。
  expect(placeChip("hwc", "hwc")).toBeNull();
  // 見出しからペイン名を落としたので、親がペイン名と同じでも意味を持つ。
  // 現在のスペースと違えば出す。
  expect(placeChip("silver-harbor-4da7", "hwc")).toEqual({ parent: "silver-harbor-4da7" });
});

test("status maps to a tone and a label", () => {
  expect(statusTone("working")).toBe("active");
  expect(statusTone("blocked")).toBe("attention");
  expect(statusTone("done")).toBe("success");
  expect(statusTone("idle")).toBe("neutral");
  expect(statusTone("unknown")).toBe("neutral");

  expect(statusLabel("working")).toBe("実行中");
  expect(statusLabel("blocked")).toBe("要対応");
  expect(statusLabel("done")).toBe("完了");
  expect(statusLabel("idle")).toBe("待機");
  expect(statusLabel("unknown")).toBe("不明");
});

test("agentGlyph picks the icon for a known agent", () => {
  expect(agentGlyph("pi")).toBe("pi");
  expect(agentGlyph("claude")).toBe("claude");
  expect(agentGlyph("codex")).toBe("codex");
  expect(agentGlyph("opencode")).toBe("opencode");
  expect(agentGlyph("agy")).toBe("agy");
});

test("agentGlyph matches the agent name loosely", () => {
  expect(agentGlyph("Claude Code")).toBe("claude");
  expect(agentGlyph("openai-codex")).toBe("codex");
  expect(agentGlyph("Antigravity CLI")).toBe("agy");
  // 短い名前は部分一致にしない。
  expect(agentGlyph("magyar")).toBe("generic");
  expect(agentGlyph(null)).toBe("generic");
  expect(agentGlyph("vim")).toBe("generic");
});

// 名前の規則は 1 つ。タブと一覧の 1 段目は、すべてこの値から作る。
test("the display name uses the Herdr label, then the agent, then the terminal title", () => {
  const base: PaneState = {
    id: "w1:p9",
    title: null,
    label: null,
    agent: null,
    agentStatus: "idle",
    focused: false,
    chat: false,
  };
  const cases: readonly [string, Partial<PaneState>, string][] = [
    ["label", { label: "impl", agent: "pi", title: "π - hwc" }, "impl"],
    // 端末タイトルは同じリポジトリのペインで同じ値になるので、エージェント名を先に採る。
    // この組み合わせで、エージェント名が端末タイトルより先に来ることを固定する。
    ["agent over the title", { agent: "pi", title: "π - hwc" }, "pi"],
    ["agent without a title", { agent: "claude" }, "claude"],
    ["title without a label or an agent", { title: "π - hwc" }, "hwc"],
    ["the Claude mark in the title", { title: "OC | Single letter a" }, "Single letter a"],
    ["a title that is only the mark", { title: "π - " }, "シェル"],
    ["a shell without a name", {}, "シェル"],
  ];

  for (const [name, pane, expected] of cases) {
    expect({ name, value: paneDisplayName({ ...base, ...pane }) }).toEqual({
      name,
      value: expected,
    });
  }
});

test("a shell without a name is called シェル, not its pane id", () => {
  const base: PaneState = {
    id: "w1:p9",
    title: null,
    label: null,
    agent: null,
    agentStatus: "idle",
    focused: false,
    chat: false,
  };

  expect(paneDisplayName(base)).toBe("シェル");
  expect(paneDisplayName({ ...base, label: "notes" })).toBe("notes");
});

// 一覧の行・タブは、同じペインに同じ名前を出す。経路で違うのは入力だけで、変換は 1 つ。
test("a tab shows the display name", () => {
  const pane: PaneState = {
    id: "w1:p9",
    title: "π - feat-client-api-connection",
    label: null,
    agent: "pi",
    agentStatus: "idle",
    focused: false,
    chat: false,
  };

  expect(shortenPaneName(paneDisplayName(pane), state.workspaces[0]!)).toBe("pi");
});

test("a tab prefixes the space name only when spaces are mixed", () => {
  // 1 スペースだけなら前置きしない。
  expect(tabLabel("acme-dashboard", "review", false)).toEqual({ space: null, name: "review" });
  // 複数のスペースが並ぶときは `space › name`。
  expect(tabLabel("acme-dashboard", "review", true)).toEqual({
    space: "acme-dashboard",
    name: "review",
  });
  // 名前がスペース名と同じなら、繰り返さない。リンクされた worktree の `worktree-foo` →
  // `foo` は、この一致で前置きが消える。
  expect(tabLabel("hwc", "hwc", true)).toEqual({ space: null, name: "hwc" });
  // 長いスペース名はここでは切らない。幅に合わせた省略は CSS が行う。
  expect(tabLabel("lucky-meadow-5f6c", "pi", true)).toEqual({
    space: "lucky-meadow-5f6c",
    name: "pi",
  });
  // 実行中のコマンドは名前として前置きの後ろに出る。
  expect(tabLabel("acme-dashboard", "bun 30000", true)).toEqual({
    space: "acme-dashboard",
    name: "bun 30000",
  });
  expect(tabLabelText({ space: null, name: "pi" })).toBe("pi");
  expect(tabLabelText({ space: "acme-dashboard", name: "review" })).toBe("acme-dashboard › review");
});

test("an active row shows the display name without the place", () => {
  const base: PaneState = {
    id: "w1:p9",
    title: "π - hwc",
    label: null,
    agent: "pi",
    agentStatus: "idle",
    focused: false,
    chat: false,
  };

  expect(shortenPaneName(paneDisplayName(base), state.workspaces[0]!)).toBe("pi");
  // 帯がスペース名を持つので、行では名前の先頭から場所の部分を落とす。
  expect(
    shortenPaneName(
      paneDisplayName({ ...base, agent: null, title: "π - hwc-api" }),
      state.workspaces[0]!,
    ),
  ).toBe("api");
});

test("a long path keeps the tail that identifies the place", () => {
  expect(shortenPath("/srv/app")).toBe("/srv/app");
  expect(shortenPath("/home/dev/.herdr/worktrees/hwc/worktree-silver-cloud-c4cf")).toBe(
    "…/hwc/worktree-silver-cloud-c4cf",
  );
  expect(shortenPath("/home/example/work/acme-dashboard/worktrees/feature-empty-state")).toBe(
    "…/worktrees/feature-empty-state",
  );
});

test("a linked worktree drops the generated prefix where the name is short", () => {
  const worktree: WorktreeState = {
    repoName: "hwc",
    repoRoot: "/srv/hwc",
    checkoutPath: "/srv/worktrees/hwc/x",
    isLinkedWorktree: true,
    managed: true,
  };
  const linked = (label: string, value: WorktreeState | null = worktree): WorkspaceState => ({
    ...state.workspaces[0],
    label,
    worktree: value,
  });

  expect(shortenSpaceName(linked("worktree-silver-cloud-c4cf"))).toBe("silver-cloud-c4cf");
  expect(shortenPaneName("worktree-silver-cloud-c4cf", linked("worktree-silver-cloud-c4cf"))).toBe(
    "silver-cloud-c4cf",
  );
  // 端末タイトルが名前に出るのは、ラベルもエージェントも無いシェルだけ。このペインの端末
  // タイトルはスペース名と同じになる。一覧の行も、タブと同じく、帯が持つ `worktree-` を
  // 繰り返さない。
  const shell: PaneState = {
    id: "w9:p1",
    title: "worktree-silver-cloud-c4cf",
    label: null,
    agent: null,
    agentStatus: "idle",
    focused: false,
    chat: false,
  };
  expect(shortenPaneName(paneDisplayName(shell), linked("worktree-silver-cloud-c4cf"))).toBe(
    "silver-cloud-c4cf",
  );
  // ペインに付いた別名はそのまま。
  expect(shortenPaneName("pr-review", linked("worktree-silver-cloud-c4cf"))).toBe("pr-review");
  // ユーザーが付けた名前、Herdr の生成規則に合わない名前はそのまま。
  expect(shortenSpaceName(linked("review"))).toBe("review");
  expect(shortenSpaceName(linked("worktree-"))).toBe("worktree-");
  // リポジトリ本体と、worktree を持たないスペースは対象外。
  expect(shortenSpaceName(linked("worktree-x", null))).toBe("worktree-x");
  expect(shortenSpaceName(linked("worktree-x", { ...worktree, isLinkedWorktree: false }))).toBe(
    "worktree-x",
  );

  // ブランチも同じく、linked worktree の `worktree/` だけを表示から落とす。
  expect(shortenBranchName(linked("x"), "worktree/quiet-stone-1bb5")).toBe("quiet-stone-1bb5");
  expect(shortenBranchName(linked("x"), "feat/quiet-stone")).toBe("feat/quiet-stone");
  expect(shortenBranchName(linked("x", null), "worktree/quiet-stone-1bb5")).toBe(
    "worktree/quiet-stone-1bb5",
  );
  expect(
    shortenBranchName(linked("x", { ...worktree, isLinkedWorktree: false }), "worktree/x"),
  ).toBe("worktree/x");
  // 落とした結果が空なら元のブランチを使う。
  expect(shortenBranchName(linked("x"), "worktree/")).toBe("worktree/");
});

test("a long path without a separator in the tail keeps its last characters", () => {
  const name = "a".repeat(40);
  expect(shortenPath(`/${name}`)).toBe(`…${name.slice(-35)}`);

  // 絵文字を途中で割らない。
  const emoji = "📁".repeat(40);
  expect(shortenPath(`/${emoji}`)).toBe(`…${emoji.slice(0, 35 * 2)}`);
});

test("a pane name drops the place the band and the tab column already carry", () => {
  const space = (label: string): WorkspaceState => ({ ...state.workspaces[0]!, label });
  // 帯とタブ列が場所を言うので、名前は残りだけを出す。区切りは一緒に落とす。
  expect(shortenPaneName("demo-live-thinking-review", space("demo-live-thinking"))).toBe("review");
  expect(shortenPaneName("demo-live-thinking/impl", space("demo-live-thinking"))).toBe("impl");
  expect(shortenPaneName("demo-live-thinking_ui", space("demo-live-thinking"))).toBe("ui");
  expect(shortenPaneName("review-demo-live-thinking", space("demo-live-thinking"))).toBe("review");
  expect(shortenPaneName("review.demo-live-thinking", space("demo-live-thinking"))).toBe("review");
  // 大文字小文字が違っても同じ場所。
  expect(shortenPaneName("demo-live-review", space("Demo-Live"))).toBe("review");
});

test("a pane keeps its name when nothing is left after the space name", () => {
  const space = (label: string): WorkspaceState => ({ ...state.workspaces[0]!, label });
  // 落とした結果が空なら元の名前を使う。名前が消えるよりは繰り返す。
  expect(shortenPaneName("demo-live", space("demo-live"))).toBe("demo-live");
  expect(shortenPaneName("demo-live-", space("demo-live"))).toBe("demo-live-");
  // 区切りを挟まずに始まるだけの名前は、別の名前として扱う。
  expect(shortenPaneName("demolition", space("demo"))).toBe("demolition");
  // スペース名が無ければ何も落とさない。
  expect(shortenPaneName("review", space(""))).toBe("review");
});

test("the list shows a chip for open and merged, and none for closed", () => {
  // マージ後もワークツリーは残る。終わったタスクを取り違えないよう、merged にも印を出す。
  expect(pullRequestTone("OPEN")).toBe("open");
  expect(pullRequestTone("MERGED")).toBe("merged");
  expect(pullRequestTone("CLOSED")).toBeNull();
});

test("the merged chip says the state when read aloud", () => {
  const pullRequest = {
    number: 481,
    url: "https://github.com/example/acme-dashboard/pull/481",
    title: "Add an empty state to the dashboard",
    headRefOid: "0123456789abcdef0123456789abcdef01234567",
  };

  expect(pullRequestLabel({ ...pullRequest, state: "OPEN" })).toBe("PR #481 を GitHub で開く");
  expect(pullRequestLabel({ ...pullRequest, state: "MERGED" })).toBe(
    "PR #481（マージ済み）を GitHub で開く",
  );
});
