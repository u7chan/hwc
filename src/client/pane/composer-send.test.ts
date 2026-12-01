import { expect, test } from "bun:test";
import type { AttachedFile } from "../attachment-store";
import { canSubmitComposer, composerSend, type SubmitGate, sendButtonView } from "./composer-send";

const attachment = (name: string | null, size = 10): AttachedFile => ({
  key: name ?? "uploading",
  name,
  size,
  controller: new AbortController(),
});

test("the draft is sent as written, with the names of the saved attachments", () => {
  const send = composerSend({
    kind: "draft",
    draft: "look at this",
    attachments: [attachment("a.png", 3), attachment(null), attachment("b.txt", 5)],
  });

  expect(send).toEqual({ text: "look at this", names: ["a.png", "b.txt"] });
});

test("a draft without attachments carries no names", () => {
  expect(composerSend({ kind: "draft", draft: "", attachments: [] })).toEqual({
    text: "",
    names: [],
  });
});

test("the chip sends the command and never the attachments", () => {
  expect(composerSend({ kind: "chip", id: "new", draft: "half written" })).toEqual({
    text: "/new",
    names: [],
  });
  expect(composerSend({ kind: "chip", id: "compact", draft: "shorten\n  the tail " })).toEqual({
    text: "/compact shorten the tail",
    names: [],
  });
});

test("a chip without a draft sends the bare command", () => {
  expect(composerSend({ kind: "chip", id: "compact", draft: "   " })).toEqual({
    text: "/compact",
    names: [],
  });
});

test("the menu item sends the command string on its own", () => {
  expect(composerSend({ kind: "menu", id: "new" })).toEqual({ text: "/new", names: [] });
  expect(composerSend({ kind: "menu", id: "compact" })).toEqual({ text: "/compact", names: [] });
});

const ready: SubmitGate = {
  inputDisabled: false,
  launchBlocked: false,
  sending: false,
  stopping: false,
  stop: false,
  sendable: true,
};

test("a ready composer submits its draft", () => {
  expect(canSubmitComposer(ready)).toBe(true);
});

test("a composer waiting for the stop reply refuses to send", () => {
  // 停止を押した直後は stopping が立ち、本文を打ってもボタンは無効のまま。
  // その Enter で送らないよう、ボタンと同じ判定を通す。
  expect(canSubmitComposer({ ...ready, stopping: true })).toBe(false);
});

test("a composer that is still sending refuses a second send", () => {
  expect(canSubmitComposer({ ...ready, sending: true })).toBe(false);
});

test("the stop button is not a send", () => {
  // 停止ボタンが出ている間の Enter は、送信ではなく何もしない。
  expect(canSubmitComposer({ ...ready, stop: true, sendable: false })).toBe(false);
  expect(canSubmitComposer({ ...ready, stop: true })).toBe(false);
});

test("a disabled or launching composer refuses to send", () => {
  expect(canSubmitComposer({ ...ready, inputDisabled: true })).toBe(false);
  expect(canSubmitComposer({ ...ready, launchBlocked: true })).toBe(false);
});

test("an empty draft has nothing to send", () => {
  expect(canSubmitComposer({ ...ready, sendable: false })).toBe(false);
});

const button = {
  stop: false,
  busy: false,
  launchBlocked: false,
  canSubmit: true,
};

test("a ready composer shows an enabled send button", () => {
  expect(sendButtonView(button)).toEqual({ stopButton: false, disabled: false });
});

test("an empty draft with a running agent turns the button into stop", () => {
  expect(sendButtonView({ ...button, stop: true, canSubmit: false })).toEqual({
    stopButton: true,
    disabled: false,
  });
});

test("the stop button stays disabled while the pane is launching", () => {
  // 起動の待ちは停止も受け付けない。押せてしまうと、起動中のまま停止と分からない
  // うちに前景のコマンドを中断できる。
  expect(sendButtonView({ ...button, stop: true, canSubmit: false, launchBlocked: true })).toEqual({
    stopButton: true,
    disabled: true,
  });
});

test("a stop reply wait keeps the send button and disables it", () => {
  expect(sendButtonView({ ...button, stop: true, busy: true, canSubmit: false })).toEqual({
    stopButton: false,
    disabled: true,
  });
});

test("a launching pane disables the send button too", () => {
  expect(sendButtonView({ ...button, launchBlocked: true })).toEqual({
    stopButton: false,
    disabled: true,
  });
  expect(sendButtonView({ ...button, canSubmit: false })).toEqual({
    stopButton: false,
    disabled: true,
  });
});
