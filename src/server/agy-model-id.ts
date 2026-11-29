// `agy models` の id は段階を末尾に含む（`gemini-3.8-flash-low`）。段階は別の値としては返らない。
// 他のエージェントと同じく model と effort に分けて扱い、起動時にこの id へ組み直す。
//
// `--effort` は使わない。`--model gemini-4-neon-high --effort low` の結果が CLI から読み取れず、
// 組み直した id なら、候補に載っている値をそのまま `--model` に渡すだけで済む。
// 段階の語彙は `agy --help` の `--effort`（1.5.20）。接尾辞が語彙に無い id（`-neon` などの
// コードネーム）は分けない。
const AGY_EFFORT_SUFFIX = /^(.+)-(low|medium|high|xhigh|max)$/;

export function splitAgyModelId(id: string): { model: string; effort: string | null } {
  const [, model, effort] = AGY_EFFORT_SUFFIX.exec(id) ?? [];
  return model === undefined || effort === undefined
    ? { model: id, effort: null }
    : { model, effort };
}

export function joinAgyModelId(model: string, effort: string | null): string {
  return effort === null ? model : `${model}-${effort}`;
}
