import type { FileDiff } from "../shared/file-diff";
import { GIT_READ_TIMEOUT_MS, gitEnv } from "./git";

// 差分はスマホの 1 画面で読む量に収める。超えた分は捨て、truncated で伝える。
export const FILE_DIFF_MAX_BYTES = 256 * 1024;

// index とステージの区別は付けず、最後のコミットとの差を 1 つにして返す。ツリーの印は
// ステージ済みと未ステージを分けるが、レビューで知りたいのは「このファイルで何が変わったか」。
// パスは名前どおりに扱い、外部の diff / textconv は動かさない。
const READ_ENV = { GIT_OPTIONAL_LOCKS: "0", GIT_LITERAL_PATHSPECS: "1" };
const DIFF_ARGS = ["--no-color", "--no-ext-diff", "--no-textconv", "-U3"];
// 読み取りで index を書き戻さない。git diff は GIT_OPTIONAL_LOCKS を見ずに、時刻だけ古い
// ファイルの stat を index へ書き戻すので、設定で止める（利用者の git と競合する）。
const NO_REFRESH = ["-c", "diff.autoRefreshIndex=false"];

type GitRun = { output: string; code: number; truncated: boolean };

async function run(args: string[], cwd: string, limit: number): Promise<GitRun | null> {
  try {
    const child = Bun.spawn(["git", ...NO_REFRESH, ...args], {
      cwd,
      env: { ...gitEnv(), ...READ_ENV },
      stdin: "ignore",
      stdout: "pipe",
      stderr: "ignore",
      timeout: GIT_READ_TIMEOUT_MS,
    });
    // 全体を読み切らない。巨大な差分で git を待たず、上限を超えたところで止める。
    const chunks: Uint8Array[] = [];
    let size = 0;
    let truncated = false;
    const reader = child.stdout.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      size += value.byteLength;
      if (size > limit) {
        truncated = true;
        child.kill();
        break;
      }
    }
    const code = await child.exited;
    const bytes = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.byteLength;
    }
    // 上限で切るのは行の途中ではなく、最後の改行まで。
    let end = Math.min(size, limit);
    if (truncated) {
      const newline = bytes.lastIndexOf(10, end - 1);
      end = newline < 0 ? 0 : newline + 1;
    }
    return { output: new TextDecoder().decode(bytes.subarray(0, end)), code, truncated };
  } catch {
    return null;
  }
}

const NO_DIFF: FileDiff = { diff: "", truncated: false };

// root からの相対パス path の差分。未追跡のファイルは全行が追加として出る。git が無い・
// リポジトリでない・時間切れでは、差分なしと同じ空を返す（ツリーの印と同じ扱い）。
// HEAD が無いリポジトリ（最初のコミット前）は、比べる相手が無いので空のまま。
export async function readFileDiff(root: string, path: string): Promise<FileDiff> {
  // 出力は `<path>\0` の 1 件だけ。上限を超えると行の境（改行）で切るので、NUL 区切りの
  // この出力は空になり、長いパスの未追跡が追跡済みに見える。パスの長さに合わせる。
  const untracked = await run(
    ["ls-files", "--others", "--exclude-standard", "-z", "--", path],
    root,
    new TextEncoder().encode(path).length + 1,
  );
  if (untracked === null || untracked.code !== 0) return NO_DIFF;

  // --no-index は差があると 1 で終わる。0 と 1 だけが読めた印。
  const isUntracked = untracked.output !== "";
  const result = isUntracked
    ? await run(
        ["diff", "--no-index", ...DIFF_ARGS, "--", "/dev/null", path],
        root,
        FILE_DIFF_MAX_BYTES,
      )
    : await run(["diff", "HEAD", ...DIFF_ARGS, "--", path], root, FILE_DIFF_MAX_BYTES);
  if (result === null) return NO_DIFF;
  // 上限で kill すると終了コードは信号になる。切ったときは中身を信用して返す。
  const ok = result.truncated || result.code === 0 || (isUntracked && result.code === 1);
  return ok ? { diff: result.output, truncated: result.truncated } : NO_DIFF;
}
