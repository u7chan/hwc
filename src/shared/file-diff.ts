// 1 ファイルの差分。diff は unified 形式の本文（ヘッダー行を含む）で、差分が無いときは空。
// truncated は、上限で後ろを捨てたこと。
export type FileDiff = { diff: string; truncated: boolean };

export function parseFileDiff(value: unknown): FileDiff | null {
  if (typeof value !== "object" || value === null) return null;
  const { diff, truncated } = value as Record<string, unknown>;
  if (typeof diff !== "string" || typeof truncated !== "boolean") return null;
  return { diff, truncated };
}
