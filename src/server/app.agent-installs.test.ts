import { expect, test } from "bun:test";
import type { AgentInstalls } from "../shared/agents";
import { createTestApp } from "./app.test-helpers";

test("GET /api/agents reports which agent CLIs are installed, without caching", async () => {
  const installs = { pi: true, claude: true, codex: false, opencode: false, agy: true };
  const { app } = createTestApp({ agentInstalls: () => installs });

  const response = await app.request("/api/agents");

  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toBe("no-store");
  expect(await response.json()).toEqual({ installs });
});

test("GET /api/agents reads the PATH again on every request", async () => {
  let codex = false;
  const { app } = createTestApp({
    agentInstalls: () => ({ pi: true, claude: true, codex, opencode: true, agy: true }),
  });
  const read = async () =>
    ((await (await app.request("/api/agents")).json()) as { installs: AgentInstalls }).installs;

  expect((await read()).codex).toBe(false);
  codex = true;
  expect((await read()).codex).toBe(true);
});
