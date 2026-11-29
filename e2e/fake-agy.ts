import { STARTUP_MODELS } from "./fixtures/scenario";

// 実 `agy models` と同じく、候補は標準出力へ `<id>\t<表示名>`、進捗は標準エラー出力へ出す。
// 段階は id の末尾に含め（`beam-small-low`）、段階を持たないモデルは id だけを返す。
// 実 agy は起動しない（認証と API の利用枠を使うため）。
if (process.argv.slice(2).join(" ") === "models") {
  console.error("Fetching available models...");
  for (const model of STARTUP_MODELS) {
    const ids =
      model.efforts.agy.length === 0
        ? [model.id]
        : model.efforts.agy.map((effort) => `${model.id}-${effort}`);
    for (const id of ids) console.log(`${id}\tDemo ${id}`);
  }
  process.exit(0);
}
process.exit(2);
