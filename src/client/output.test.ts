import { expect, test } from "bun:test";
import type { PaneBody } from "./chat";
import { OUTPUT_POLL_MS } from "./requests/panes-read";
import { isLiveOutputAgent, liveOutputTurn, pollDelay } from "./output";

test("the visible pane is read again after the polling interval", () => {
  expect(pollDelay("visible")).toBe(OUTPUT_POLL_MS);
});

test("a hidden page stops polling until it is visible again", () => {
  expect(pollDelay("hidden")).toBeNull();
});

const agy = { id: "w1:p1", agent: "agy", agentStatus: "working" } as const;
const chat = {
  kind: "chat",
  snapshot: {
    etag: "chat",
    messages: [{ id: "0", at: 1_000, role: "user", text: "Hello" }],
    model: null,
    effort: null,
    compaction: null,
    context: null,
    truncated: false,
  },
} satisfies PaneBody;

test("only a working agy conversation has a live terminal preview", () => {
  expect(liveOutputTurn(agy, chat, false)).not.toBeNull();
  expect(liveOutputTurn({ ...agy, agent: "pi" }, chat, false)).toBeNull();
  expect(liveOutputTurn(agy, { kind: "output" }, false)).toBeNull();
  expect(liveOutputTurn({ ...agy, agentStatus: "done" }, chat, false)).toBeNull();
  expect(liveOutputTurn({ ...agy, agentStatus: "idle" }, chat, false)).toBeNull();
  expect(liveOutputTurn({ ...agy, agentStatus: "blocked" }, chat, false)).toBeNull();
  expect(liveOutputTurn(agy, chat, true)).toBeNull();
});

test("a working codex conversation also has a live terminal preview", () => {
  const codex = { id: "w1:p2", agent: "codex", agentStatus: "working" } as const;
  expect(liveOutputTurn(codex, chat, false)).not.toBeNull();
  expect(liveOutputTurn({ ...codex, agentStatus: "blocked" }, chat, false)).toBeNull();
  expect(liveOutputTurn({ ...codex, agentStatus: "idle" }, chat, false)).toBeNull();
  expect(liveOutputTurn({ ...codex, agent: "opencode" }, chat, false)).toBeNull();
});

test("only the agents whose replies stay off disk until a step finishes have a preview", () => {
  expect(isLiveOutputAgent("agy")).toBe(true);
  expect(isLiveOutputAgent("codex")).toBe(true);
  expect(isLiveOutputAgent("pi")).toBe(false);
  expect(isLiveOutputAgent("claude")).toBe(false);
  expect(isLiveOutputAgent(null)).toBe(false);
});

test("an agy question replaces the live terminal preview even if Herdr reports working", () => {
  const waiting: PaneBody = {
    kind: "chat",
    snapshot: {
      ...chat.snapshot,
      pending: {
        kind: "question",
        tool: "ask_question",
        toolUseId: "agy:1",
        questions: [{ question: "How?", header: null, multiSelect: false, options: [] }],
      },
    },
  };
  expect(liveOutputTurn(agy, waiting, false)).toBeNull();
});

test("a saved intermediate response and synthetic answer do not close a working preview", () => {
  const intermediate: PaneBody = {
    kind: "chat",
    snapshot: {
      ...chat.snapshot,
      messages: [
        ...chat.snapshot.messages,
        { id: "1", at: 1_100, role: "agent", text: "Let me check." },
        { id: "1:a1", at: 1_200, role: "user", text: "Yes", synthetic: true },
      ],
    },
  };
  expect(liveOutputTurn(agy, intermediate, false)).toEqual(liveOutputTurn(agy, chat, false));
});

test("a new conversation gets a fresh preview even if it reuses the same step number", () => {
  const empty: PaneBody = { kind: "chat", snapshot: { ...chat.snapshot, messages: [] } };
  const next: PaneBody = {
    kind: "chat",
    snapshot: {
      ...chat.snapshot,
      messages: [{ id: "0", at: 2_000, role: "user", text: "Hello" }],
    },
  };
  expect(liveOutputTurn(agy, empty, false)).toBeNull();
  expect(liveOutputTurn(agy, next, false)?.key).not.toBe(liveOutputTurn(agy, chat, false)?.key);
});

test("a prompt with attachment paths omitted from the history is not used for a preview", () => {
  const withAttachment: PaneBody = {
    kind: "chat",
    snapshot: {
      ...chat.snapshot,
      messages: [
        { ...chat.snapshot.messages[0]!, attachments: [{ name: "guide.png", size: 128 }] },
      ],
    },
  };
  expect(liveOutputTurn(agy, withAttachment, false)).toBeNull();
});
