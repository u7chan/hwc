import { expect, test } from "bun:test";
import { codexLiveOutput } from "./codex-live-output";

const HINT = "  ← for agents · ? for shortcuts";
const STATUS = "  GPT-6-Luna medium · /home/example/project";
const COMPOSER = ["› Ask Codex to do anything", "", STATUS, HINT].join("\n");
const HEAD = ["  >_ OpenAI Codex (v1.0.0)", "     /home/example/project", "", ""].join("\n");

const screen = (body: string, progress = true) =>
  [
    HEAD,
    "› 港の様子を教えてください",
    "",
    "",
    body,
    "",
    "",
    ...(progress ? ["• Working (3s • esc to interrupt)", "", ""] : []),
    COMPOSER,
    "",
  ].join("\n");

test("the current reply keeps ANSI without the header, prompt, progress, or composer", () => {
  const answer = "• \x1b[36m灯台の明かりを確認しました。\x1b[0m\n  波は穏やかです。";
  expect(codexLiveOutput(screen(answer), "港の様子を教えてください")).toBe(answer);
});

test("the reply is shown while the output has filled the transcript and the progress line is gone", () => {
  const answer = ["• 灯台の明かりを確認しています。", "  波は穏やかです。"].join("\n");
  expect(codexLiveOutput(screen(answer, false), "港の様子を教えてください")).toBe(answer);
});

test("a progress line whose header is a reasoning summary is not part of the reply", () => {
  const header = "• Checking the lighthouse. (3s • esc to interrupt)";
  const answer = "• 灯台の明かりを確認しています。";
  expect(
    codexLiveOutput(
      screen(answer).replace("• Working (3s • esc to interrupt)", header),
      "港の様子を教えてください",
    ),
  ).toBe(answer);
});

test("a reasoning summary alone is not shown as the reply", () => {
  const header = "• Checking the lighthouse. (3s • esc to interrupt)";
  const frame = screen("").replace("• Working (3s • esc to interrupt)", header);
  expect(codexLiveOutput(frame, "港の様子を教えてください")).toBeNull();
});

test("a pending message below the progress line is not part of the reply", () => {
  const answer = "• 灯台の明かりを確認しています。";
  const pending = [
    "• Working (12s • esc to interrupt)",
    "• Messages to be submitted after next tool call",
    "  ↳ 追加の指示です。",
  ].join("\n");
  const frame = screen(answer).replace("• Working (3s • esc to interrupt)", pending);
  expect(codexLiveOutput(frame, "港の様子を教えてください")).toBe(answer);
});

test("a pending message without a visible progress line is not part of the reply", () => {
  const answer = "• 灯台の明かりを確認しています。";
  const pending = [
    "• Messages to be submitted at end of turn",
    "  ↳ 追加の指示です。",
    "  ↳ もう一つの指示です。",
  ].join("\n");
  const frame = screen(answer, false).replace("\n\n" + COMPOSER, `\n\n${pending}\n\n${COMPOSER}`);
  expect(codexLiveOutput(frame, "港の様子を教えてください")).toBe(answer);
});

test("queued follow-up inputs are not part of the reply", () => {
  const answer = "• 灯台の明かりを確認しています。";
  const queued = [
    "• Working (12s • esc to interrupt) · 1 background terminal running",
    "• Queued follow-up inputs",
    "  ↳ 追加の指示です。",
  ].join("\n");
  const frame = screen(answer).replace("• Working (3s • esc to interrupt)", queued);
  expect(codexLiveOutput(frame, "港の様子を教えてください")).toBe(answer);
});

test("a completion line after the reply is not part of the reply", () => {
  const answer = "• 灯台の明かりを確認しました。";
  const frame = [
    HEAD,
    "› 港の様子を教えてください",
    "",
    "",
    answer,
    "",
    "  Worked for 13s • 16:19",
    "",
    "",
    COMPOSER,
  ].join("\n");
  expect(codexLiveOutput(frame, "港の様子を教えてください")).toBe(answer);
});

test("a progress line that wraps on a narrow screen is not part of the reply", () => {
  const progress = [
    "• Working (12s • esc to interrupt)",
    "  · 1 background terminal running · /ps to view",
  ].join("\n");
  const answer = "• 灯台の明かりを確認しています。";
  const frame = screen(answer).replace("• Working (3s • esc to interrupt)", progress);
  expect(codexLiveOutput(frame, "港の様子を教えてください")).toBe(answer);
});

test("a progress line that names background terminals is not part of the reply", () => {
  const progress =
    "• Working (12s • esc to interrupt) · 1 background terminal running · /ps to view";
  const answer = "• 灯台の明かりを確認しています。";
  const frame = screen(answer).replace("• Working (3s • esc to interrupt)", progress);
  expect(codexLiveOutput(frame, "港の様子を教えてください")).toBe(answer);
});

test("a Markdown-rendered prompt echo is matched up to its first paragraph", () => {
  const prompt = [
    "次の条件で短く答えてください。",
    "",
    "- 見出しは1つ",
    "- 箇条書きは2つ",
    "",
    "題材は架空の港町です。",
  ].join("\n");
  const answer = ["• ## 灯波の港", "", "  • 灯台の光が、夜の入り江を淡く照らす。"].join("\n");
  const frame = [
    HEAD,
    "› 次の条件で短く答えてください。",
    "",
    "  • 見出しは1つ",
    "  • 箇条書きは2つ",
    "",
    "  題材は架空の港町です。",
    "",
    "",
    answer,
    "",
    "",
    "• Working (1s • esc to interrupt)",
    "",
    "",
    COMPOSER,
  ].join("\n");
  expect(codexLiveOutput(frame, prompt)).toBe(answer);
});

test("a prompt whose code fence disappears in the echo still anchors the reply", () => {
  const prompt = [
    "次のコードの意図を1行で説明してください。",
    "",
    "```ts",
    "const x = 1",
    "```",
  ].join("\n");
  const answer = "• x に 1 を入れています。";
  const frame = [
    HEAD,
    "› 次のコードの意図を1行で説明してください。",
    "",
    "  const x = 1",
    "",
    "",
    answer,
    "",
    "",
    "• Working (0s • esc to interrupt)",
    "",
    "",
    COMPOSER,
  ].join("\n");
  expect(codexLiveOutput(frame, prompt)).toBe(answer);
});

test("the reply continues on screen after the prompt has scrolled away", () => {
  const answer = [
    "  雨はまだ降っている。",
    "  傘を広げて外へ出る。",
    "",
    "• 地図の続きを開く。",
  ].join("\n");
  const frame = [
    "• # 雨の日の図書館",
    "",
    answer,
    "",
    "",
    "• Working (40s • esc to interrupt)",
    "",
    "",
    COMPOSER,
  ].join("\n");
  expect(codexLiveOutput(frame, "港の様子を教えてください")).toBe(
    ["• # 雨の日の図書館", "", answer].join("\n"),
  );
});

test("the startup screen and a missing reply are not shown as a preview", () => {
  const startup = [HEAD, "", "", "• Working (0s • esc to interrupt)", "", "", COMPOSER].join("\n");
  expect(codexLiveOutput(startup, "港の様子を教えてください")).toBeNull();
  expect(codexLiveOutput(screen("", true), "港の様子を教えてください")).toBeNull();
});

test("a previous prompt cannot anchor the current turn", () => {
  const frame = screen("• 灯台の明かりを確認しました。", true).replace(
    "› 港の様子を教えてください",
    "› 別の発言",
  );
  expect(codexLiveOutput(frame, "港の様子を教えてください")).toBeNull();
});

test("a prompt that only matches a prefix of the echo is not used", () => {
  const frame = screen("• 灯台の明かりを確認しました。", true).replace(
    "› 港の様子を教えてください",
    "› 港の様子を教えてください。もう一度",
  );
  expect(codexLiveOutput(frame, "港の様子を教えてください")).toBeNull();
});

test("missing or unknown composer boundaries are not passed through as terminal text", () => {
  const body = [HEAD, "› 港の様子を教えてください", "", "• 灯台の明かり。", ""].join("\n");
  for (const suffix of [
    "",
    `${STATUS}\n${HINT}`,
    ["> unknown composer", "", STATUS, HINT].join("\n"),
    ["> ", "", "  status", "  ? for shortcuts"].join("\n"),
  ]) {
    expect(codexLiveOutput(`${body}\n${suffix}`, "港の様子を教えてください")).toBeNull();
  }
});

test("reply lines that look like chrome stay in the reply", () => {
  const answer = [
    "• esc to interrupt の説明を書きます。",
    "  › これは発言ではない",
    "  • Working (3s • esc to interrupt)",
  ].join("\n");
  expect(codexLiveOutput(screen(answer), "港の様子を教えてください")).toBe(answer);
});
