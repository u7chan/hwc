import { appendFile } from "node:fs/promises";
import { join } from "node:path";
import { STARTUP_MODELS, e2eUsageDir } from "./fixtures/scenario";

const args = process.argv.slice(2).join(" ");

// 利用枠の応答は、手順の中で書き換えられるよう毎回ファイルから読む。呼び出しは 1 行ずつ記録する。
// 記録するのは利用枠の読み取りだけ。同じ `models` でも、モデル候補の取得（NO_COLOR 付き）は
// 自動更新を止める環境変数を付けないので、それで見分ける。
const usageDirectory = (() => {
  const root = process.env.HWC_E2E_ROOT;
  return root ? e2eUsageDir(root) : null;
})();
async function recordUsageCall(call: string) {
  if (usageDirectory !== null && process.env.AGY_CLI_DISABLE_AUTO_UPDATE === "1") {
    await appendFile(join(usageDirectory, "calls.log"), `${call}\n`);
  }
}

// 実 `agy models` と同じく、候補は標準出力へ `<id>\t<表示名>`、進捗は標準エラー出力へ出す。
// 段階は id の末尾に含め（`beam-small-low`）、段階を持たないモデルは id だけを返す。
// 実 agy は起動しない（認証と API の利用枠を使うため）。
if (args === "models") {
  await recordUsageCall("agy models");
  console.error("Fetching available models...");
  // 実機の未接続は、既定のサインイン文言を標準エラー出力へ出して終了コード 1 で終わる。
  const signedIn =
    usageDirectory === null ||
    (await Bun.file(join(usageDirectory, "agy-auth.json"))
      .json()
      .then(
        (body: { signedIn?: unknown }) => body.signedIn !== false,
        () => true,
      ));
  if (!signedIn) {
    console.error("Please sign in to view available models.");
    process.exit(1);
  }
  for (const model of STARTUP_MODELS) {
    const ids =
      model.efforts.agy.length === 0
        ? [model.id]
        : model.efforts.agy.map((effort) => `${model.id}-${effort}`);
    for (const id of ids) console.log(`${id}\tDemo ${id}`);
  }
  process.exit(0);
}
// 実機は未接続でこの呼び出しが固まるので、BFF は先に `models` で接続を確かめる。この偽は接続の
// 状態を見ず、BFF が未接続でも起動したときは `calls.log` の行で気づけるようにする。
if (args === "-p /usage --output-format json" && usageDirectory !== null) {
  await recordUsageCall("agy /usage");
  console.log(await Bun.file(join(usageDirectory, "agy-usage.json")).text());
  process.exit(0);
}
process.exit(2);
