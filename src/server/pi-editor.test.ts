import { describe, expect, test } from "bun:test";
import { isPiEditorEmpty } from "./pi-editor";

const RULE = "─".repeat(100);
const FOOTER = [
  "/work/example",
  "0.0%/1.0M (auto)                                             (example) model-a • low",
];

// Pi 1.8.0 の実機の画面から、パスとモデル名を架空のものに替えて写した。
function screen(editor: string[], below: string[] = FOOTER, top: string = RULE): string {
  return [
    "",
    "",
    " Press ctrl+o to show full startup help",
    "",
    top,
    ...editor,
    RULE,
    ...below,
    "",
  ].join("\n");
}

describe("isPiEditorEmpty", () => {
  test("is empty when nothing is between the rules", () => {
    expect(isPiEditorEmpty(screen([""]))).toBe(true);
  });

  test("is empty while the agent works, whose top rule carries a label", () => {
    const top = `── ⠏ Working ${"─".repeat(80)}`;
    expect(isPiEditorEmpty(screen([""], FOOTER, top))).toBe(true);
  });

  test("reads the footer that wraps on a narrow terminal", () => {
    const below = [
      "/work/example/with/a/long",
      "path",
      "0.0%/1.0M (auto)",
      "(example) model-a • low",
    ];
    expect(isPiEditorEmpty(screen([""], below))).toBe(true);
  });

  // 下書きに `/thinking high` を足すと、全体が 1 本のプロンプトとしてモデルへ渡る（Pi 1.8.0）。
  test("is not empty with a draft", () => {
    expect(isPiEditorEmpty(screen(["my draft"]))).toBe(false);
  });

  test("is not empty with a draft that spans lines", () => {
    expect(isPiEditorEmpty(screen(["first line", "", "third line"]))).toBe(false);
  });

  test("is not empty with only a slash that opens the command menu", () => {
    const below = ["→ thinking    <level> — Set thinking level", ...FOOTER];
    expect(isPiEditorEmpty(screen(["/thin"], below))).toBe(false);
  });

  // 入力欄が空に見えても、メニューが下枠の直後に出ていれば入力は別の画面が受ける。
  test("is not empty when a menu sits between the rule and the footer", () => {
    const below = ["→ model          <provider/model> — Select model", ...FOOTER];
    expect(isPiEditorEmpty(screen([""], below))).toBe(false);
  });

  test("is not empty in the session tree picker, which fills the frame", () => {
    const picker = screen(
      ["  Session Tree", "  Type to search:"],
      [RULE, "  No entries found", "  (0/0)", RULE, ...FOOTER],
    );
    expect(isPiEditorEmpty(picker)).toBe(false);
  });

  test("is not empty in the model picker, which has no editor frame of its own", () => {
    const picker = [
      " Press ctrl+o to show full startup help",
      "",
      RULE,
      "  Select model",
      "    gpt-4.1 [openai]",
      "  (1/74)",
      "  Enter to select · Escape/Ctrl+C to cancel",
      RULE,
      ...FOOTER,
    ].join("\n");
    expect(isPiEditorEmpty(picker)).toBe(false);
  });

  test("is not empty when the footer does not start with the working directory", () => {
    expect(isPiEditorEmpty(screen([""], ["Do you trust this folder?", ...FOOTER]))).toBe(false);
  });

  test("is not empty without a footer", () => {
    expect(isPiEditorEmpty(screen([""], []))).toBe(false);
  });

  test("is not empty when the footer runs on past what Pi draws", () => {
    expect(isPiEditorEmpty(screen([""], [...FOOTER, "/a", "/b", "/c"]))).toBe(false);
  });

  test.each([
    ["a blank screen", ""],
    ["a single rule", `${RULE}\n/work/example\n`],
    ["a shell prompt", "user@host:~/work$ pi\n"],
  ])("is not empty on %s", (_, text) => {
    expect(isPiEditorEmpty(text)).toBe(false);
  });
});
