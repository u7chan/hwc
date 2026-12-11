// 作業中は上の枠線に「⠏ Working」のようなラベルが入る。
const RULE = /^─{2,}(?: .* ─{2,})?$/u;
// 作業ディレクトリ、使用量とモデルの行。端末幅が狭いと折り返す。
const MAX_FOOTER_LINES = 4;

// pi の入力欄が空で、ほかに入力を受ける画面が出ていないか。入力欄は 2 本の枠線に挟まれ、下の枠線の
// 次の行から、作業ディレクトリで始まるフッターが続く。下書きは枠の間に残る。候補メニューは下の
// 枠線とフッターの間に、ピッカーは枠の中身かフッターの直前に出る。どれも当てはまらないので、
// 空と確かめられた画面だけを通し、読み方が分からない画面は空とみなさない。
export function isPiEditorEmpty(text: string): boolean {
  const lines = text.split(/\r?\n/).map((line) => line.trimEnd());
  while (lines.at(-1) === "") lines.pop();

  const rules = lines.flatMap((line, index) => (RULE.test(line) ? [index] : []));
  const bottom = rules.at(-1);
  const top = rules.at(-2);
  if (bottom === undefined || top === undefined) return false;
  if (lines.slice(top + 1, bottom).some((line) => line !== "")) return false;

  const footer = lines.slice(bottom + 1);
  return footer.length >= 1 && footer.length <= MAX_FOOTER_LINES && /^[/~]/.test(footer[0]!);
}
