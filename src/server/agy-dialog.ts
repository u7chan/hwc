import { createHash } from "node:crypto";
import type { AnswerQuestion, QuestionAnswer } from "../shared/answer";
import { flatText } from "../shared/flat-text";
import type { ChatSnapshot } from "./chat/contract";
import type { PaneOutput } from "./herdr/panes";

// agy の ask_question が開くダイアログ（docs/adr/antigravity-integration.md）。端末幅で
// 折り返されても行頭は崩れないので、行頭の語だけで読む。質問文や選択肢の文言は照合しない。
const HEADER = /^Question (\d+)\/(\d+):/;
const FOOTER = /^(?:↑\/↓ Navigate|enter Submit(?: All)? · esc Back)/;
const NAVIGATE = "↑/↓ Navigate";
const CURSOR = /^> (\d+)\./;
const WRITE_IN_PROMPT = "Your answer:";
// フッターの下に続く status line（`esc to cancel` と、モデル・mode）と、折り返された
// フッターの続き。これを超えて出力が続くなら、回答済みのダイアログが残っているだけ。
const MAX_LINES_BELOW_FOOTER = 4;

export type AgyDialog = {
  // 1 始まり。
  page: number;
  total: number;
  // カーソルがある項目の番号（1 始まり。末尾は Write-in）。見つからなければ null。
  cursor: number | null;
  // Write-in の入力欄を開いている。
  writeIn: boolean;
  // 選択を受け付ける画面（`↑/↓ Navigate`）か。Write-in 入力中は false。
  navigating: boolean;
};

// 端末に出ているダイアログを読む。会話を読み返す画面や、回答後の画面には出ない。
export function parseAgyQuestionDialog(text: string): AgyDialog | null {
  const lines = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line !== "");
  const header = lines.findLastIndex((line) => HEADER.test(line));
  if (header === -1) return null;
  const match = HEADER.exec(lines[header]!)!;
  const page = Number(match[1]);
  const total = Number(match[2]);
  if (page < 1 || total < 1 || page > total) return null;

  const footer = lines.findIndex((line, index) => index > header && FOOTER.test(line));
  if (footer === -1 || lines.length - footer - 1 > MAX_LINES_BELOW_FOOTER) return null;

  const body = lines.slice(header + 1, footer);
  const cursorLine = body.map((line) => CURSOR.exec(line)).find((found) => found !== null);
  return {
    page,
    total,
    cursor: cursorLine === undefined || cursorLine === null ? null : Number(cursorLine[1]),
    writeIn: body.includes(WRITE_IN_PROMPT),
    navigating: lines[footer]!.startsWith(NAVIGATE),
  };
}

// 先頭の質問の先頭の項目にカーソルがあり、質問数が合うときだけ、キー列を最初から再生できる。
// 途中のページや動かした後のカーソルへ送ると、別の項目を選んでしまう。
export function agyDialogAtStart(dialog: AgyDialog | null, questionCount: number): boolean {
  return (
    dialog !== null &&
    dialog.navigating &&
    !dialog.writeIn &&
    dialog.page === 1 &&
    dialog.total === questionCount &&
    dialog.cursor === 1
  );
}

// キーと本文は交互に送る。本文は Write-in の入力欄へ打つ文字で、キーとしては解釈させない。
export type AgyStep = { keys: string[] } | { text: string };

// 回答を、ダイアログを先頭から操作するキー列にする。各ページのカーソルは先頭の項目から
// 始まり、Enter は最後のページ以外では次のページへ、最後のページでは全体の確定になる
// （agy 1.5.20 で確認）。
// - 単一選択: 選ぶ項目まで ↓ を押して Enter
// - 複数選択: 選ぶ項目へ ↓ で移りながら space で切り替え、最後に Enter
// - Write-in（選択肢の次の項目）: 項目まで ↓ を押して Enter、本文を打って Enter
// 回答が全質問を覆っていない・選択肢に無いラベル・単一選択に複数・空の回答は null。
export function agyAnswerPlan(
  questions: readonly AnswerQuestion[],
  answers: readonly QuestionAnswer[],
): AgyStep[] | null {
  if (answers.length !== questions.length) return null;

  const steps: AgyStep[] = [];
  let keys: string[] = [];
  for (const question of questions) {
    const matches = answers.filter((answer) => answer.question === question.question);
    const answer = matches[0];
    if (matches.length !== 1 || answer === undefined) return null;

    if ("text" in answer) {
      const text = flatText(answer.text);
      if (text === "") return null;
      keys.push(...down(question.options.length), "enter");
      steps.push({ keys }, { text });
      keys = ["enter"];
      continue;
    }

    const chosen = chosenIndexes(question, answer.labels);
    if (chosen === null) return null;
    if (!question.multiSelect) {
      keys.push(...down(chosen[0]!), "enter");
      continue;
    }
    let cursor = 0;
    for (const index of chosen) {
      keys.push(...down(index - cursor), "space");
      cursor = index;
    }
    keys.push("enter");
  }
  steps.push({ keys });
  return steps;
}

function down(count: number): string[] {
  return Array.from({ length: count }, () => "down");
}

// 選択肢の並び順（画面の項目の順）に直した添字。
function chosenIndexes(question: AnswerQuestion, labels: readonly string[]): number[] | null {
  if (labels.length === 0) return null;
  if (!question.multiSelect && labels.length !== 1) return null;
  if (new Set(labels).size !== labels.length) return null;
  const indexes: number[] = [];
  for (const label of labels) {
    const index = question.options.findIndex((option) => option.label === label);
    if (index === -1) return null;
    indexes.push(index);
  }
  return indexes.sort((a, b) => a - b);
}

// transcript の末尾が質問でも、ダイアログが端末に出ているとは限らない（agy を終了した、
// 再開した、Ctrl-C で抜けた）。出ていない質問は待ちではないので、カードにも入力欄を閉じる
// 理由にもしない。画面を読めないときも、答えられると言い切れないので待ちとしない。
// pending を落とすと中身が変わるので、etag も変える（304 で古い待ちを残さない）。
export async function keepLiveQuestion(
  snapshot: ChatSnapshot,
  readScreen: () => Promise<PaneOutput>,
): Promise<ChatSnapshot> {
  const { pending } = snapshot;
  if (pending?.kind !== "question" || pending.tool !== "ask_question") return snapshot;
  try {
    const screen = await readScreen();
    const dialog = screen.truncated ? null : parseAgyQuestionDialog(screen.text);
    if (dialog !== null && dialog.total === pending.questions.length) return snapshot;
  } catch {
    // 読めなければ、下で待ちを落とす。
  }
  const { pending: _dropped, ...rest } = snapshot;
  const etag = createHash("sha256").update(snapshot.etag).update("no-dialog").digest("hex");
  return { ...rest, etag };
}
