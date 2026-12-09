// JSON の文字列は TOML の基本文字列とほぼ同じ。違いは、DEL（TOML では制御文字）と、孤立サロゲート
// （TOML はスカラー値だけ。UTF-8 で書く他のロールのファイルと同じく U+FFFD にする）。C1 は TOML では
// 許されるが、Herdr が引数の制御文字を断るのでエスケープする（docs/adr/mcp-server.md）。
export function tomlBasicString(text: string): string {
  return JSON.stringify(text.toWellFormed()).replace(
    /[\u007f-\u009f]/g,
    (char) => `\\u${(char.codePointAt(0) ?? 0).toString(16).padStart(4, "0")}`,
  );
}
