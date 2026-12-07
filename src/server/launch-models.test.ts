import { expect, test } from "bun:test";
import type { ChatSnapshot } from "./chat/contract";
import { createLaunchModels } from "./launch-models";

const empty: ChatSnapshot = {
  etag: "etag-1",
  messages: [],
  model: null,
  effort: null,
  truncated: false,
  context: null,
  compaction: null,
};

const filledEtag = "etag-1+launch";

const beam = { provider: "example", id: "beam" };

test("fills an empty snapshot with the model and effort chosen at startup", () => {
  const launch = createLaunchModels();
  launch.remember("w1:p2", "pi", beam, "low");

  expect(launch.apply("w1:p2", "pi", empty)).toEqual({
    ...empty,
    etag: filledEtag,
    model: "beam",
    effort: "low",
  });
});

test("leaves an unselected effort unset and other panes untouched", () => {
  const launch = createLaunchModels();
  launch.remember("w1:p2", "pi", beam, null);

  expect(launch.apply("w1:p2", "pi", empty)).toEqual({
    ...empty,
    etag: filledEtag,
    model: "beam",
    effort: null,
  });
  expect(launch.apply("w1:p3", "pi", empty)).toEqual(empty);
});

test("keeps the effort the session already knows", () => {
  const launch = createLaunchModels();
  launch.remember("w1:p2", "pi", beam, "low");

  expect(launch.apply("w1:p2", "pi", { ...empty, effort: "high" })).toEqual({
    ...empty,
    etag: filledEtag,
    model: "beam",
    effort: "high",
  });
});

test("keeps the filled etag stable so unchanged clients can keep the snapshot", () => {
  const launch = createLaunchModels();
  launch.remember("w1:p2", "pi", beam, "low");

  const first = launch.apply("w1:p2", "pi", empty).etag;
  const second = launch.apply("w1:p2", "pi", empty).etag;

  // 補完前の etag とは別にし、補完している間は同じ値を返す。
  expect(first).not.toBe(empty.etag);
  expect(second).toBe(first);
});

test("yields to the session and keeps the selection for the next empty conversation", () => {
  const launch = createLaunchModels();
  launch.remember("w1:p2", "pi", beam, "low");
  const recorded = { ...empty, etag: "etag-2", model: "beam-mini" };

  // 会話にモデルが載っている間は、セッションの値だけを出す。
  expect(launch.apply("w1:p2", "pi", recorded)).toEqual(recorded);
  // /new で会話が空に戻ったら、また起動時の指定で補う。
  expect(launch.apply("w1:p2", "pi", empty)).toEqual({
    ...empty,
    etag: filledEtag,
    model: "beam",
    effort: "low",
  });
});

test("stops filling a pane that was forgotten", () => {
  const launch = createLaunchModels();
  launch.remember("w1:p2", "pi", beam, "low");
  launch.forget("w1:p2");

  expect(launch.apply("w1:p2", "pi", empty)).toEqual(empty);
});

test("does not fill a pane that now runs another agent", () => {
  const launch = createLaunchModels();
  launch.remember("w1:p2", "pi", beam, "low");

  // TUI で pi を終了し、hwc の外で同じペインに agy を起動した。ペイン id は同じまま。
  expect(launch.apply("w1:p2", "agy", empty)).toEqual(empty);
  expect(launch.read("w1:p2", "agy")).toBeNull();
  expect(launch.read("w1:p2", "pi")).toEqual({ model: "beam", effort: "low", autoReview: false });
});

test("fills from a selection recorded in one call", () => {
  const launch = createLaunchModels();
  launch.select("w1:p2", "pi", beam, "low");

  expect(launch.apply("w1:p2", "pi", empty)).toMatchObject({ model: "beam", effort: "low" });
});

test("clears the previous selection when the launch has no model", () => {
  const launch = createLaunchModels();
  launch.remember("w1:p2", "pi", beam, "low");
  launch.select("w1:p2", "pi", null, null);

  expect(launch.apply("w1:p2", "pi", empty)).toEqual(empty);
});
