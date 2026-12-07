import { createHash } from "node:crypto";
import { join } from "node:path";
import { createStateFileOnce } from "./state-file";

// 本文は起動引数に載せない。Herdr（0.9.5）は改行やタブを含む引数を断り、作成直後のペインでは
// 約 4 KB を超えるコマンド行が黙って切れる。名前は内容から決めて、書き換えも削除もしない。Pi は
// /reload でパスを読み直し、ファイルが無いとパスの文字列を本文として足すため。
export function ensureRolePromptFile(stateRoot: string, prompt: string): string {
  const name = createHash("sha256").update(prompt).digest("hex").slice(0, 32);
  const path = join(stateRoot, "role-prompts", `${name}.md`);
  createStateFileOnce(path, prompt, 0o600);
  return path;
}
