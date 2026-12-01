import { expect, test } from "bun:test";
import { AGY_PERMISSION_SCREEN } from "../../e2e/fixtures/agy-permission";
import type { AppState, PaneState } from "./herdr/state";
import { createFakeStore, createTestApp, pane, state } from "./app.test-helpers";

const QUESTION_DIALOG = [
  "Question",
  "──────────",
  "Question 1/1: 好きな色は？",
  "",
  "> 1. 赤",
  "  2. 青",
  "  3. Write-in...",
  "",
  "  ↑/↓ Navigate · enter Select · esc Skip",
  "esc to cancel              auto · Gemini 4 Beam · low",
].join("\n");

const QUIET = "> \n";

// 検出用の読み取りを、読んだ順に画面を返しながら数える。
function fixture(screens: string[], overrides: Partial<PaneState> = {}) {
  const target: PaneState = {
    ...pane,
    agent: "agy",
    agentStatus: "working",
    chat: true,
    ...overrides,
  };
  const agentState: AppState = {
    ...state,
    workspaces: [
      {
        ...state.workspaces[0]!,
        tabs: [{ ...state.workspaces[0]!.tabs[0]!, panes: [target] }],
      },
    ],
  };
  let detections = 0;
  const sent: string[] = [];
  let stops = 0;
  const { app } = createTestApp({
    store: createFakeStore(agentState),
    panes: {
      read: async ({ paneId, source }) => {
        if (source !== "detection") {
          return { paneId, text: "terminal output", truncated: false, revision: 0 };
        }
        const text = screens[Math.min(detections, screens.length - 1)]!;
        detections += 1;
        return { paneId, text, truncated: false, revision: 0 };
      },
      send: async ({ text }) => {
        sent.push(text);
      },
      stop: async () => {
        stops += 1;
      },
    },
  });
  const post = (path: string, payload: unknown = {}) =>
    app.request(`/api/panes/${target.id}/${path}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
    });
  return {
    send: () => post("input", { text: "hello", submit: true }),
    stop: () => post("stop"),
    output: async () =>
      (await (await app.request(`/api/panes/${target.id}/output`)).json()) as {
        interaction: { kind: string } | null;
      },
    detections: () => detections,
    sent,
    stops: () => stops,
  };
}

test("sending to an agy conversation without a dialog reads the screen once before and once right before sending", async () => {
  const agy = fixture([QUIET], { agentStatus: "idle" });

  const response = await agy.send();

  expect(response.status).toBe(200);
  expect(agy.detections()).toBe(2);
  expect(agy.sent).toEqual(["hello"]);
});

test("stopping a working agy conversation without a dialog reads the screen once", async () => {
  const agy = fixture([QUIET]);

  const response = await agy.stop();

  expect(response.status).toBe(200);
  expect(agy.detections()).toBe(1);
  expect(agy.stops()).toBe(1);
});

test("reporting the interaction of an agy conversation reads the screen once", async () => {
  const agy = fixture([QUIET]);

  expect((await agy.output()).interaction).toBeNull();
  expect(agy.detections()).toBe(1);
});

test("a question dialog that opens after the first check still stops the send", async () => {
  const agy = fixture([QUIET, QUESTION_DIALOG], { agentStatus: "idle" });

  const response = await agy.send();

  expect(response.status).toBe(409);
  expect(await response.json()).toEqual({ error: "confirmation_pending" });
  expect(agy.detections()).toBe(2);
  expect(agy.sent).toEqual([]);
});

test("a question dialog is refused after one read and is not reported as an interaction", async () => {
  const agy = fixture([QUESTION_DIALOG], { agentStatus: "idle" });

  const response = await agy.send();

  expect(response.status).toBe(409);
  expect(agy.detections()).toBe(1);
  // 質問は会話のカードで答える。端末表示へ落とさない。
  expect((await agy.output()).interaction).toBeNull();
});

test("an approval prompt is refused after one read", async () => {
  const agy = fixture([AGY_PERMISSION_SCREEN], { agentStatus: "blocked" });

  const response = await agy.send();

  expect(response.status).toBe(409);
  expect(agy.detections()).toBe(1);
  expect(agy.sent).toEqual([]);
});

test("an agy pane before its first turn still reads the screen once per check", async () => {
  const agy = fixture([QUIET], { agentStatus: "idle", chat: false });

  expect((await agy.send()).status).toBe(200);
  expect(agy.detections()).toBe(2);
});
