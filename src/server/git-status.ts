import type { FileTreeGit, GitChange } from "../shared/file-tree";
import { GIT_READ_TIMEOUT_MS, gitEnv } from "./git";

// 根からの相対パスで持つ。未追跡のフォルダは中のファイルが個別には出ないので、
// 末尾の `/` を外して untrackedDir に倒す。
export type StatusEntry = {
  path: string;
  untrackedDir: boolean;
  git: FileTreeGit;
};

const CHANGE_LETTERS: ReadonlySet<string> = new Set(["M", "A", "D", "R", "C", "T"]);

function side(letter: string | undefined): GitChange | undefined {
  return letter !== undefined && CHANGE_LETTERS.has(letter) ? (letter as GitChange) : undefined;
}

// 競合は XY のどちらかが U、または両側が追加・削除。ステージの側には置かない。
function isConflict(x: string, y: string): boolean {
  return x === "U" || y === "U" || (x === "A" && y === "A") || (x === "D" && y === "D");
}

// `git status --porcelain=v1 -z` の出力。パスは常にリポジトリの根からの相対で、cwd が
// 根の下でも変わらないので、prefix（`rev-parse --show-prefix`）を外して表示の根に直す。
// 名前変更とコピーは、元のパスが次のフィールドに続くので読み飛ばす。
export function parseStatus(output: string, prefix: string): StatusEntry[] {
  const fields = output.split("\0");
  const entries: StatusEntry[] = [];
  for (let index = 0; index < fields.length; index += 1) {
    const field = fields[index] ?? "";
    if (field.length < 4 || field[2] !== " ") continue;
    const x = field[0] ?? " ";
    const y = field[1] ?? " ";
    if (x === "R" || x === "C" || y === "R" || y === "C") index += 1;
    if (x === "!" && y === "!") continue;

    const raw = field.slice(3);
    if (!raw.startsWith(prefix)) continue;
    // 根そのものが未追跡のフォルダだと、根全体が `prefix/` の 1 行で返る。末尾の `/` は
    // prefix と一緒に消えるので、外す前に見る。
    const untrackedDir = raw.endsWith("/");
    const path = raw.slice(prefix.length, untrackedDir ? -1 : undefined);
    if (path === "" && !untrackedDir) continue;

    let git: FileTreeGit;
    if (x === "?" && y === "?") git = { unstaged: "U" };
    else if (isConflict(x, y)) git = { unstaged: "!" };
    else {
      const staged = side(x);
      const unstaged = side(y);
      git = {
        ...(staged === undefined ? {} : { staged }),
        ...(unstaged === undefined ? {} : { unstaged }),
      };
    }
    if (git.staged === undefined && git.unstaged === undefined) continue;
    entries.push({ path, untrackedDir: untrackedDir && x === "?", git });
  }
  return entries;
}

export type TreeStatus = {
  forFile: (path: string) => FileTreeGit | undefined;
  forDir: (path: string) => boolean;
};

export const NO_STATUS: TreeStatus = { forFile: () => undefined, forDir: () => false };

// 1 ディレクトリぶんの変更から、その子の行に付ける印を引く索引を作る。
export function treeStatus(entries: readonly StatusEntry[]): TreeStatus {
  const exact = new Map<string, FileTreeGit>();
  const untrackedDirs: string[] = [];
  // 変更のあるファイルの親をすべて数える。フォルダの印は、配下の 1 件でも付ける。
  const ancestors = new Set<string>();
  for (const entry of entries) {
    exact.set(entry.path, entry.git);
    if (entry.untrackedDir) untrackedDirs.push(entry.path);
    for (
      let slash = entry.path.indexOf("/");
      slash >= 0;
      slash = entry.path.indexOf("/", slash + 1)
    ) {
      ancestors.add(entry.path.slice(0, slash));
    }
  }
  // 未追跡のフォルダは畳まれたままで返る（中を指定しても同じ）ので、子はそこから継承する。
  const inUntrackedDir = (path: string) =>
    untrackedDirs.some((dir) => dir === "" || path.startsWith(`${dir}/`));

  return {
    forFile: (path) => exact.get(path) ?? (inUntrackedDir(path) ? { unstaged: "U" } : undefined),
    forDir: (path) => ancestors.has(path) || exact.has(path) || inUntrackedDir(path),
  };
}

async function readText(args: string[], cwd: string, extraEnv: Record<string, string>) {
  const child = Bun.spawn(["git", ...args], {
    cwd,
    env: { ...gitEnv(), ...extraEnv },
    stdin: "ignore",
    stdout: "pipe",
    stderr: "ignore",
    timeout: GIT_READ_TIMEOUT_MS,
  });
  const [text, code] = await Promise.all([new Response(child.stdout).text(), child.exited]);
  if (code !== 0) throw new Error("git read failed");
  return text;
}

// ツリーの 1 ディレクトリ（root からの相対パス base、空なら根）の変更を 1 回の git で読む。
// 読み取りで index を書き戻さない（利用者の git と競合する）。パスは名前どおりに扱い、
// `*` などを含む名前を glob にしない。git が無い・リポジトリでない・時間切れでは印を付けず、
// 一覧そのものは出し続ける。
export async function readTreeStatus(root: string, base: string): Promise<TreeStatus> {
  try {
    const env = { GIT_OPTIONAL_LOCKS: "0", GIT_LITERAL_PATHSPECS: "1" };
    const [prefix, output] = await Promise.all([
      readText(["rev-parse", "--show-prefix"], root, env),
      // 未追跡は設定（status.showUntrackedFiles）に任せず、畳んだ形に固定する。
      readText(
        [
          "status",
          "--porcelain=v1",
          "-z",
          "--untracked-files=normal",
          "--",
          base === "" ? "." : base,
        ],
        root,
        env,
      ),
    ]);
    return treeStatus(parseStatus(output, prefix.replace(/\n$/, "")));
  } catch {
    return NO_STATUS;
  }
}
