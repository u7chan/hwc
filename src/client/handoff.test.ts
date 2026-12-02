import { expect, test } from "bun:test";
import { handoffNotice } from "./handoff";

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
    "状態が起動の間に変わりました",
  );
  expect(handoffNotice({ result: "skipped", reason: "empty_chat" })).toContain(
    "渡せる会話がありません",
  );
  expect(handoffNotice({ result: "skipped", reason: "unreadable" })).toContain("読めませんでした");
});
