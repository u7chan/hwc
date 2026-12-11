// 画面を読み込んだときの版と BFF がいま名乗る版が違えば、開いている画面のバンドルは古い。
// どちらかが取れていない間は判断しない。
export function isStale(loaded: string | null, served: string | null): boolean {
  return loaded !== null && served !== null && loaded !== served;
}
