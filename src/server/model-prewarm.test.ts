import { expect, test } from "bun:test";
import { prewarmCandidates, workspaceDirectories } from "./model-prewarm";

const workspace = (path: string | null, checkoutPath: string | null = null) => ({
  path,
  worktree: checkoutPath === null ? null : { checkoutPath },
});

test("workspace directories come from the space's path, then its checkout, and skip relative ones", () => {
  expect(
    workspaceDirectories({
      workspaces: [
        workspace("/work/a"),
        workspace(null, "/work/b"),
        workspace(null),
        workspace("relative/c"),
      ],
    } as never),
  ).toEqual(["/work/a", "/work/b"]);
});

test("the home directory is read first, then the workspaces of the first state", async () => {
  const calls: string[][] = [];
  let listener: ((state: never, observed: boolean) => void) | null = null;
  const done = prewarmCandidates({
    models: {
      prewarm: async (directories) => {
        calls.push([...directories]);
      },
    },
    store: {
      get: () => null,
      onChange: (next) => {
        listener = next as never;
        return () => {};
      },
    },
    home: "/home/fixture",
  });
  await Promise.resolve();
  await Promise.resolve();
  expect(calls).toEqual([["/home/fixture"]]);
  listener!({ workspaces: [workspace("/work/a")] } as never, true);
  await done;
  expect(calls).toEqual([["/home/fixture"], ["/work/a"]]);
});

test("a state that is already there is used, and a failing label read does not stop the rest", async () => {
  const calls: string[][] = [];
  await prewarmCandidates({
    models: {
      prewarm: async (directories) => {
        calls.push([...directories]);
      },
    },
    store: {
      get: () => ({ workspaces: [workspace("/work/a")] }) as never,
      onChange: () => () => {},
    },
    home: "/home/fixture",
    warmLabels: async () => {
      throw new Error("claude is not installed");
    },
  });
  expect(calls).toEqual([["/home/fixture"], ["/work/a"]]);
});
