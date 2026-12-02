import { expect, test } from "bun:test";
import { canRetryHandoff, handoffNotice } from "./handoff";

test("a handoff that was sent needs no notice", () => {
  expect(handoffNotice({ result: "sent" })).toBeNull();
});

test("not sent and unknown read differently, and unknown never invites a resend", () => {
  const skipped = handoffNotice({ result: "skipped", reason: "rejected" })!;
  const unknown = handoffNotice({ result: "unknown" })!;
  expect(skipped).toStartWith("引継ぎ文は送っていません。");
  expect(unknown).toStartWith("引継ぎ文が届いたか確認できませんでした。");
  expect(unknown).toContain("再送はしません");
});

test("each reason for not sending says why", () => {
  expect(handoffNotice({ result: "skipped", reason: "different_checkout" })).toContain(
    "同じ Git のチェックアウト",
  );
  expect(handoffNotice({ result: "skipped", reason: "changed" })).toContain(
    "状態が、起動のときと変わっています",
  );
  expect(handoffNotice({ result: "skipped", reason: "empty_chat" })).toContain(
    "渡せる会話がありません",
  );
  expect(handoffNotice({ result: "skipped", reason: "unreadable" })).toContain("読めませんでした");
});

test("a retry with nothing left says so", () => {
  const notice = handoffNotice({ result: "skipped", reason: "no_pending" })!;
  expect(notice).toContain("送り直せる引継ぎ文が残っていません");
});

test("only a refusal can be sent again", () => {
  expect(canRetryHandoff({ result: "skipped", reason: "rejected" })).toBe(true);
  expect(canRetryHandoff({ result: "sent" })).toBe(false);
  expect(canRetryHandoff({ result: "unknown" })).toBe(false);
  expect(canRetryHandoff({ result: "skipped", reason: "changed" })).toBe(false);
  expect(canRetryHandoff({ result: "skipped", reason: "no_pending" })).toBe(false);
});
