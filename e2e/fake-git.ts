import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

// 実リポジトリ・実リモートには触れない。BFF が読む `remote -v` / `for-each-ref` /
// `symbolic-ref`、引継ぎ文の `status --short` / `diff --stat HEAD`、ツリーの変更の印の
// `status --porcelain=v1` と、メニューから呼ぶ `fetch` / `pull --ff-only` / `switch`、
// プロジェクト候補の `ls-files` だけを、fixture の状態に対して返す。
type Entry = {
  upstream: string | null;
  ahead: number;
  behind: number;
  hasRemote: boolean;
  // GitHub 以外のリモートを試すときは GitLab などの URL を入れる。
  remoteUrl?: string | null;
  // .gitignore が無視するパス。実物の git と同じく、その配下も無視する。
  ignored?: string[];
  // ツリーに出す変更。`git status --short` の 1 行（`XY path`）。パスは cwd からの相対で、
  // 末尾が `/` なら未追跡のフォルダ。名前変更の元のパスは持たない。
  changes?: string[];
  // true なら、HEAD のコミットをどのブランチも含まない。detached からの切り替えの拒否を試す。
  orphanHead?: boolean;
};

type State = Record<string, Entry>;

const statePath = process.env.HWC_E2E_GIT_STATE;
if (statePath === undefined) process.exit(2);

const cwd = process.cwd();
// 先頭の `-c <key>=<value>` は設定の上書きなので読み飛ばす。
const given = process.argv.slice(2);
const args = given[0] === "-c" ? given.slice(2) : given;

function readState(): State {
  return JSON.parse(readFileSync(statePath!, "utf8")) as State;
}

function track(entry: Entry): string {
  const parts: string[] = [];
  if (entry.ahead > 0) parts.push(`ahead ${entry.ahead}`);
  if (entry.behind > 0) parts.push(`behind ${entry.behind}`);
  return parts.length === 0 ? "" : `[${parts.join(", ")}]`;
}

const state = readState();
const entry = state[cwd];

// プロジェクト候補の走査結果。実ファイルを作らず、モノレポの形だけを返す。
const dashboard = join(dirname(statePath), "work", "acme-dashboard");
const projectFiles: Record<string, string[]> = {
  [dashboard]: [
    "package.json",
    "packages/api/package.json",
    "packages/web/pyproject.toml",
    "apps/desktop/Cargo.toml",
  ],
};

switch (args[0]) {
  case "rev-parse":
    // ツリーの変更のパスを根からの相対に直す prefix。fixture の cwd はどれもリポジトリの根。
    if (args.includes("--show-prefix")) {
      if (entry === undefined) process.exit(2);
      process.stdout.write("\n");
      process.exit(0);
    }
    // Herdr が worktree を持たないスペースの git 種別を、BFF が読む。
    // fixture に登録したパスだけをリポジトリとして返す。
    if (entry === undefined || !args.includes("--show-toplevel")) process.exit(2);
    if (!args.includes("--absolute-git-dir") || !args.includes("--git-common-dir")) {
      process.exit(2);
    }
    process.stdout.write(`${cwd}\n${join(cwd, ".git")}\n${join(cwd, ".git")}\n`);
    process.exit(0);
  case "remote":
    if (entry?.hasRemote === true) {
      const url =
        entry.remoteUrl === undefined
          ? "https://github.com/example/acme-dashboard.git"
          : entry.remoteUrl;
      if (url !== null) process.stdout.write(`origin\t${url} (fetch)\norigin\t${url} (push)\n`);
    }
    process.exit(0);
  case "for-each-ref":
    // 切り替えの前に BFF が読む、HEAD を含むブランチ。1 件だけ返す。
    if (args.includes("--contains=HEAD")) {
      if (entry === undefined) process.exit(2);
      if (entry.orphanHead !== true) process.stdout.write("refs/heads/main\n");
      process.exit(0);
    }
    if (entry?.upstream != null) {
      // BFF は upstream の短縮名・ahead/behind・フル ref・リモート名を 1 行で読む。
      // ローカル名と push 先の名前が違う fixture でも、PR はこの名前で引かれる。
      const slash = entry.upstream.indexOf("/");
      const remote = slash < 0 ? "" : entry.upstream.slice(0, slash);
      const branch = slash < 0 ? "" : entry.upstream.slice(slash + 1);
      const fields =
        remote === "" || branch === "" ? "" : `\trefs/remotes/${remote}/${branch}\t${remote}`;
      process.stdout.write(`${entry.upstream}\t${track(entry)}${fields}\n`);
    }
    process.exit(0);
  case "symbolic-ref":
    // デフォルトブランチ。登録したリポジトリはどれも origin/HEAD が main を指す。
    if (entry === undefined || args[1] !== "refs/remotes/origin/HEAD") process.exit(2);
    process.stdout.write("refs/remotes/origin/main\n");
    process.exit(0);
  case "switch":
    // ブランチへ戻したことにする。HEAD を書き換えると、BFF が次の読みで新しいブランチを返す。
    if (entry === undefined || args.length !== 2) process.exit(2);
    writeFileSync(join(cwd, ".git", "HEAD"), `ref: refs/heads/${args[1]}\n`);
    process.exit(0);
  case "fetch":
    process.exit(entry === undefined ? 2 : 0);
  case "pull":
    if (args[1] !== "--ff-only" || entry === undefined) process.exit(2);
    // fast-forward したことにする。次の状態公開で behind が 0 になる。
    entry.behind = 0;
    writeFileSync(statePath!, JSON.stringify(state, null, 2));
    process.exit(0);
  case "status": {
    if (entry === undefined) process.exit(2);
    if (args[1] === "--short") {
      process.stdout.write(" M src/App.tsx\n?? notes/handoff.md\n");
      process.exit(0);
    }
    if (args[1] !== "--porcelain=v1") process.exit(2);
    // ツリーの 1 ディレクトリ。実物の pathspec と同じく、指したフォルダの配下だけを返す。
    // 未追跡のフォルダは、中を指しても畳まれた 1 行のまま返る。
    const spec = args.at(-1) ?? ".";
    for (const line of entry.changes ?? []) {
      const path = line.slice(3).replace(/\/$/, "");
      if (
        spec === "." ||
        path === spec ||
        path.startsWith(`${spec}/`) ||
        spec.startsWith(`${path}/`)
      ) {
        process.stdout.write(`${line}\0`);
      }
    }
    process.exit(0);
  }
  case "rev-list":
    // HEAD のあるチェックアウトとして、コミットを 1 つ返す。
    if (entry === undefined) process.exit(2);
    process.stdout.write("0123456789abcdef0123456789abcdef01234567\n");
    process.exit(0);
  case "diff":
    if (entry === undefined || args[1] !== "--stat" || args[2] !== "HEAD") process.exit(2);
    process.stdout.write(
      " src/App.tsx | 4 ++--\n 1 file changed, 2 insertions(+), 2 deletions(-)\n",
    );
    process.exit(0);
  case "ls-files":
    process.stdout.write((projectFiles[cwd] ?? []).join("\0"));
    process.exit(0);
  case "check-ignore": {
    // ツリーの行に淡色を付けるため、BFF が 1 ディレクトリぶんの子を NUL 区切りで渡す。
    // 実物と同じ形で、無視するパスだけを返す（一致が無いときの終了コードも 1）。
    if (entry === undefined) process.exit(2);
    const ignored = entry.ignored ?? [];
    const matched = readFileSync(0, "utf8")
      .split("\0")
      .filter(
        (path) =>
          path !== "" && ignored.some((item) => path === item || path.startsWith(`${item}/`)),
      );
    for (const path of matched) process.stdout.write(`${path}\0`);
    process.exit(matched.length === 0 ? 1 : 0);
  }
  default:
    process.exit(2);
}
