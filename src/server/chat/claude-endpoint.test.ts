import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isEndpointSession, recordEndpointSession } from "./claude-endpoint";

let root: string;

beforeEach(async () => {
  root = join(await mkdtemp(join(tmpdir(), "hwc-endpoint-session-")), "endpoint-sessions");
});

afterEach(async () => {
  await rm(join(root, ".."), { recursive: true, force: true });
});

test("a session started against an endpoint stays marked", async () => {
  await recordEndpointSession(root, { hook_event_name: "SessionStart", session_id: "s-1" });

  expect(await isEndpointSession(root, "s-1")).toBe(true);
  expect(await isEndpointSession(root, "s-2")).toBe(false);
});

test.each([
  { hook_event_name: "Stop", session_id: "s-1" },
  { hook_event_name: "SessionStart", session_id: "../escape" },
  { hook_event_name: "SessionStart" },
])("%p marks nothing", async (input) => {
  await recordEndpointSession(root, input);

  expect(await isEndpointSession(root, "s-1")).toBe(false);
  expect(await isEndpointSession(root, "../escape")).toBe(false);
});
