import { afterEach, expect, test } from "bun:test";
import {
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rm,
  symlink,
  utimes,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  createBranchReader,
  createGitClient,
  parseBranchHead,
  parseDefaultBranch,
  parseGitDirFile,
  parseGitRepo,
  parseIgnoredPaths,
  parseRemoteUrls,
  pickGitHubRepoUrl,
  readBranch,
  readIgnoredPaths,
} from "./git";

const GITHUB_REMOTE = [
  "origin\thttps://github.com/o/r.git (fetch)",
  "origin\thttps://github.com/o/r.git (push)",
  "",
].join("\n");

const made: string[] = [];

async function dir(): Promise<string> {
  const path = await mkdtemp(join(tmpdir(), "hwc-git-"));
  made.push(path);
  return path;
}

afterEach(async () => {
  for (const path of made.splice(0)) await rm(path, { recursive: true, force: true });
});

test("a checked out branch comes from the head file", () => {
  expect(parseBranchHead("ref: refs/heads/main\n")).toBe("main");
  expect(parseBranchHead("ref: refs/heads/feat/paste-images\n")).toBe("feat/paste-images");
  // detached HEAD はブランチではない。
  expect(parseBranchHead("0123456789abcdef\n")).toBeNull();
  expect(parseBranchHead("ref: refs/tags/v1\n")).toBeNull();
});

test("a linked worktree points at its own git dir", () => {
  expect(parseGitDirFile("gitdir: /repo/.git/worktrees/wt\n")).toBe("/repo/.git/worktrees/wt");
  expect(parseGitDirFile("nonsense")).toBeNull();
});

test("a plain checkout reads .git/HEAD", async () => {
  const root = await dir();
  await mkdir(join(root, ".git"));
  await writeFile(join(root, ".git", "HEAD"), "ref: refs/heads/main\n");
  expect(await readBranch(root)).toBe("main");
});

test("a linked worktree follows the gitdir file", async () => {
  const root = await dir();
  const gitDir = join(root, "store", "worktrees", "wt");
  await mkdir(gitDir, { recursive: true });
  await writeFile(join(gitDir, "HEAD"), "ref: refs/heads/feat/tree\n");
  const checkout = join(root, "checkout");
  await mkdir(checkout);
  await writeFile(join(checkout, ".git"), `gitdir: ${gitDir}\n`);
  expect(await readBranch(checkout)).toBe("feat/tree");
});

test("a subdirectory of a checkout keeps the branch", async () => {
  const root = await dir();
  await mkdir(join(root, ".git"));
  await writeFile(join(root, ".git", "HEAD"), "ref: refs/heads/main\n");
  const sub = join(root, "src", "client");
  await mkdir(sub, { recursive: true });
  expect(await readBranch(sub)).toBe("main");
});

test("a relative place is never read", async () => {
  expect(await readBranch("")).toBeNull();
  expect(await readBranch("relative/dir")).toBeNull();
});

test("a place without git has no branch", async () => {
  const root = await dir();
  expect(await readBranch(root)).toBeNull();
});

test("repo facts come from the checkout root and common git dir", () => {
  expect(parseGitRepo("/repo\n/repo/.git\n.git\n", "/repo")).toEqual({
    repoName: "repo",
    repoRoot: "/repo",
    isLinkedWorktree: false,
  });
  expect(parseGitRepo("/repo\n/repo/.git\n../.git\n", "/repo/src")).toEqual({
    repoName: "repo",
    repoRoot: "/repo",
    isLinkedWorktree: false,
  });
});

test("a linked worktree takes the name of its main repository", () => {
  expect(parseGitRepo("/work/wt\n/repo/.git/worktrees/wt\n/repo/.git\n", "/work/wt")).toEqual({
    repoName: "repo",
    repoRoot: "/repo",
    isLinkedWorktree: true,
  });
});

test("a submodule keeps its own root instead of looking like a linked worktree", () => {
  expect(
    parseGitRepo("/repo/sub\n/repo/.git/modules/sub\n/repo/.git/modules/sub\n", "/repo/sub"),
  ).toEqual({
    repoName: "sub",
    repoRoot: "/repo/sub",
    isLinkedWorktree: false,
  });
});

test("incomplete repo facts are ignored", () => {
  expect(parseGitRepo("", "/repo")).toBeNull();
  expect(parseGitRepo("/repo\n/repo/.git\n", "/repo")).toBeNull();
  // ルートにリポジトリ名が無い場合は使わない。
  expect(parseGitRepo("/\n/.git\n/.git\n", "/")).toBeNull();
});

test("the reader keeps the branch for a moment instead of reading every time", async () => {
  const root = await dir();
  await mkdir(join(root, ".git"));
  await writeFile(join(root, ".git", "HEAD"), "ref: refs/heads/main\n");
  let at = 0;
  const read = createBranchReader({ ttlMs: 1_000, now: () => at });

  expect(await read(root)).toBe("main");
  await writeFile(join(root, ".git", "HEAD"), "ref: refs/heads/other\n");
  at = 500;
  expect(await read(root)).toBe("main");
  at = 1_500;
  expect(await read(root)).toBe("other");
});

test("the reader drops a cached branch when the checkout is invalidated", async () => {
  const root = await dir();
  await mkdir(join(root, ".git"));
  await writeFile(join(root, ".git", "HEAD"), "0123456789abcdef\n");
  const read = createBranchReader({ ttlMs: 1_000, now: () => 0 });

  expect(await read(root)).toBeNull();
  await writeFile(join(root, ".git", "HEAD"), "ref: refs/heads/main\n");
  expect(await read(root)).toBeNull();
  read.invalidate?.(root);
  expect(await read(root)).toBe("main");
});

test("the repo reader fills the checkout from git and caches it", async () => {
  let at = 0;
  const calls: string[][] = [];
  const client = createGitClient({
    ttlMs: 1_000,
    now: () => at,
    runRead: async (_path, args) => {
      calls.push(args);
      return "/repo\n/repo/.git\n.git\n";
    },
  });

  expect(await client.readRepo("/repo")).toEqual({
    repoName: "repo",
    repoRoot: "/repo",
    isLinkedWorktree: false,
  });
  expect(calls).toEqual([
    ["rev-parse", "--show-toplevel", "--absolute-git-dir", "--git-common-dir"],
  ]);

  at = 500;
  expect(await client.readRepo("/repo")).not.toBeNull();
  expect(calls).toHaveLength(1);

  at = 1_500;
  await client.readRepo("/repo");
  expect(calls).toHaveLength(2);
});

test("a symlinked checkout is not mistaken for a linked worktree", async () => {
  const root = await dir();
  const app = join(root, "app");
  await mkdir(app);
  const link = join(root, "link");
  await symlink(app, link);
  const client = createGitClient({
    runRead: async () => `${app}\n${join(app, ".git")}\n.git\n`,
  });

  expect(await client.readRepo(link)).toEqual({
    repoName: "app",
    repoRoot: app,
    isLinkedWorktree: false,
  });
});

test("a git failure leaves the repo empty and does not throw", async () => {
  const client = createGitClient({
    runRead: async () => {
      throw new Error("not a repository");
    },
  });

  expect(await client.readRepo("/not-a-repo")).toBeNull();
});

test("invalidate drops the cached repo facts", async () => {
  let reads = 0;
  const client = createGitClient({
    runRead: async () => {
      reads += 1;
      return "/repo\n/repo/.git\n.git\n";
    },
  });

  await client.readRepo("/repo");
  client.invalidate("/repo");
  await client.readRepo("/repo");

  expect(reads).toBe(2);
});

test("the sync reader parses the upstream and its divergence", async () => {
  const calls: string[][] = [];
  const client = createGitClient({
    runRead: async (_path, args) => {
      calls.push(args);
      if (args[0] === "remote") return GITHUB_REMOTE;
      return "origin/main\t[ahead 1, behind 2]\trefs/remotes/origin/main\torigin\n";
    },
  });

  expect(await client.read({ checkoutPath: "/repo", branch: "main" })).toEqual({
    upstream: "origin/main",
    upstreamBranch: "main",
    ahead: 1,
    behind: 2,
    hasRemote: true,
    repoUrl: "https://github.com/o/r",
  });
  expect(calls).toEqual([
    ["remote", "-v"],
    [
      "for-each-ref",
      "--format=%(upstream:short)\t%(upstream:track)\t%(upstream)\t%(upstream:remotename)",
      "refs/heads/main",
    ],
  ]);
});

// PR はローカル名ではなく push 先の名前で作られることがある。ワークツリーの自動生成名の
// ままでも、upstream から push 先の名前を読めるようにしておく（docs/adr/git-github.md）。
test("the sync reader reports the pushed branch even when the local name differs", async () => {
  const client = createGitClient({
    runRead: async (_path, args) =>
      args[0] === "remote"
        ? GITHUB_REMOTE
        : "origin/feat/pushed\t\trefs/remotes/origin/feat/pushed\torigin\n",
  });

  expect(await client.read({ checkoutPath: "/repo", branch: "worktree/silver-meadow" })).toEqual({
    upstream: "origin/feat/pushed",
    upstreamBranch: "feat/pushed",
    ahead: 0,
    behind: 0,
    hasRemote: true,
    repoUrl: "https://github.com/o/r",
  });
});

test("a branch without an upstream keeps the remote but has no counts", async () => {
  const client = createGitClient({
    runRead: async (_path, args) => (args[0] === "remote" ? GITHUB_REMOTE : ""),
  });

  expect(await client.read({ checkoutPath: "/repo", branch: "feat/new" })).toEqual({
    upstream: null,
    upstreamBranch: null,
    ahead: 0,
    behind: 0,
    hasRemote: true,
    repoUrl: "https://github.com/o/r",
  });
});

test("a repo without a remote is still readable", async () => {
  const client = createGitClient({
    runRead: async (_path, args) =>
      args[0] === "remote" ? "" : "origin/main\t\trefs/remotes/origin/main\torigin\n",
  });

  expect(await client.read({ checkoutPath: "/repo", branch: "main" })).toEqual({
    upstream: "origin/main",
    upstreamBranch: "main",
    ahead: 0,
    behind: 0,
    hasRemote: false,
    repoUrl: null,
  });
});

test("a non-GitHub remote keeps the remote but has no repository URL", async () => {
  const client = createGitClient({
    runRead: async (_path, args) =>
      args[0] === "remote"
        ? "origin\thttps://gitlab.com/o/r.git (fetch)\n"
        : "origin/main\t\trefs/remotes/origin/main\torigin\n",
  });

  expect(await client.read({ checkoutPath: "/repo", branch: "main" })).toEqual({
    upstream: "origin/main",
    upstreamBranch: "main",
    ahead: 0,
    behind: 0,
    hasRemote: true,
    repoUrl: null,
  });
});

test("the sync reader caches per checkout and branch", async () => {
  let at = 0;
  let reads = 0;
  const client = createGitClient({
    ttlMs: 1_000,
    now: () => at,
    runRead: async (_path, args) => {
      reads += 1;
      return args[0] === "remote"
        ? GITHUB_REMOTE
        : "origin/main\t[ahead 1]\trefs/remotes/origin/main\torigin\n";
    },
  });

  await client.read({ checkoutPath: "/repo", branch: "main" });
  await client.read({ checkoutPath: "/repo", branch: "main" });
  expect(reads).toBe(2);

  at = 500;
  await client.read({ checkoutPath: "/repo", branch: "main" });
  expect(reads).toBe(2);

  at = 1_500;
  await client.read({ checkoutPath: "/repo", branch: "main" });
  expect(reads).toBe(4);

  await client.read({ checkoutPath: "/repo", branch: "other" });
  expect(reads).toBe(6);
});

test("invalidate drops the cached sync of a checkout", async () => {
  let reads = 0;
  const client = createGitClient({
    runRead: async (_path, args) => {
      reads += 1;
      return args[0] === "remote" ? GITHUB_REMOTE : "origin/main\t\n";
    },
  });

  await client.read({ checkoutPath: "/repo", branch: "main" });
  client.invalidate("/repo");
  await client.read({ checkoutPath: "/repo", branch: "main" });

  expect(reads).toBe(4);
});

test("a read that overlaps an invalidate does not cache its stale result", async () => {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  let reads = 0;
  const client = createGitClient({
    runRead: async (_path, args) => {
      reads += 1;
      if (args[0] === "remote") return GITHUB_REMOTE;
      // 最初の for-each-ref だけを遅らせ、読み取り中に invalidate を割り込ませる。
      if (reads === 2) await gate;
      return reads <= 2
        ? "origin/main\t[ahead 1, behind 2]\trefs/remotes/origin/main\torigin\n"
        : "origin/main\t[ahead 1]\trefs/remotes/origin/main\torigin\n";
    },
  });

  const pending = client.read({ checkoutPath: "/repo", branch: "main" });
  // read() は開始時に世代を取っている。invalidate を先に進めても、
  // 遅れて解決した古い値をキャッシュへ戻してはいけない。
  client.invalidate("/repo");
  release();

  expect(await pending).toEqual({
    upstream: "origin/main",
    upstreamBranch: "main",
    ahead: 1,
    behind: 2,
    hasRemote: true,
    repoUrl: "https://github.com/o/r",
  });
  expect(await client.read({ checkoutPath: "/repo", branch: "main" })).toEqual({
    upstream: "origin/main",
    upstreamBranch: "main",
    ahead: 1,
    behind: 0,
    hasRemote: true,
    repoUrl: "https://github.com/o/r",
  });
});

test("a git read failure yields no sync and does not throw", async () => {
  const client = createGitClient({
    runRead: async () => {
      throw new Error("git is not installed");
    },
  });

  expect(await client.read({ checkoutPath: "/repo", branch: "main" })).toBeNull();
});

test("a relative checkout is never read", async () => {
  let called = false;
  const client = createGitClient({
    runRead: async () => {
      called = true;
      return "";
    },
  });

  expect(await client.read({ checkoutPath: "repo", branch: "main" })).toBeNull();
  expect(called).toBe(false);
});

test("remote URLs are read once per remote and prefer fetch", () => {
  const remotes = parseRemoteUrls(
    [
      "origin\thttps://github.com/o/r-fork.git (push)",
      "origin\thttps://github.com/o/r.git (fetch)",
      "upstream\tgit@github.com:o/r.git (fetch)",
      "",
    ].join("\n"),
  );

  expect([...remotes]).toEqual([
    ["origin", "https://github.com/o/r.git"],
    ["upstream", "git@github.com:o/r.git"],
  ]);
});

test("origin wins, otherwise the first GitHub remote is used", () => {
  expect(
    pickGitHubRepoUrl(
      new Map([
        ["origin", "https://github.com/o/r.git"],
        ["upstream", "https://github.com/upstream/r.git"],
      ]),
    ),
  ).toBe("https://github.com/o/r");
  expect(
    pickGitHubRepoUrl(
      new Map([
        ["origin", "https://gitlab.com/o/r.git"],
        ["upstream", "git@github.com:upstream/r.git"],
      ]),
    ),
  ).toBe("https://github.com/upstream/r");
  expect(
    pickGitHubRepoUrl(
      new Map([
        ["origin", "https://gitlab.com/o/r.git"],
        ["local", "/home/u7dev/r"],
      ]),
    ),
  ).toBeNull();
});

test("fetch and pull use the expected git commands", async () => {
  const actions: string[][] = [];
  const client = createGitClient({
    runAction: async (_path, args) => {
      actions.push(args);
    },
  });

  await client.fetch("/repo");
  await client.pull("/repo");

  expect(actions).toEqual([["fetch"], ["pull", "--ff-only"]]);
});

test("the default branch is the one origin/HEAD points to", () => {
  expect(parseDefaultBranch("refs/remotes/origin/main\n")).toBe("main");
  // ブランチ名の "/" は残す。
  expect(parseDefaultBranch("refs/remotes/origin/release/1.0\n")).toBe("release/1.0");
  expect(parseDefaultBranch("refs/remotes/upstream/main\n")).toBeNull();
  expect(parseDefaultBranch("refs/remotes/origin/\n")).toBeNull();
  // git switch がオプションとして読んでしまう名前は渡さない。
  expect(parseDefaultBranch("refs/remotes/origin/--detach\n")).toBeNull();
  expect(parseDefaultBranch("")).toBeNull();
});

// 切り替えの前提を読む git を差し替える。読みの引数ごとに答えを返す。
function switchClient(options: {
  head?: string | null;
  contains?: string | Error;
  originHead?: string | Error;
  switchError?: Error;
}) {
  const reads: string[][] = [];
  const actions: string[][] = [];
  const client = createGitClient({
    readHead: async () => options.head ?? null,
    runRead: async (_path, args) => {
      reads.push(args);
      const answer =
        args[0] === "for-each-ref" ? (options.contains ?? "refs/heads/main\n") : options.originHead;
      if (answer === undefined || answer instanceof Error) throw answer ?? new Error("not set");
      return answer;
    },
    runAction: async (_path, args) => {
      actions.push(args);
      if (options.switchError !== undefined) throw options.switchError;
    },
  });
  return { client, reads, actions };
}

test("a detached checkout switches to the branch origin/HEAD points to", async () => {
  const { client, actions } = switchClient({ originHead: "refs/remotes/origin/develop\n" });

  expect(await client.switchToDefaultBranch("/repo")).toEqual({ ok: true });
  // 差分を捨てる・持ち越す指定はしない。衝突するかどうかは git が決める。
  expect(actions).toEqual([["switch", "develop"]]);
});

test("the default branch falls back to main without origin/HEAD", async () => {
  const { client, actions } = switchClient({ originHead: new Error("not a symbolic ref") });

  expect(await client.switchToDefaultBranch("/repo")).toEqual({ ok: true });
  expect(actions).toEqual([["switch", "main"]]);
});

test("a checkout already on a branch is not switched", async () => {
  const { client, reads, actions } = switchClient({ head: "feat/x" });

  expect(await client.switchToDefaultBranch("/repo")).toEqual({
    ok: false,
    error: "not_detached",
  });
  expect(reads).toEqual([]);
  expect(actions).toEqual([]);
});

test("a commit that no branch holds is not left behind", async () => {
  const { client, actions } = switchClient({ contains: "" });

  expect(await client.switchToDefaultBranch("/repo")).toEqual({
    ok: false,
    error: "no_branch_contains_head",
  });
  expect(actions).toEqual([]);
});

test("a failed read of the containing branches is not reported as having none", async () => {
  const { client, actions } = switchClient({ contains: new Error("timed out") });

  expect(await client.switchToDefaultBranch("/repo")).toEqual({
    ok: false,
    error: "git_unavailable",
  });
  expect(actions).toEqual([]);
});

test("a switch that git refuses fails", async () => {
  const { client } = switchClient({ switchError: new Error("conflict") });

  expect(await client.switchToDefaultBranch("/repo")).toEqual({
    ok: false,
    error: "git_switch_failed",
  });
});

// 引数の組み立てが実際の git で通ることを確かめる。差し替えでは見えない。
async function git(cwd: string, ...args: string[]): Promise<string> {
  const child = Bun.spawn(
    [
      "git",
      "-c",
      "user.email=hwc@example.com",
      "-c",
      "user.name=hwc",
      "-c",
      "commit.gpgsign=false",
      ...args,
    ],
    { cwd, stdout: "pipe", stderr: "ignore" },
  );
  const [out, code] = await Promise.all([new Response(child.stdout).text(), child.exited]);
  if (code !== 0) throw new Error(`git ${args.join(" ")} failed`);
  return out.trim();
}

test("a real detached checkout returns to the default branch", async () => {
  const root = await dir();
  await git(root, "init", "-q", "-b", "main");
  await git(root, "commit", "-q", "--allow-empty", "-m", "first");
  await git(root, "checkout", "-q", "--detach");

  expect(await createGitClient().switchToDefaultBranch(root)).toEqual({ ok: true });
  expect(await git(root, "branch", "--show-current")).toBe("main");
});

test("a real detached checkout on a commit no branch holds stays put", async () => {
  const root = await dir();
  await git(root, "init", "-q", "-b", "main");
  await git(root, "commit", "-q", "--allow-empty", "-m", "first");
  await git(root, "checkout", "-q", "--detach");
  await git(root, "commit", "-q", "--allow-empty", "-m", "orphan");

  expect(await createGitClient().switchToDefaultBranch(root)).toEqual({
    ok: false,
    error: "no_branch_contains_head",
  });
  expect(await git(root, "branch", "--show-current")).toBe("");
});

// check-ignore の出力は NUL 区切り。末尾の区切りだけが残る。
test("ignored paths come from the NUL separated output", () => {
  expect([...parseIgnoredPaths("node_modules\0dist\0")]).toEqual(["node_modules", "dist"]);
  expect([...parseIgnoredPaths("")]).toEqual([]);
});

test("git decides which children of a directory are ignored", async () => {
  const root = await dir();
  await mkdir(join(root, "node_modules", "demo"), { recursive: true });
  await mkdir(join(root, "src"));
  await writeFile(join(root, ".gitignore"), "node_modules\n*.log\n");
  await writeFile(join(root, "debug.log"), "x");
  await writeFile(join(root, "src", "main.ts"), "export {}");
  const init = Bun.spawn(["git", "init", "-q", root], { stdout: "ignore", stderr: "ignore" });
  expect(await init.exited).toBe(0);

  // 引数ではなく 1 回の git にまとめて渡す。返るのは無視されるものだけ。
  expect([
    ...(await readIgnoredPaths(root, ["node_modules", "debug.log", "src", "src/main.ts"])),
  ]).toEqual(["node_modules", "debug.log"]);
});

test("a place without git ignores nothing", async () => {
  const root = await dir();
  await mkdir(join(root, "node_modules"));
  expect([...(await readIgnoredPaths(root, ["node_modules"]))]).toEqual([]);
});

test("the toplevel is read every time and is the checkout itself, not the shared repo", async () => {
  const calls: string[][] = [];
  const client = createGitClient({
    runRead: async (_path, args) => {
      calls.push(args);
      return "/work/repo-feat\n/work/repo/.git/worktrees/feat\n/work/repo/.git\n";
    },
  });

  expect(await client.readToplevel("/work/repo-feat/src")).toBe("/work/repo-feat");
  expect(await client.readToplevel("/work/repo-feat/src")).toBe("/work/repo-feat");
  expect(calls).toEqual([
    ["rev-parse", "--show-toplevel", "--absolute-git-dir", "--git-common-dir"],
    ["rev-parse", "--show-toplevel", "--absolute-git-dir", "--git-common-dir"],
  ]);
});

test("a place outside git has no toplevel", async () => {
  const client = createGitClient({
    runRead: async () => {
      throw new Error("not a repository");
    },
  });

  expect(await client.readToplevel("/tmp/plain")).toBeNull();
  expect(await client.readToplevel("relative")).toBeNull();
});

test("the working tree is the short status and the diff stat against HEAD", async () => {
  const calls: Array<{ path: string; args: string[] }> = [];
  const client = createGitClient({
    runRead: async (path, args) => {
      calls.push({ path, args });
      if (args[0] === "status") return " M a.ts\n";
      return args[0] === "rev-list" ? "0123abcd\n" : " a.ts | 1 +\n";
    },
  });

  expect(await client.readWorkingTree("/repo")).toEqual({
    status: " M a.ts\n",
    diffStat: " a.ts | 1 +\n",
  });
  expect(calls).toEqual([
    { path: "/repo", args: ["status", "--short"] },
    { path: "/repo", args: ["rev-list", "-n1", "--ignore-missing", "HEAD", "--"] },
    { path: "/repo", args: ["-c", "diff.autoRefreshIndex=false", "diff", "--stat", "HEAD", "--"] },
  ]);
});

test("a diff stat that cannot be read leaves no working tree, even though the status was read", async () => {
  const client = createGitClient({
    runRead: async (_path, args) => {
      if (args.includes("diff")) throw new Error("timed out");
      return args[0] === "rev-list" ? "0123abcd\n" : " M a.ts\n";
    },
  });

  expect(await client.readWorkingTree("/repo")).toBeNull();
});

test("an unreadable status leaves no working tree", async () => {
  const client = createGitClient({
    runRead: async () => {
      throw new Error("not a repository");
    },
  });

  expect(await client.readWorkingTree("/repo")).toBeNull();
});

test("a checkout before its first commit keeps the status and has no diff stat", async () => {
  const root = await dir();
  await git(root, "init", "-q");
  await writeFile(join(root, "a.ts"), "a\n");

  expect(await createGitClient().readWorkingTree(root)).toEqual({
    status: "?? a.ts\n",
    diffStat: null,
  });
});

test("a toplevel ending in spaces keeps them, so it does not match the checkout without them", async () => {
  const parent = await dir();
  const root = join(parent, "repo  ");
  await mkdir(join(root, "src"), { recursive: true });
  await git(root, "init", "-q");

  expect(await createGitClient().readToplevel(join(root, "src"))).toBe(await realpath(root));
});

test("reading the working tree does not rewrite the index", async () => {
  const root = await dir();
  await git(root, "init", "-q");
  await writeFile(join(root, "a.ts"), "a\n");
  await git(root, "add", "a.ts");
  await git(root, "commit", "-q", "-m", "init");
  // 中身は同じで stat だけが古い。既定の status はここで index を書き戻す。
  await utimes(join(root, "a.ts"), new Date(2000, 0, 1), new Date(2000, 0, 1));
  const before = await readFile(join(root, ".git", "index"));

  expect(await createGitClient().readWorkingTree(root)).toEqual({ status: "", diffStat: "" });
  expect(await readFile(join(root, ".git", "index"))).toEqual(before);
});

test("a toplevel ending in a line break cannot be matched and is not cut short", async () => {
  const parent = await dir();
  const root = join(parent, "repo\n");
  await mkdir(join(root, "src"), { recursive: true });
  await git(root, "init", "-q");

  expect(await createGitClient().readToplevel(join(root, "src"))).toBeNull();
});

test("a file named HEAD in the checkout is not taken for the revision", async () => {
  const root = await dir();
  await git(root, "init", "-q");
  await writeFile(join(root, "a.ts"), "a\n");
  await git(root, "add", "a.ts");
  await git(root, "commit", "-q", "-m", "init");
  await writeFile(join(root, "a.ts"), "b\n");
  await writeFile(join(root, "HEAD"), "not a revision\n");

  expect(await createGitClient().readWorkingTree(root)).toEqual({
    status: " M a.ts\n?? HEAD\n",
    diffStat: " a.ts | 2 +-\n 1 file changed, 1 insertion(+), 1 deletion(-)\n",
  });
});
