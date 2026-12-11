// 作業中は上の枠線に「⠼ Working (0s)」のようなラベルが入る。ラベルは、1 文字がちょうど 1 桁の
// 文字（ASCII・点字のスピナー・矢印）に限る。結合文字や全角を許すと、コードポイント数と表示桁が
// ずれ、下書きの罫線の長さを枠線と同じに見せられる。
const RULE = /^─{2,}(?: [ -~\u2800-\u28ff↑↓]* ─{2,})?$/u;
// 入力欄が表示の高さに収まらないと、枠線のラベルに「↑ 2 more」「↓ 1 more」が出て、本文が隠れる。
const OVERFLOW = /[↑↓]/u;
// 作業ディレクトリ、使用量とモデルの行。端末幅が狭いと折り返す。
const MAX_FOOTER_LINES = 4;

// pi の入力欄が空で、ほかに入力を受ける画面が出ていないか。空の入力欄は 2 本の枠線に挟まれた空行
// 1 本で、下に作業ディレクトリで始まるフッターが続く。下書き・候補メニュー・ピッカーはこの形に
// ならない。空と確かめられた画面だけを通し、読み方が分からない画面は空とみなさない。
export function isPiEditorEmpty(text: string): boolean {
  const lines = text.split(/\r?\n/).map((line) => line.trimEnd());
  while (lines.at(-1) === "") lines.pop();

  const rules = lines.flatMap((line, index) => (RULE.test(line) ? [index] : []));
  const bottom = rules.at(-1);
  const top = rules.at(-2);
  if (bottom === undefined || top === undefined) return false;
  const topRule = lines[top]!;
  const bottomRule = lines[bottom]!;
  if (OVERFLOW.test(topRule) || OVERFLOW.test(bottomRule)) return false;

  // 下書きの中の罫線も枠線に見える。枠線は端末幅いっぱいで、入力欄の中の行は 1 桁狭い（1.8.0 は
  // 100 桁の罫線を 99 桁と 1 桁に折り返す）。長さが揃わなければ、枠線を取り違えている。
  if (topRule.length !== bottomRule.length) return false;
  if (bottom - top !== 2 || lines[top + 1] !== "") return false;

  const footer = lines.slice(bottom + 1);
  return footer.length >= 1 && footer.length <= MAX_FOOTER_LINES && /^[/~]/.test(footer[0]!);
}
