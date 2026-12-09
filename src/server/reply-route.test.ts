import { expect, test } from "bun:test";
import { TOOL_REPLY_GUIDE } from "../shared/delegate-message";
import { createReplyRoutes, replyGuideFor } from "./reply-route";

const shell = async (paneId: string) => `bun /state/reply.mjs ${paneId}`;

test.each(["claude", "agy", "pi"])(
  "a %s pane is told to return with the MCP tool",
  async (agent) => {
    const routes = createReplyRoutes();

    expect(await replyGuideFor(agent, "w1:p2", { routes, shellCommand: shell })).toEqual(
      TOOL_REPLY_GUIDE,
    );
  },
);

test("a Codex pane is told to use the tool only when it was launched with the return MCP", async () => {
  const routes = createReplyRoutes();
  const deps = { routes, shellCommand: shell };

  expect(await replyGuideFor("codex", "w1:p2", deps)).toBeNull();
  routes.remember("w1:p2", "codex");
  expect(await replyGuideFor("codex", "w1:p2", deps)).toEqual(TOOL_REPLY_GUIDE);
  expect(await replyGuideFor("codex", "w1:p3", deps)).toBeNull();
});

test("a deposit is dropped on forget, and does not carry over to another agent in the same pane", async () => {
  const routes = createReplyRoutes();
  const deps = { routes, shellCommand: shell };
  routes.remember("w1:p2", "codex");

  expect(routes.has("w1:p2", "claude")).toBe(false);
  routes.forget("w1:p2");
  expect(await replyGuideFor("codex", "w1:p2", deps)).toBeNull();
});

test("an OpenCode pane is told to return with the shell command that names that pane", async () => {
  const routes = createReplyRoutes();

  expect(await replyGuideFor("opencode", "w1:p2", { routes, shellCommand: shell })).toEqual({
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
    await replyGuideFor("opencode", "w1:p2", { routes: createReplyRoutes(), shellCommand }),
  ).toBeNull();
});

test.each(["vim", "shell"])("a pane running %s has no return route", async (agent) => {
  expect(
    await replyGuideFor(agent, "w1:p2", { routes: createReplyRoutes(), shellCommand: shell }),
  ).toBeNull();
});
