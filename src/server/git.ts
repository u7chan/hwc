import { readFile, realpath, stat } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import { parseGitHubRemote, parseUpstream, type GitSync } from "../shared/git";
import { childEnv } from "./child-process";

// HEAD は "ref: refs/heads/<branch>"、detached なら sha。detached はブランチではないので出さない。
export function parseBranchHead(text: string): string | null {
  const line = text.trim().split("\n")[0]?.trim() ?? "";
  const prefix = "ref: refs/heads/";
  if (!line.startsWith(prefix)) return null;
  const name = line.slice(prefix.length).trim();
  return name === "" ? null : name;
}

// リンクワークツリーでは .git がファイルで、gitdir に本物の置き場所が書いてある。
export function parseGitDirFile(text: string): string | null {
  const line = text.trim().split("\n")[0]?.trim() ?? "";
  const prefix = "gitdir:";
  if (!line.toLowerCase().startsWith(prefix)) return null;
  const path = line.slice(prefix.length).trim();
  return path === "" ? null : path;
}

// ペインの cwd はリポジトリのサブディレクトリのこともある。.git が見つかるまで上へたどる。
async function readFrom(directory: string): Promise<string | null> {
  const dotGit = join(directory, ".git");
  const info = await stat(dotGit);
  if (info.isDirectory()) return parseBranchHead(await readFile(join(dotGit, "HEAD"), "utf8"));
  const dir = parseGitDirFile(await readFile(dotGit, "utf8"));
  if (dir === null) return null;
  const head = isAbsolute(dir) ? join(dir, "HEAD") : join(directory, dir, "HEAD");
  return parseBranchHead(await readFile(head, "utf8"));
}

export async function readBranch(checkoutPath: string): Promise<string | null> {
  if (!isAbsolute(checkoutPath)) return null;
  let directory = checkoutPath;
  // ルートより上は無い。深さの上限は念のためで、通常は数階層で見つかる。
  for (let depth = 0; depth < 64; depth += 1) {
    try {
      return await readFrom(directory);
    } catch {
      // ここに .git が無いだけかもしれないので、親を見る。
    }
    const parent = dirname(directory);
    if (parent === directory) return null;
    directory = parent;
  }
  return null;
}

export type BranchReader = {
  (checkoutPath: string): Promise<string | null>;
  // 切り替えの直後は、1 秒以内の古い読みを捨てる。差し替えのテスト用の関数には無い。
  invalidate?: (checkoutPath: string) => void;
};

export type GitRepo = {
  repoName: string;
  repoRoot: string;
  isLinkedWorktree: boolean;
};

// `git rev-parse --show-toplevel --absolute-git-dir --git-common-dir` の 3 行を読む。
// git-dir と common-dir が違えば linked worktree。サブモジュールは同じなので linked にしない。
export function parseGitRepo(output: string, checkoutPath: string): GitRepo | null {
  const [topRaw, gitDirRaw, commonDirRaw] = output.trim().split("\n");
  if (topRaw === undefined || gitDirRaw === undefined || commonDirRaw === undefined) return null;
  const top = resolve(checkoutPath, topRaw.trim());
  const gitDir = resolve(checkoutPath, gitDirRaw.trim());
  const commonDir = resolve(checkoutPath, commonDirRaw.trim());
  const isLinkedWorktree = gitDir !== commonDir;
  // linked worktree の repoName はワークツリー名ではなく、共通のリポジトリ名を使う。
  const repoRoot = isLinkedWorktree
    ? basename(commonDir) === ".git"
      ? dirname(commonDir)
      : commonDir
    : top;
  const repoName = basename(repoRoot);
  return repoName === "" ? null : { repoName, repoRoot, isLinkedWorktree };
}

// ブランチを切り替えても Herdr からイベントは来ない。可視中の取り直し（docs/adr/herdr-socket.md）で
// 追いつけるよう、HEAD の読みは短くだけ覚える。プロセスは起動しない。
export function createBranchReader(
  options: { ttlMs?: number; now?: () => number } = {},
): BranchReader {
  const ttlMs = options.ttlMs ?? 1_000;
  const now = options.now ?? Date.now;
  const cache = new Map<string, { branch: string | null; at: number }>();

  const read: BranchReader = async (checkoutPath) => {
    const at = now();
    const hit = cache.get(checkoutPath);
    if (hit !== undefined && at - hit.at < ttlMs) return hit.branch;
    const branch = await readBranch(checkoutPath);
    cache.set(checkoutPath, { branch, at });
    return branch;
  };
  read.invalidate = (checkoutPath) => {
    cache.delete(checkoutPath);
  };
  return read;
}

// `git remote -v` の "<name>\t<url> (fetch|push)" を読む。同じリモートに fetch と push が
// あるので、fetch を優先して 1 つに畳む。URL が読めない行は無視する。
export function parseRemoteUrls(text: string): Map<string, string> {
  const remotes = new Map<string, string>();
  for (const line of text.split("\n")) {
    const match = /^(\S+)\t(.+) \((fetch|push)\)$/.exec(line.trim());
    if (match === null) continue;
    const [, name, url, kind] = match;
    if (kind === "fetch" || !remotes.has(name)) remotes.set(name, url);
  }
  return remotes;
}

// 複数のリモートがあるときは origin を優先する。origin が GitHub でなければ、
// 他のリモートに GitHub のものがあればそれを使う。どれも GitHub でなければ null。
export function pickGitHubRepoUrl(remotes: ReadonlyMap<string, string>): string | null {
  const origin = remotes.get("origin");
  const originUrl = origin === undefined ? null : parseGitHubRemote(origin);
  if (originUrl !== null) return originUrl;
  for (const url of remotes.values()) {
    const parsed = parseGitHubRemote(url);
    if (parsed !== null) return parsed;
  }
  return null;
}

export type SwitchFailure =
  // すでにブランチ上にある。状態が古いまま押された。
  | "not_detached"
  // HEAD のコミットがどのブランチにも無い。離れると reflog にしか残らない。
  | "no_branch_contains_head"
  // 切り替えの前提を読めなかった。「ブランチが無い」とは区別する。
  | "git_unavailable"
  // git が切り替えを拒否した。stderr は読まないので、原因は区別しない。
  | "git_switch_failed";

export type SwitchResult = { ok: true } | { ok: false; error: SwitchFailure };

export type GitClient = {
  read: (options: { checkoutPath: string; branch: string }) => Promise<GitSync | null>;
  // Herdr が worktree を持たないスペースでも、チェックアウトが git 管理下かを読む。
  readRepo: (checkoutPath: string) => Promise<GitRepo | null>;
  invalidate: (checkoutPath: string) => void;
  fetch: (checkoutPath: string) => Promise<void>;
  pull: (checkoutPath: string) => Promise<void>;
  // detached HEAD のチェックアウトを、デフォルトブランチへ戻す。
  switchToDefaultBranch: (checkoutPath: string) => Promise<SwitchResult>;
  // 照合に使うので、readRepo のキャッシュを通さない。repoRoot は linked worktree で
  // 共通のリポジトリを指すため、チェックアウトの同一性には使えない。
  readToplevel: (path: string) => Promise<string | null>;
  // 読めなければ null。diffStat は HEAD が無い（最初のコミット前）ときに null。
  readWorkingTree: (
    toplevel: string,
  ) => Promise<{ status: string; diffStat: string | null } | null>;
};

export const GIT_READ_TIMEOUT_MS = 5_000;
export const GIT_ACTION_TIMEOUT_MS = 60_000;
// ブランチ切替のイベントは無い。短い TTL で読み直し、fetch / pull の後は明示的に捨てる。
export const GIT_SYNC_TTL_MS = 10_000;

export function createGitClient(
  options: {
    ttlMs?: number;
    now?: () => number;
    runRead?: (checkoutPath: string, args: string[]) => Promise<string>;
    runAction?: (checkoutPath: string, args: string[]) => Promise<void>;
    // 切り替えの直前に HEAD を読み直す。キャッシュを通さない。
    readHead?: (checkoutPath: string) => Promise<string | null>;
  } = {},
): GitClient {
  const ttlMs = options.ttlMs ?? GIT_SYNC_TTL_MS;
  const now = options.now ?? Date.now;
  const runRead = options.runRead ?? readGit;
  const runAction = options.runAction ?? runGitAction;
  const readHead = options.readHead ?? readBranch;
  const cache = new Map<string, { sync: GitSync | null; at: number }>();
  const repoCache = new Map<string, { repo: GitRepo | null; at: number }>();
  // 読み取りの途中で invalidate された結果をキャッシュへ戻さないための世代。
  let generation = 0;

  const read: GitClient["read"] = async ({ checkoutPath, branch }) => {
    if (!isAbsolute(checkoutPath) || branch === "") return null;
    const started = generation;
    const key = `${checkoutPath}\n${branch}`;
    const at = now();
    const hit = cache.get(key);
    if (hit !== undefined && at - hit.at < ttlMs) return hit.sync;

    let sync: GitSync | null = null;
    try {
      const [remotes, refs] = await Promise.all([
        runRead(checkoutPath, ["remote", "-v"]),
        runRead(checkoutPath, [
          "for-each-ref",
          // push 先の名前も同じ行で読む。PR はローカル名ではなくこの名前で引く。
          "--format=%(upstream:short)\t%(upstream:track)\t%(upstream)\t%(upstream:remotename)",
          `refs/heads/${branch}`,
        ]),
      ]);
      const byName = parseRemoteUrls(remotes);
      sync = {
        ...parseUpstream(refs),
        hasRemote: byName.size > 0,
        repoUrl: pickGitHubRepoUrl(byName),
      };
    } catch {
      // git が無い・リポジトリが壊れている・期限切れでは、同期状態だけを出さない。
      // ブランチの表示は .git/HEAD から読めているので残す。
    }
    // 読み取り中に fetch / pull が終わっていたら、この値は操作前のものかもしれない。
    // キャッシュに戻すと、次の状態公開が古い値を読んでしまう。
    if (started === generation) cache.set(key, { sync, at });
    return sync;
  };

  const readRepo: GitClient["readRepo"] = async (checkoutPath) => {
    if (!isAbsolute(checkoutPath)) return null;
    const at = now();
    const hit = repoCache.get(checkoutPath);
    if (hit !== undefined && at - hit.at < ttlMs) return hit.repo;

    let repo: GitRepo | null = null;
    try {
      // --git-common-dir は cwd からの相対パスを返す。symlink 側の cwd で解決すると
      // git-dir と食い違うので、実体パスを基準にする。--path-format=absolute は
      // git 2.31 以降が必要なため、古い git でも動くこの形にする。
      const base = await realpath(checkoutPath).catch(() => checkoutPath);
      repo = parseGitRepo(
        await runRead(checkoutPath, [
          "rev-parse",
          "--show-toplevel",
          "--absolute-git-dir",
          "--git-common-dir",
        ]),
        base,
      );
    } catch {
      // git が無い・リポジトリでない・期限切れでは、git 管理外として扱う。
    }
    repoCache.set(checkoutPath, { repo, at });
    return repo;
  };

  const readToplevel: GitClient["readToplevel"] = async (path) => {
    if (!isAbsolute(path)) return null;
    try {
      const base = await realpath(path).catch(() => path);
      const output = await runRead(path, [
        "rev-parse",
        "--show-toplevel",
        "--absolute-git-dir",
        "--git-common-dir",
      ]);
      // git はパスの空白も改行もそのまま出す。終端の改行だけを外し、3 行に分かれないパスは
      // 照合できないものとして扱う。trim すると別のチェックアウトと同じに見える。
      const lines = output.endsWith("\n") ? output.slice(0, -1).split("\n") : [];
      const top = lines.length === 3 ? lines[0]! : "";
      return top === "" || parseGitRepo(output, base) === null ? null : resolve(base, top);
    } catch {
      return null;
    }
  };

  const readWorkingTree: GitClient["readWorkingTree"] = async (toplevel) => {
    if (!isAbsolute(toplevel)) return null;
    let status: string;
    try {
      status = await runRead(toplevel, ["status", "--short"]);
    } catch {
      return null;
    }
    try {
      // 最初のコミット前は空で終わる。読めないときの失敗と区別するため、rev-parse の終了コードに頼らない。
      const head = await runRead(toplevel, ["rev-list", "-n1", "--ignore-missing", "HEAD", "--"]);
      if (head.trim() === "") return { status, diffStat: null };
      // diff は GIT_OPTIONAL_LOCKS を見ずに index の stat を書き戻すので、設定で止める。
      const diffStat = await runRead(toplevel, [
        "-c",
        "diff.autoRefreshIndex=false",
        "diff",
        "--stat",
        "HEAD",
        "--",
      ]);
      return { status, diffStat };
    } catch {
      return null;
    }
  };

  const invalidate = (checkoutPath: string) => {
    generation += 1;
    repoCache.delete(checkoutPath);
    const prefix = `${checkoutPath}\n`;
    for (const key of cache.keys()) {
      if (key.startsWith(prefix)) cache.delete(key);
    }
  };

  const switchToDefaultBranch: GitClient["switchToDefaultBranch"] = async (checkoutPath) => {
    // 状態は古いことがある。ブランチ上のスペースから離れてしまわないよう、実行の直前に確かめる。
    if ((await readHead(checkoutPath)) !== null) {
      return { ok: false, error: "not_detached" };
    }
    // 差分は git に任せる。ここで読むのは、離れるとコミットを取り残すかどうかだけ。
    let contained: string;
    try {
      contained = await runRead(checkoutPath, [
        "for-each-ref",
        "--contains=HEAD",
        "--count=1",
        "--format=%(refname)",
        "refs/heads",
        "refs/remotes",
      ]);
    } catch {
      return { ok: false, error: "git_unavailable" };
    }
    if (contained.trim() === "") return { ok: false, error: "no_branch_contains_head" };

    const target = await runRead(checkoutPath, ["symbolic-ref", ORIGIN_HEAD])
      .then(parseDefaultBranch)
      .catch(() => null);
    try {
      await runAction(checkoutPath, ["switch", target ?? FALLBACK_DEFAULT_BRANCH]);
    } catch {
      return { ok: false, error: "git_switch_failed" };
    }
    return { ok: true };
  };

  return {
    read,
    readRepo,
    invalidate,
    fetch: (checkoutPath) => runAction(checkoutPath, ["fetch"]),
    pull: (checkoutPath) => runAction(checkoutPath, ["pull", "--ff-only"]),
    switchToDefaultBranch,
    readToplevel,
    readWorkingTree,
  };
}

const ORIGIN_HEAD = "refs/remotes/origin/HEAD";
// origin/HEAD が無い（clone 以外で作った・設定していない）ときの戻し先。
const FALLBACK_DEFAULT_BRANCH = "main";

// `git symbolic-ref refs/remotes/origin/HEAD` は "refs/remotes/origin/<branch>" を返す。
// `git switch` に渡すので、オプションに読まれる "-" 始まりは使わない。
export function parseDefaultBranch(output: string): string | null {
  const line = output.trim();
  const prefix = "refs/remotes/origin/";
  if (!line.startsWith(prefix)) return null;
  const name = line.slice(prefix.length);
  return name === "" || name.startsWith("-") ? null : name;
}

export function gitEnv(): Record<string, string | undefined> {
  // 認証プロンプトで固まらない。hwc から呼ぶ git は対話できない。
  return childEnv({ set: { GIT_TERMINAL_PROMPT: "0" } });
}

// `git check-ignore -z` の出力は、一致したパスを NUL で区切ったもの。末尾の区切りだけが
// 残るので、空文字は捨てる。
export function parseIgnoredPaths(output: string): Set<string> {
  return new Set(output.split("\0").filter((path) => path !== ""));
}

// ツリーの 1 ディレクトリぶんの子を、git が無視するかどうかまとめて調べる。行ごとに
// プロセスを起こさないよう、1 回の git に --stdin でまとめて渡す。git が無い・
// リポジトリでない・時間切れでは空を返し、淡色を付けない（一覧そのものは出し続ける）。
export async function readIgnoredPaths(
  root: string,
  paths: readonly string[],
): Promise<ReadonlySet<string>> {
  if (paths.length === 0) return new Set();
  try {
    const child = Bun.spawn(["git", "check-ignore", "-z", "--stdin"], {
      cwd: root,
      env: gitEnv(),
      // -z は入力を NUL 区切りにする。名前に改行を含められるので、行では区切らない。
      stdin: new TextEncoder().encode(paths.map((path) => `${path}\0`).join("")),
      stdout: "pipe",
      stderr: "ignore",
      timeout: GIT_READ_TIMEOUT_MS,
    });
    const [output, code] = await Promise.all([
      new Response(child.stdout).arrayBuffer(),
      child.exited,
    ]);
    // 一致が 1 件も無いときは 1、リポジトリの外や git が無いときは 128 が返る。
    if (code !== 0) return new Set();
    return parseIgnoredPaths(new TextDecoder().decode(output));
  } catch {
    return new Set();
  }
}

async function readGit(checkoutPath: string, args: string[]): Promise<string> {
  const child = Bun.spawn(["git", ...args], {
    cwd: checkoutPath,
    // 読み取りで index を書き戻さない。status は既定で index.lock を取り、利用者の git と競合する。
    env: { ...gitEnv(), GIT_OPTIONAL_LOCKS: "0" },
    stdin: "ignore",
    stdout: "pipe",
    stderr: "ignore",
    timeout: GIT_READ_TIMEOUT_MS,
  });
  const [text, code] = await Promise.all([new Response(child.stdout).text(), child.exited]);
  if (code !== 0) throw new Error("git read failed");
  return text;
}

async function runGitAction(checkoutPath: string, args: string[]): Promise<void> {
  const child = Bun.spawn(["git", ...args], {
    cwd: checkoutPath,
    env: gitEnv(),
    stdin: "ignore",
    stdout: "ignore",
    stderr: "ignore",
    timeout: GIT_ACTION_TIMEOUT_MS,
  });
  const code = await child.exited;
  if (code !== 0) throw new Error("git action failed");
}
