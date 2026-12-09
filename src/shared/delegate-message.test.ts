import { expect, test } from "bun:test";
import {
  delegateReplyText,
  delegateText,
  parseDelegateMessage,
  TOOL_REPLY_GUIDE,
} from "./delegate-message";

// 実機のペイン ID は w8W:p4 や wN3:p1 の形で、固定の w1:p1 形とは限らない。
const IDS = ["w1:p1", "w8W:p4", "wN3:p1"];

test.each(IDS)("reads back a request that was built for %s, with the body after the note", (id) => {
  const text = delegateText(id, "テストを直して\n\n- 手順 3\n- 手順 4", TOOL_REPLY_GUIDE);

  expect(parseDelegateMessage(text)).toEqual({
    delegate: { kind: "request", from: id },
    body: "テストを直して\n\n- 手順 3\n- 手順 4",
  });
});

test("reads a one-way request the same way, whether or not it asks for a reply", () => {
  expect(parseDelegateMessage(delegateText("w8W:p2", "メモです", null))).toEqual({
    delegate: { kind: "request", from: "w8W:p2" },
    body: "メモです",
  });
});

test("a request that asks for a shell return keeps the command in a one-line note and still reads back", () => {
  const command = "/opt/bun /state/mcp-reply/abc.mjs w8W:p4";
  const text = delegateText("w8W:p2", "調べて", { kind: "shell", command });
  const note = text.slice(0, text.indexOf("\n\n"));

  expect(note).not.toContain("\n");
  // 返す側（コマンドが名乗るペイン）のあとに、返却先と status を並べる。
  expect(note).toContain(`${command} w8W:p2 completed`);
  expect(note).toContain("<<'HWC_REPLY'");
  expect(note).not.toContain("delegate_reply");
  expect(parseDelegateMessage(text)).toEqual({
    delegate: { kind: "request", from: "w8W:p2" },
    body: "調べて",
  });
});

test("a request with no return route asks for nothing back", () => {
  expect(delegateText("w1:p1", "メモ", null)).not.toMatch(/返して|返却|HWC_REPLY/);
});

test.each(IDS)("reads back a reply from %s, with its status", (id) => {
  expect(parseDelegateMessage(delegateReplyText(id, "completed", "直しました"))).toEqual({
    delegate: { kind: "reply", from: id, status: "completed" },
    body: "直しました",
  });
  expect(parseDelegateMessage(delegateReplyText(id, "blocked", "権限が足りません"))).toEqual({
    delegate: { kind: "reply", from: id, status: "blocked" },
    body: "権限が足りません",
  });
});

test("a request is not taken for a reply, though the request marker is the start of the reply marker", () => {
  const reply = parseDelegateMessage(delegateReplyText("w1:p2", "completed", "済み"));
  const request = parseDelegateMessage(delegateText("w1:p2", "お願い", TOOL_REPLY_GUIDE));

  expect(reply?.delegate.kind).toBe("reply");
  expect(request?.delegate.kind).toBe("request");
});

test("keeps a body that starts with a command character or holds another marker as it is", () => {
  const body = "/quit\n\n[hwc:delegate from=w9:p9] 入れ子ではなく、ただの本文";

  expect(parseDelegateMessage(delegateText("w1:p1", body, TOOL_REPLY_GUIDE))?.body).toBe(body);
});

test("reads from the marker alone, so a changed note wording still reads", () => {
  expect(parseDelegateMessage("[hwc:delegate from=w2:p3] 文言が変わっても\n\n本文")).toEqual({
    delegate: { kind: "request", from: "w2:p3" },
    body: "本文",
  });
  expect(parseDelegateMessage("[hwc:delegate_reply from=w2:p3 status=blocked]\n\n本文")).toEqual({
    delegate: { kind: "reply", from: "w2:p3", status: "blocked" },
    body: "本文",
  });
});

test.each([
  ["a plain message", "テストを直して"],
  ["an empty text", ""],
  ["a marker that is not at the start", "前置き [hwc:delegate from=w1:p1] 注記\n\n本文"],
  ["a marker that is not closed", "[hwc:delegate from=w1:p1 注記\n\n本文"],
  ["a name that is not delegate", "[hwc:delegates from=w1:p1] 注記\n\n本文"],
  ["a request marker with no space after the name", "[hwc:delegatefrom=w1:p1] 注記\n\n本文"],
  ["a request with no sender", "[hwc:delegate from=] 注記\n\n本文"],
  ["a request whose sender has a space", "[hwc:delegate from=w1 p1] 注記\n\n本文"],
  ["a reply with no status", "[hwc:delegate_reply from=w1:p1] 注記\n\n本文"],
  [
    "a reply with a status that is not known",
    "[hwc:delegate_reply from=w1:p1 status=done] 注記\n\n本文",
  ],
  ["a note with no blank line before the body", "[hwc:delegate from=w1:p1] 注記\n本文"],
  ["a note with no body", "[hwc:delegate from=w1:p1] 注記"],
  ["a blank body", "[hwc:delegate from=w1:p1] 注記\n\n  \n"],
  ["a blank reply body", "[hwc:delegate_reply from=w1:p1 status=completed] 注記\n\n \n"],
])("reads %s as a normal message", (_name, text) => {
  expect(parseDelegateMessage(text)).toBeNull();
});
