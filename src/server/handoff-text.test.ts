import { expect, test } from "bun:test";
import type { ChatMessage } from "./chat/contract";
import {
  buildHandoffText,
  HANDOFF_NOTE,
  MAX_GIT_BYTES,
  MAX_GIT_LINES,
  truncateUtf8,
} from "./handoff-text";
import { MAX_TEXT_BYTES } from "./herdr/panes";

const git = { status: " M src/app.ts\n?? notes.md\n", diffStat: " src/app.ts | 2 +-\n" };
const bytes = (text: string) => new TextEncoder().encode(text).length;

let sequence = 0;
function message(role: ChatMessage["role"], text: string): ChatMessage {
  sequence += 1;
  return { id: `m${sequence}`, role, text, at: sequence };
}

test("the handoff starts with the fixed note and carries the git state", () => {
  const text = buildHandoffText(git, [message("user", "/new を実装して")]);
  expect(text.startsWith(HANDOFF_NOTE)).toBe(true);
  expect(text).toContain(" M src/app.ts\n?? notes.md");
  expect(text).toContain(" src/app.ts | 2 +-");
  expect(text).toContain("### 利用者\n/new を実装して");
});

test("a delegated request and result keep their sender and kind, and are not handed over as the user's words", () => {
  const request = {
    ...message("user", "テストを直して"),
    delegate: { kind: "request" as const, from: "w8W:p2" },
  };
  const result = {
    ...message("user", "権限がありません"),
    delegate: { kind: "reply" as const, from: "wN3:p1", status: "blocked" as const },
  };

  const text = buildHandoffText(git, [request, message("agent", "着手します"), result]);

  expect(text).toContain("### 別のペイン（w8W:p2）からの依頼\nテストを直して");
  expect(text).toContain("### 別のペイン（wN3:p1）からの返却（blocked）\n権限がありません");
  expect(text).not.toContain("### 利用者");
});

test("a checkout without HEAD keeps the status and omits only the diff stat", () => {
  const text = buildHandoffText({ status: "?? a.ts\n", diffStat: null }, []);
  expect(text).toContain("?? a.ts");
  expect(text).not.toContain("git diff --stat HEAD");
});

test("an empty conversation still hands over the note and the git state", () => {
  const text = buildHandoffText({ status: "", diffStat: "" }, []);
  expect(text.startsWith(HANDOFF_NOTE)).toBe(true);
  expect(text).toContain("（変更なし）");
  expect(text).not.toContain("## 会話の抜粋");
});

test("errors and task notifications are left out, synthetic Q&A is kept", () => {
  const text = buildHandoffText(git, [
    message("user", "調べて"),
    message("error", "rate limited"),
    message("task", "背景タスクが完了"),
    { ...message("agent", "どちらにしますか"), synthetic: true },
    { ...message("user", "A にする"), synthetic: true },
  ]);
  expect(text).not.toContain("rate limited");
  expect(text).not.toContain("背景タスクが完了");
  expect(text).toContain("どちらにしますか");
  expect(text).toContain("A にする");
});

test("the first user message and the latest messages survive, older ones are dropped", () => {
  const messages = [message("user", "最初の依頼")];
  for (let index = 0; index < 200; index += 1) {
    messages.push(message(index % 2 === 0 ? "agent" : "user", `発言 ${index} ${"あ".repeat(200)}`));
  }
  const text = buildHandoffText(git, messages);
  expect(bytes(text)).toBeLessThanOrEqual(MAX_TEXT_BYTES);
  expect(text).toContain("最初の依頼");
  expect(text).toContain("発言 199 ");
  expect(text).not.toContain("発言 0 ");
  expect(text).toMatch(/\[… \d+ 件の発言を省略\]/);
  // 先頭の発言、省略の行、末尾の順に並ぶ。
  expect(text.indexOf("最初の依頼")).toBeLessThan(text.indexOf("件の発言を省略"));
  expect(text.indexOf("件の発言を省略")).toBeLessThan(text.indexOf("発言 199 "));
});

test("a message larger than the remaining budget is truncated with a marker", () => {
  const huge = "い".repeat(MAX_TEXT_BYTES);
  const text = buildHandoffText(git, [message("user", huge)]);
  expect(bytes(text)).toBeLessThanOrEqual(MAX_TEXT_BYTES);
  expect(text).toContain("[… この発言の残りを省略]");
  expect(text).not.toContain("�");
});

test("a chained handoff leaves room for the latest messages", () => {
  const previous = buildHandoffText(git, [message("user", "う".repeat(MAX_TEXT_BYTES))]);
  const text = buildHandoffText(git, [
    message("user", previous),
    message("agent", "続きを実装しました"),
    message("user", "テストも直して"),
  ]);
  expect(bytes(text)).toBeLessThanOrEqual(MAX_TEXT_BYTES);
  expect(text.startsWith(HANDOFF_NOTE)).toBe(true);
  expect(text).toContain("続きを実装しました");
  expect(text).toContain("テストも直して");
});

test("the git state is capped in lines", () => {
  const status = Array.from({ length: 500 }, (_, index) => `?? f${index}`).join("\n");
  const text = buildHandoffText({ status, diffStat: null }, [message("user", "続けて")]);
  expect(text).toContain(`?? f${MAX_GIT_LINES - 1}\n[… 残り ${500 - MAX_GIT_LINES} 行を省略]`);
  expect(text).not.toContain(`?? f${MAX_GIT_LINES}\n`);
});

test("long git lines are capped in bytes and leave room for the conversation", () => {
  const status = Array.from({ length: 500 }, (_, index) => `?? ${"x".repeat(150)}${index}`).join(
    "\n",
  );
  const text = buildHandoffText({ status, diffStat: status }, [message("user", "続けて")]);
  expect(text).toContain("[… git の状態の残りを省略]");
  expect(bytes(text)).toBeLessThan(bytes(HANDOFF_NOTE) + MAX_GIT_BYTES + 200);
  expect(text).toContain("続けて");
});

test("every size of conversation fits in the send limit", () => {
  for (const size of [1, 100, 1_000, 5_000, 20_000]) {
    const messages = Array.from({ length: 50 }, (_, index) =>
      message(index % 2 === 0 ? "user" : "agent", "😀".repeat(size)),
    );
    expect(bytes(buildHandoffText(git, messages))).toBeLessThanOrEqual(MAX_TEXT_BYTES);
  }
});

test("truncation never splits a multi-byte character", () => {
  expect(truncateUtf8("あいう", 7)).toBe("あい");
  expect(truncateUtf8("😀a", 3)).toBe("");
  expect(truncateUtf8("abc", 10)).toBe("abc");
});
