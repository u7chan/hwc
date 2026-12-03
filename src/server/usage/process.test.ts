import { expect, test } from "bun:test";
import { mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { USAGE_OUTPUT_LIMIT, runUsageCommand, usageDeadline, withScratchDir } from "./process";

async function run(script: string, ms = 5_000) {
  const cwd = await mkdtemp(join(tmpdir(), "hwc-usage-proc-"));
  try {
    return await runUsageCommand({
      command: "sh",
      args: ["-c", script],
      cwd,
      env: { PATH: process.env.PATH },
      deadline: usageDeadline(ms),
    });
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
}

test("stdout, stderr and the exit code come back", async () => {
  expect(await run("printf out; printf err >&2; exit 3")).toEqual({
    exitCode: 3,
    stdout: "out",
    stderr: "err",
  });
});

test("the command runs in the directory it is given, with only the environment it is given", async () => {
  const result = await run('pwd; printf "%s" "${HOME-unset}"');
  expect(result.stdout).toContain("hwc-usage-proc-");
  expect(result.stdout.endsWith("unset")).toBe(true);
});

test("stdin is closed, so a command that waits for input ends instead of hanging", async () => {
  expect((await run("cat; echo done")).stdout).toBe("done\n");
});

test("output over the limit is cut off and the child is killed, on either stream", async () => {
  const big = `head -c ${USAGE_OUTPUT_LIMIT + 1} /dev/zero | tr '\\0' x`;
  await expect(run(`${big}; sleep 5`)).rejects.toThrow("too large");
  await expect(run(`${big} >&2; sleep 5`)).rejects.toThrow("too large");
});

test("a command that outlives the deadline is killed and rejected at the deadline", async () => {
  const startedAt = performance.now();
  await expect(run("sleep 5", 150)).rejects.toThrow("deadline");
  expect(performance.now() - startedAt).toBeLessThan(1500);
});

test("the deadline holds even when a grandchild keeps the pipe open after the child exits", async () => {
  const startedAt = performance.now();
  await expect(run("sleep 3 & exit 0", 150)).rejects.toThrow("deadline");
  expect(performance.now() - startedAt).toBeLessThan(1500);
});

test("a command that cannot start is a failure", async () => {
  const cwd = await mkdtemp(join(tmpdir(), "hwc-usage-proc-"));
  try {
    await expect(
      runUsageCommand({
        command: "hwc-no-such-command",
        args: [],
        cwd,
        env: { PATH: process.env.PATH },
        deadline: usageDeadline(2_000),
      }),
    ).rejects.toThrow();
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
});

test("an expired deadline rejects without starting anything", async () => {
  await expect(
    runUsageCommand({ command: "sh", args: ["-c", "true"], cwd: tmpdir(), env: {}, deadline: -1 }),
  ).rejects.toThrow("deadline");
});

test("the scratch directory is created under the root and removed even when the work fails", async () => {
  const root = await mkdtemp(join(tmpdir(), "hwc-usage-root-"));
  try {
    let inside = "";
    await expect(
      withScratchDir(join(root, "state"), async (directory) => {
        inside = directory;
        throw new Error("boom");
      }),
    ).rejects.toThrow("boom");
    expect(inside.startsWith(join(root, "state"))).toBe(true);
    await expect(stat(inside)).rejects.toThrow();
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
