import { describe, expect, test } from "bun:test";
import { isPiEditorEmpty } from "./pi-editor";

const RULE = "─".repeat(100);
const FOOTER = [
  "/work/example",
  "0.0%/1.0M (auto)                                             (example) model-a • low",
];

// Pi 1.8.0 の実機の画面から、パスとモデル名を架空のものに替えて写した。枠線は端末幅（100 桁）いっぱい。
function screen(
  editor: string[],
  below: string[] = FOOTER,
  top: string = RULE,
  bottom: string = RULE,
): string {
  return [
    "",
    "",
    " Press ctrl+o to show full startup help",
    "",
    top,
    ...editor,
    bottom,
    ...below,
    "",
  ].join("\n");
}

// ラベルを中央に置き、全体を端末幅にそろえた枠線。
function labeled(label: string): string {
  const side = (100 - label.length - 2) / 2;
  return `${"─".repeat(Math.floor(side))} ${label} ${"─".repeat(Math.ceil(side))}`;
}

describe("isPiEditorEmpty", () => {
  test("is empty when nothing is between the rules", () => {
    expect(isPiEditorEmpty(screen([""]))).toBe(true);
  });

  test("is empty while the agent works, whose top rule carries a label", () => {
    const label = "── ⠼ Working (0s) ";
    const top = `${label}${"─".repeat(100 - label.length)}`;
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

  // 下書きが表示の高さを超えると、本文は枠の外へ隠れ、見えるのは空行だけになる（Pi 1.8.0）。
  test("is not empty when the top rule says a draft is scrolled out of view", () => {
    const hidden = screen(["", "", "", "", ""], FOOTER, labeled("↑ 2 more"));
    expect(isPiEditorEmpty(hidden)).toBe(false);
    const oneLine = screen([""], FOOTER, labeled("↑ 1 more"));
    expect(isPiEditorEmpty(oneLine)).toBe(false);
  });

  test("is not empty when the bottom rule says a draft continues below", () => {
    expect(isPiEditorEmpty(screen([""], FOOTER, RULE, labeled("↓ 1 more")))).toBe(false);
  });

  // 下書きの罫線は枠線に見える。入力欄の中の行は端末幅より 1 桁狭く、枠線と長さが揃わない。
  test.each([
    ["a short rule after the first line", ["first line", "─".repeat(4), ""]],
    ["a rule that is the whole draft", ["─".repeat(4)]],
    ["the widest rule a line can hold", ["─".repeat(99), ""]],
    ["a rule that wrapped onto a second line", ["─".repeat(99), "─"]],
  ])("is not empty when the draft holds %s", (_, editor) => {
    expect(isPiEditorEmpty(screen(editor))).toBe(false);
  });

  // 結合文字や全角を含む見出しは、コードポイント数と表示桁が食い違う。罫線の長さを枠線と同じに
  // 見せかけられるので、枠線と読まない。
  test.each([
    ["a combining accent", `${"─".repeat(48)} e\u0301 ${"─".repeat(48)}`],
    ["a wide character", `${"─".repeat(48)} あ ${"─".repeat(49)}`],
  ])("is not empty when a draft rule has a label with %s", (_, rule) => {
    expect([...rule]).toHaveLength(100);
    expect(isPiEditorEmpty(screen(["body", rule, ""]))).toBe(false);
  });

  // 空行だけの下書きに足すと、先頭が空白の本文になり、コマンドとして読まれない恐れがある。
  test("is not empty with a draft of blank lines only", () => {
    expect(isPiEditorEmpty(screen(["", ""]))).toBe(false);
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
