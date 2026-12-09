import { expect, test } from "bun:test";
import { TOOL_REPLY_GUIDE } from "../shared/delegate-message";
import type { PaneState } from "./herdr/state";
import { createReplyRoutes, replyGuideFor } from "./reply-route";

const shell = async (paneId: string) => `bun /state/reply.mjs ${paneId}`;

const target = (agent: string | null, patch: Partial<PaneState> = {}): PaneState => ({
  id: "w1:p2",
  title: null,
  label: null,
  agent,
  agentStatus: "idle",
  focused: false,
  chat: true,
  ...patch,
});

test.each(["claude", "agy", "pi"])(
  "a %s pane is told to return with the MCP tool",
  async (agent) => {
    const routes = createReplyRoutes();

    expect(await replyGuideFor(target(agent), { routes, shellCommand: shell })).toEqual(
      TOOL_REPLY_GUIDE,
    );
  },
);

test("a Codex pane is told to use the tool only when hwc launched it with the return MCP", async () => {
  const routes = createReplyRoutes();
  const deps = { routes, shellCommand: shell };
  const launched = target("codex", { launchedByHwc: true });

  expect(await replyGuideFor(launched, deps)).toBeNull();
  routes.remember("w1:p2", "codex");
  expect(await replyGuideFor(launched, deps)).toEqual(TOOL_REPLY_GUIDE);
  expect(await replyGuideFor({ ...launched, id: "w1:p3" }, deps)).toBeNull();
});

test("a Codex that was started by hand in a pane with an old deposit is not promised a reply", async () => {
  const routes = createReplyRoutes();
  routes.remember("w1:p2", "codex");

  // hwc が起動した名前を持たない。TUI で終了して、同じペインで手で起動し直したもの。
  expect(await replyGuideFor(target("codex"), { routes, shellCommand: shell })).toBeNull();
});

test("a deposit is dropped on forget, and does not carry over to another agent in the same pane", async () => {
  const routes = createReplyRoutes();
  const deps = { routes, shellCommand: shell };
  routes.remember("w1:p2", "codex");

  expect(routes.has("w1:p2", "claude")).toBe(false);
  routes.forget("w1:p2");
  expect(await replyGuideFor(target("codex", { launchedByHwc: true }), deps)).toBeNull();
});

test("an OpenCode pane is told to return with the shell command that names that pane", async () => {
  const routes = createReplyRoutes();

  expect(await replyGuideFor(target("opencode"), { routes, shellCommand: shell })).toEqual({
    kind: "shell",
    command: "bun /state/reply.mjs w1:p2",
  });
});

test.each([
  ["no command is available", async () => null],
  [
    "the command cannot be prepared",
    async () => {
      throw new Error("disk full");
    },
  ],
])("an OpenCode pane gets no return route when %s", async (_why, shellCommand) => {
  expect(
    await replyGuideFor(target("opencode"), { routes: createReplyRoutes(), shellCommand }),
  ).toBeNull();
});

test.each(["vim", null])("a pane running %p has no return route", async (agent) => {
  expect(
    await replyGuideFor(target(agent), { routes: createReplyRoutes(), shellCommand: shell }),
  ).toBeNull();
});
