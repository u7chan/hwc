import { expect, test } from "bun:test";
import { agyLiveOutput } from "./agy-live-output";

const RULE = "─".repeat(50);
const STATUS = "esc to cancel              auto · Beam · low";
const FOOTER = [RULE, "> 端末の下書き", "  下書きの続き", RULE, STATUS].join("\n");
const screen = (body: string) => `> 港の様子を教えて\n\n${body}\n${FOOTER}\n`;

test("the current reply keeps ANSI without the banner, prompt, or composer and progress chrome", () => {
  const echo = "\x1b[34m> 港の様子を\x1b[0m\n  教えて\n\n  2 行で";
  const answer = "  \x1b[36m灯りが見えます。\x1b[0m\n  波は穏やかです。";
  const frame = [
    "Antigravity CLI (demo)",
    "> 以前の発言",
    "  以前の返答",
    echo,
    "",
    "▸ Thought for 3s",
    "",
    answer,
    "⣻  Generating…",
    "└ Tokens: 30",
    FOOTER,
  ].join("\n");
  expect(agyLiveOutput(frame, "港の様子を教えて\n\n2 行で")).toBe(answer);
});

test("text and tool output that look like chrome stay in the body", () => {
  const answer = [
    "  > example",
    `  ${RULE}`,
    "  esc to cancel is shown in the reference",
    "└ result",
  ].join("\n");
  expect(agyLiveOutput(screen(answer), "港の様子を教えて")).toBe(answer);
});

test("chrome without any reply is not displayed", () => {
  expect(
    agyLiveOutput(screen("▸ Thought for 1m 3s\n\n⣻  Generating…"), "港の様子を教えて"),
  ).toBeNull();
  expect(
    agyLiveOutput(`> 港の様子を教えて\n⣻  Generating…\n${FOOTER}`, "港の様子を教えて"),
  ).toBeNull();
});

test("a prompt prefix or a previous prompt cannot anchor a preview", () => {
  const answer = "  灯りが見えます。";
  const expanded = `> 港の様子を教えて\n  追加の指示\n\n${answer}\n${FOOTER}`;
  const previous = screen(`${answer}\n\n> 別の発言\n\n  別の出力`);
  expect(agyLiveOutput(expanded, "港の様子を教えて")).toBeNull();
  expect(agyLiveOutput(previous, "港の様子を教えて")).toBeNull();
  expect(agyLiveOutput(`${answer}\n${FOOTER}`, "港の様子を教えて")).toBeNull();
});

test("missing or unknown composer boundaries are not passed through as terminal text", () => {
  const body = "> 港の様子を教えて\n\n  灯りが見えます。";
  for (const suffix of [
    STATUS,
    `${RULE}\n> \n${RULE}─\n${STATUS}`,
    `${RULE}\nλ unknown composer\n${RULE}\n${STATUS}`,
    `${RULE}\n> \n${RULE}\n? for shortcuts`,
  ]) {
    expect(agyLiveOutput(`${body}\n${suffix}`, "港の様子を教えて")).toBeNull();
  }
});
