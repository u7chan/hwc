import { spawn } from "node:child_process";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";

// reader 1 回の期限。接続の判定と取得の 2 コマンドを通す reader も、この 1 本を分け合う。
export const USAGE_DEADLINE_MS = 30_000;
// stdout と stderr それぞれの上限。利用枠の応答は数 KiB に収まる。
export const USAGE_OUTPUT_LIMIT = 64 * 1024;

// cwd は呼び出しごとの空のディレクトリ。OS の一時ディレクトリは、書き出すものを状態ディレクトリの
// 下に閉じる方針（docs/adr/state-storage.md）に反するので使わない。
export async function withScratchDir<T>(
  root: string,
  run: (directory: string) => Promise<T>,
): Promise<T> {
  await mkdir(root, { recursive: true });
  const directory = await mkdtemp(join(root, "usage-"));
  try {
    return await run(directory);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

export type UsageCommand = {
  command: string;
  args: readonly string[];
  cwd: string;
  env: Record<string, string | undefined>;
  // performance.now() 基準の期限。
  deadline: number;
};

export type UsageCommandResult = { exitCode: number | null; stdout: string; stderr: string };

export function usageDeadline(ms: number = USAGE_DEADLINE_MS): number {
  return performance.now() + ms;
}

// 出力の本文は呼び出し側が解析して捨てる。例外の文言には出力を含めない。
// 期限が来たら、pipe の EOF を待たずに子を SIGKILL して打ち切る。孫が pipe を握っていると
// close は来ないので、待つと期限を過ぎても解決しない。
export async function runUsageCommand(spec: UsageCommand): Promise<UsageCommandResult> {
  const remaining = spec.deadline - performance.now();
  if (remaining <= 0) throw new Error("usage command deadline exceeded");
  const child = spawn(spec.command, [...spec.args], {
    cwd: spec.cwd,
    env: spec.env,
    stdio: ["ignore", "pipe", "pipe"],
  });
  const exited = new Promise<void>((resolve) => {
    child.once("exit", () => resolve());
    child.once("error", () => resolve());
  });
  const out: Buffer[] = [];
  const err: Buffer[] = [];
  let outBytes = 0;
  let errBytes = 0;
  let abort: (error: Error) => void = () => {};
  const aborted = new Promise<never>((_, reject) => {
    abort = reject;
  });
  aborted.catch(() => {});
  child.once("error", () => abort(new Error("usage command could not start")));
  child.stdout.on("data", (chunk: Buffer) => {
    outBytes += chunk.length;
    if (outBytes > USAGE_OUTPUT_LIMIT) abort(new Error("usage command output is too large"));
    else out.push(chunk);
  });
  child.stderr.on("data", (chunk: Buffer) => {
    errBytes += chunk.length;
    if (errBytes > USAGE_OUTPUT_LIMIT) abort(new Error("usage command output is too large"));
    else err.push(chunk);
  });
  const closed = new Promise<void>((resolve) => child.once("close", () => resolve()));
  const timer = setTimeout(() => abort(new Error("usage command deadline exceeded")), remaining);
  try {
    await Promise.race([closed, aborted]);
  } catch (error) {
    child.kill("SIGKILL");
    child.stdout.destroy();
    child.stderr.destroy();
    await exited;
    throw error;
  } finally {
    clearTimeout(timer);
  }
  return {
    exitCode: child.exitCode,
    stdout: Buffer.concat(out).toString("utf8"),
    stderr: Buffer.concat(err).toString("utf8"),
  };
}
