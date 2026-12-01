import { expect, test } from "bun:test";
import { type AnswerOutcome, createAnswerDedupe } from "./answer-dedupe";

const OK: AnswerOutcome = { ok: true };
const FAILED: AnswerOutcome = { ok: false, status: 502, error: "send_failed" };

// 要求ごとの run は、finish で終えるまで待つ。run の回数を数えて、実行されたかを見る。
function setup() {
  let clock = 0;
  let runs = 0;
  const dedupe = createAnswerDedupe({ now: () => clock, doneTtlMs: 1_000 });
  const waiting: Array<(outcome: AnswerOutcome) => void> = [];
  return {
    request: (paneId: string, toolUseId: string) =>
      dedupe(paneId, toolUseId, () => {
        runs += 1;
        return new Promise<AnswerOutcome>((resolve) => waiting.push(resolve));
      }),
    finish: (outcome: AnswerOutcome) => {
      for (const resolve of waiting.splice(0)) resolve(outcome);
    },
    runs: () => runs,
    advance: (ms: number) => {
      clock += ms;
    },
  };
}

test("the same question on the same pane while one is running shares its result and runs once", async () => {
  const { request, finish, runs } = setup();

  const first = request("w1:p1", "t1");
  const again = request("w1:p1", "t1");
  finish(OK);

  expect(await first).toEqual(OK);
  expect(await again).toEqual(OK);
  expect(runs()).toBe(1);
});

test("a different question on the same pane is refused while one is running", async () => {
  const { request, finish, runs } = setup();

  const first = request("w1:p1", "t1");
  const other = await request("w1:p1", "t2");
  finish(OK);

  expect(other).toEqual({ ok: false, status: 409, error: "in_progress" });
  expect(await first).toEqual(OK);
  expect(runs()).toBe(1);
});

test("panes do not wait for each other", async () => {
  const { request, finish, runs } = setup();

  const first = request("w1:p1", "t1");
  const second = request("w1:p2", "t1");
  finish(OK);

  expect(await first).toEqual(OK);
  expect(await second).toEqual(OK);
  expect(runs()).toBe(2);
});

test("a succeeded request on one pane is not mistaken for the same question id on another pane", async () => {
  const { request, finish, runs } = setup();
  const first = request("w1:p1", "t1");
  finish(OK);
  await first;

  const other = request("w1:p2", "t1");
  finish(OK);
  await other;

  expect(runs()).toBe(2);
});

test("a pane accepts another question once the running one has finished", async () => {
  const { request, finish, runs } = setup();
  const first = request("w1:p1", "t1");
  finish(OK);
  await first;

  const next = request("w1:p1", "t2");
  finish(OK);

  expect(await next).toEqual(OK);
  expect(runs()).toBe(2);
});

test("a repeat of a succeeded request is answered with the success without running again", async () => {
  const { request, finish, runs } = setup();
  const first = request("w1:p1", "t1");
  finish(OK);
  await first;

  expect(await request("w1:p1", "t1")).toEqual(OK);
  expect(runs()).toBe(1);
});

test("a succeeded request is forgotten after its lifetime", async () => {
  const { request, finish, runs, advance } = setup();
  const first = request("w1:p1", "t1");
  finish(OK);
  await first;

  advance(1_001);
  const again = request("w1:p1", "t1");
  finish(OK);
  await again;

  expect(runs()).toBe(2);
});

test("a different question after a succeeded one is not mistaken for a repeat", async () => {
  const { request, finish, runs } = setup();
  const first = request("w1:p1", "t1");
  finish(OK);
  await first;

  const next = request("w1:p1", "t2");
  finish(FAILED);

  expect(await next).toEqual(FAILED);
  expect(runs()).toBe(2);
});

test("a failure is not remembered as done and is never run again by itself", async () => {
  const { request, finish, runs } = setup();
  const first = request("w1:p1", "t1");
  finish(FAILED);

  expect(await first).toEqual(FAILED);
  expect(runs()).toBe(1);

  const again = request("w1:p1", "t1");
  finish(OK);

  expect(await again).toEqual(OK);
  expect(runs()).toBe(2);
});

test("a run that throws does not block the pane", async () => {
  const dedupe = createAnswerDedupe({ now: () => 0 });

  await expect(dedupe("w1:p1", "t1", () => Promise.reject(new Error("boom")))).rejects.toThrow(
    "boom",
  );

  expect(await dedupe("w1:p1", "t1", async () => OK)).toEqual(OK);
});
