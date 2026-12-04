// Date.parse は 2 月 30 日を 3 月 2 日へ繰り上げる。時・分・秒とオフセットの範囲外は NaN にするので、
// 日付だけを自分で確かめ、書かれたとおりに実在するときだけ採る。
export function readInstant(value: unknown): number | null {
  if (typeof value !== "string") return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.exec(
    value,
  );
  if (match === null) return null;
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(Date.UTC(Number(match[1]), month - 1, day));
  if (date.getUTCMonth() + 1 !== month || date.getUTCDate() !== day) return null;
  const instant = Date.parse(value);
  return Number.isFinite(instant) ? instant : null;
}
