import { describe, expect, test } from "bun:test";
import type { ChatSnapshot } from "./chat/contract";
import {
  agyAnswerPlan,
  agyDialogAtStart,
  keepLiveQuestion,
  parseAgyQuestionDialog,
} from "./agy-dialog";

const STATUS = "esc to cancel              auto · Gemini 4 Beam · low";

const screen = (...body: string[]) =>
  [
    "> ask_question を使って質問してください。",
    "",
    "? 好きな色は？",
    "",
    "Question",
    "─────────────────────────────────────────────────────────",
    "",
    ...body,
    STATUS,
  ].join("\n");

const FIRST_OF_TWO = screen(
  "Question 1/2: 好きな色は？",
  "",
  "> 1. 赤",
  "  2. 青",
  "  3. 緑",
  "  4. Write-in...",
  "",
  "  ↑/↓ Navigate · → Next · enter Select · esc Skip",
);

describe("ダイアログの画面の読み方", () => {
  test("質問のページ・総数・カーソルのある項目を読む", () => {
    expect(parseAgyQuestionDialog(FIRST_OF_TWO)).toEqual({
      page: 1,
      total: 2,
      cursor: 1,
      writeIn: false,
      navigating: true,
    });
  });

  test("複数選択の画面は、項目に [ ] が付いてもカーソルを読める", () => {
    const text = screen(
      "Question 2/2: 好きな動物は？",
      "",
      "  1. [x] 犬",
      "  2. [ ] 猫",
      "> 3. [x] 鳥",
      "  4. Write-in...",
      "",
      "  ↑/↓ Navigate · ← Back · space Toggle · enter Submit All",
    );
    expect(parseAgyQuestionDialog(text)).toMatchObject({ page: 2, total: 2, cursor: 3 });
  });

  test("Write-in の入力中は、選択を受け付けない画面として読む", () => {
    const text = screen(
      "Question 1/1: 好きな色は？",
      "",
      "  3. 緑",
      "> 4. Write-in...",
      "",
      "  Your answer:",
      "",
      "  enter Submit · esc Back",
    );
    expect(parseAgyQuestionDialog(text)).toMatchObject({ writeIn: true, navigating: false });
  });

  test("折り返された質問文・選択肢・フッターでも、行頭の語で読める", () => {
    const text = screen(
      "Question 1/1:",
      "これはとても長い質問文で、端末の幅を超えて折り返されるときの",
      "画面を確かめるために書いています。",
      "",
      "> 1.",
      "とても長い選択肢の名前で、こちらも折り返されます",
      "  2. 青",
      "  4. Write-in...",
      "",
      "  ↑/↓ Navigate · enter Select · esc",
      "Skip",
    );
    expect(parseAgyQuestionDialog(text)).toMatchObject({ page: 1, total: 1, cursor: 1 });
  });

  test("回答後に出力が続く画面や、ダイアログの無い画面は読まない", () => {
    expect(parseAgyQuestionDialog("> \n")).toBeNull();
    const answered = [
      FIRST_OF_TWO,
      "? 好きな色は？",
      "> 青",
      "ご回答ありがとうございます。",
      "",
      "続きの説明です。",
      "もう少し続きます。",
      "さらに続きます。",
      "最後の行です。",
    ].join("\n");
    expect(parseAgyQuestionDialog(answered)).toBeNull();
  });

  test("フッターが無い（描画の途中）画面は読まない", () => {
    expect(parseAgyQuestionDialog("Question 1/2: 好きな色は？\n> 1. 赤\n  2. 青")).toBeNull();
  });
});

describe("キー列を最初から再生してよい画面", () => {
  test("1 ページ目の先頭にカーソルがあり、質問数が合うときだけ", () => {
    expect(agyDialogAtStart(parseAgyQuestionDialog(FIRST_OF_TWO), 2)).toBe(true);
    expect(agyDialogAtStart(parseAgyQuestionDialog(FIRST_OF_TWO), 3)).toBe(false);
  });

  test("カーソルを動かした後や、2 ページ目や、Write-in 入力中は再生しない", () => {
    const moved = FIRST_OF_TWO.replace("> 1. 赤", "  1. 赤").replace("  2. 青", "> 2. 青");
    expect(agyDialogAtStart(parseAgyQuestionDialog(moved), 2)).toBe(false);
    const second = FIRST_OF_TWO.replace("Question 1/2", "Question 2/2");
    expect(agyDialogAtStart(parseAgyQuestionDialog(second), 2)).toBe(false);
    expect(agyDialogAtStart(null, 2)).toBe(false);
  });
});

const single = (question: string, ...labels: string[]) => ({
  question,
  multiSelect: false,
  options: labels.map((label) => ({ label })),
});
const multi = (question: string, ...labels: string[]) => ({
  question,
  multiSelect: true,
  options: labels.map((label) => ({ label })),
});

describe("回答をダイアログのキー列にする", () => {
  test("単一選択は、選ぶ項目まで ↓ を押して Enter", () => {
    const questions = [single("色は？", "赤", "青", "緑")];
    expect(agyAnswerPlan(questions, [{ question: "色は？", labels: ["赤"] }])).toEqual([
      { keys: ["enter"] },
    ]);
    expect(agyAnswerPlan(questions, [{ question: "色は？", labels: ["緑"] }])).toEqual([
      { keys: ["down", "down", "enter"] },
    ]);
  });

  test("複数選択は、選択肢の並び順に ↓ と space で切り替え、最後に Enter", () => {
    const questions = [multi("動物は？", "犬", "猫", "鳥")];
    // 入れた順に依存しない。
    expect(agyAnswerPlan(questions, [{ question: "動物は？", labels: ["鳥", "犬"] }])).toEqual([
      { keys: ["space", "down", "down", "space", "enter"] },
    ]);
  });

  test("Write-in は、選択肢の数だけ ↓ を押した項目で本文を打って確定する", () => {
    const questions = [single("色は？", "赤", "青", "緑")];
    expect(agyAnswerPlan(questions, [{ question: "色は？", text: "紫" }])).toEqual([
      { keys: ["down", "down", "down", "enter"] },
      { text: "紫" },
      { keys: ["enter"] },
    ]);
  });

  test("本文は 1 行に揃えて打つ。改行やタブは空白になる", () => {
    const questions = [multi("動物は？", "犬", "猫")];
    expect(agyAnswerPlan(questions, [{ question: "動物は？", text: " うさぎ\n  かめ\t" }])).toEqual(
      [{ keys: ["down", "down", "enter"] }, { text: "うさぎ かめ" }, { keys: ["enter"] }],
    );
  });

  test("複数の質問は、ページをまたいで 1 本のキー列につなぐ", () => {
    const questions = [
      multi("果物は？", "りんご", "みかん", "ぶどう"),
      single("色は？", "赤", "青", "緑"),
      multi("動物は？", "犬", "猫", "鳥"),
    ];
    expect(
      agyAnswerPlan(questions, [
        { question: "果物は？", labels: ["りんご", "みかん"] },
        { question: "色は？", labels: ["緑"] },
        { question: "動物は？", labels: ["鳥"] },
      ]),
    ).toEqual([
      {
        // 1 問目（りんご・みかん）、2 問目（緑）、3 問目（鳥）の順。
        keys: [
          "space",
          "down",
          "space",
          "enter",
          "down",
          "down",
          "enter",
          "down",
          "down",
          "space",
          "enter",
        ],
      },
    ]);
  });

  test("Write-in の後のページは、その本文の確定の Enter に続けて操作する", () => {
    const questions = [single("色は？", "赤", "青"), single("動物は？", "犬", "猫")];
    expect(
      agyAnswerPlan(questions, [
        { question: "色は？", text: "紫" },
        { question: "動物は？", labels: ["猫"] },
      ]),
    ).toEqual([
      { keys: ["down", "down", "enter"] },
      { text: "紫" },
      { keys: ["enter", "down", "enter"] },
    ]);
  });

  test("質問ごとの回答が揃わない・選択肢に無い・単一選択に複数・空の回答は作らない", () => {
    const questions = [single("色は？", "赤", "青"), multi("動物は？", "犬", "猫")];
    const color = { question: "色は？", labels: ["赤"] };
    const animal = { question: "動物は？", labels: ["犬"] };
    expect(agyAnswerPlan(questions, [color, animal])).not.toBeNull();
    expect(agyAnswerPlan(questions, [color])).toBeNull();
    expect(agyAnswerPlan(questions, [color, color])).toBeNull();
    expect(agyAnswerPlan(questions, [{ ...color, labels: ["黄"] }, animal])).toBeNull();
    expect(agyAnswerPlan(questions, [{ ...color, labels: ["赤", "青"] }, animal])).toBeNull();
    expect(agyAnswerPlan(questions, [{ ...color, labels: [] }, animal])).toBeNull();
    expect(agyAnswerPlan(questions, [{ question: "色は？", text: " " }, animal])).toBeNull();
    expect(agyAnswerPlan(questions, [color, { ...animal, labels: ["犬", "犬"] }])).toBeNull();
  });
});

describe("端末にダイアログが出ていない質問は待ちにしない", () => {
  const snapshot = {
    etag: "abc",
    messages: [],
    model: null,
    effort: null,
    truncated: false,
    context: null,
    compaction: null,
    pending: {
      kind: "question",
      toolUseId: "agy:1",
      tool: "ask_question",
      questions: [
        { question: "好きな色は？", header: null, multiSelect: false, options: [] },
        { question: "好きな動物は？", header: null, multiSelect: false, options: [] },
      ],
    },
  } satisfies ChatSnapshot;
  const screen =
    (text: string, truncated = false) =>
    async () => ({
      paneId: "w1:p1",
      text,
      truncated,
      revision: 1,
    });

  test("質問数の合うダイアログが出ていれば、そのまま返す", async () => {
    expect(await keepLiveQuestion(snapshot, screen(FIRST_OF_TWO))).toBe(snapshot);
  });

  test("ダイアログが無い・質問数が違う・途中で切れた・読めない画面では、待ちを落として etag も変える", async () => {
    const unreadable = async () => {
      throw new Error("socket");
    };
    for (const read of [
      screen("> \n"),
      screen(FIRST_OF_TWO.replace("Question 1/2", "Question 1/3")),
      screen(FIRST_OF_TWO, true),
      unreadable,
    ]) {
      const shown = await keepLiveQuestion(snapshot, read);
      expect(shown.pending).toBeUndefined();
      expect(shown.etag).not.toBe(snapshot.etag);
    }
  });

  test("待ちを落とした表示の etag は、読むたびに同じになる", async () => {
    const first = await keepLiveQuestion(snapshot, screen("> \n"));
    const second = await keepLiveQuestion(snapshot, screen("> \n"));
    expect(first.etag).toBe(second.etag);
  });

  test("質問ではない待ちや、待ちの無い会話は画面を読まずに返す", async () => {
    const never = async () => {
      throw new Error("unexpected read");
    };
    const plain = { ...snapshot, pending: undefined };
    expect(await keepLiveQuestion(plain, never)).toBe(plain);
    const tool = {
      ...snapshot,
      pending: { kind: "tool", toolUseId: "t", tool: "Bash", summary: null },
    } satisfies ChatSnapshot;
    expect(await keepLiveQuestion(tool, never)).toBe(tool);
  });
});
