import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { endpointResumeReport, isEndpointSession, recordEndpointSession } from "./claude-endpoint";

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

const resumed = {
  paneId: "w1:p1",
  settings: "/var/state/hwc/claude/endpoint-settings/0123.json",
  model: "deepseek-v4.1-flash",
  seq: 1,
};

test.each(["startup", "resume", "clear", "fork"])(
  "a session that starts by %s tells Herdr to resume it with the endpoint settings",
  (source) => {
    const input = { hook_event_name: "SessionStart", session_id: "s-1", source };

    expect(endpointResumeReport(input, resumed)).toEqual({
      pane_id: "w1:p1",
      source: "hwc",
      agent: "claude",
      state: "idle",
      seq: 1,
      resume_argv: [
        "claude",
        "--resume",
        "s-1",
        "--model",
        "deepseek-v4.1-flash",
        "--settings",
        "/var/state/hwc/claude/endpoint-settings/0123.json",
      ],
    });
  },
);

test.each([
  // 圧縮はターンの途中でも起きるので、状態を伴う報告をしない。
  { hook_event_name: "SessionStart", session_id: "s-1", source: "compact" },
  { hook_event_name: "SessionStart", session_id: "s-1", source: "startup", agent_id: "a-1" },
  { hook_event_name: "Stop", session_id: "s-1" },
  { hook_event_name: "SessionStart", session_id: "../escape" },
])("%p reports nothing to Herdr", (input) => {
  expect(endpointResumeReport(input, resumed)).toBeNull();
});
