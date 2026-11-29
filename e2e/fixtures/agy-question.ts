// 架空の Antigravity の ask_question。実機（agy 1.5.20）のダイアログの描画と操作を再現する
// （docs/adr/antigravity-integration.md）。BFF が読む行頭の語（`Question N/M:`、カーソルの
// `> 1.`、フッターの `↑/↓ Navigate`）は実物と同じにする。

export type AgyAskQuestion = { question: string; options: string[]; is_multi_select: boolean };

export const AGY_ASK_QUESTIONS: AgyAskQuestion[] = [
  {
    question: "どの方針で進めますか？",
    options: ["最小の変更", "全体を見直す", "後で決める"],
    is_multi_select: false,
  },
  {
    question: "確認したい観点はどれですか？",
    options: ["表示", "操作", "文言"],
    is_multi_select: true,
  },
];

export type AgyAskView = {
  // 1 始まり。
  page: number;
  // 0 始まり。選択肢の次の項目（Write-in）は選択肢の数と同じ。
  cursor: number;
  // 複数選択のページで切り替えた項目（0 始まり）。
  toggled: number[];
  // Write-in の入力欄を開いているときの入力中の本文。開いていなければ null。
  writeIn: string | null;
};

export const AGY_ASK_START: AgyAskView = { page: 1, cursor: 0, toggled: [], writeIn: null };

const STATUS_LINE = "esc to cancel              auto · Gemini 4 Beam · low";

function footer(view: AgyAskView, questions: readonly AgyAskQuestion[]): string {
  const question = questions[view.page - 1]!;
  const last = view.page === questions.length;
  if (view.writeIn !== null) return `enter Submit${last ? " All" : ""} · esc Back`;
  const parts = ["↑/↓ Navigate"];
  if (view.page > 1) parts.push("← Back");
  if (!last) parts.push("→ Next");
  if (question.is_multi_select) parts.push("space Toggle");
  parts.push(`enter ${question.is_multi_select ? (last ? "Submit All" : "Submit") : "Select"}`);
  if (!last || !question.is_multi_select) parts.push("esc Skip");
  return parts.join(" · ");
}

export function renderAgyAsk(
  view: AgyAskView,
  questions: readonly AgyAskQuestion[] = AGY_ASK_QUESTIONS,
): string {
  const question = questions[view.page - 1]!;
  const items = [...question.options, "Write-in..."].map((label, index) => {
    const mark = view.cursor === index ? ">" : " ";
    const isWriteIn = index === question.options.length;
    const box =
      question.is_multi_select && !isWriteIn
        ? `[${view.toggled.includes(index) ? "x" : " "}] `
        : "";
    return `${mark} ${index + 1}. ${box}${label}`;
  });
  return [
    "> ask_question を使って質問してください。",
    "",
    "Question",
    "─────────────────────────────────────────────────────────",
    "",
    `Question ${view.page}/${questions.length}: ${question.question}`,
    "",
    ...items,
    ...(view.writeIn === null ? [] : ["", "  Your answer:", `  ${view.writeIn}`, ""]),
    "",
    `  ${footer(view, questions)}`,
    STATUS_LINE,
    "",
  ].join("\n");
}

// 実 Herdr は、選択肢を 1 つ選ぶページ（フッターが `enter Select`）だけを blocked と検出する。
// 複数選択のページや Write-in の入力中は done のまま（実機 Herdr 0.9.5 で確認）。
export function agyAskStatus(
  view: AgyAskView,
  questions: readonly AgyAskQuestion[] = AGY_ASK_QUESTIONS,
): "blocked" | "done" {
  return footer(view, questions).includes("enter Select") ? "blocked" : "done";
}
