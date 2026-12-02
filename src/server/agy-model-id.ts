// `agy models` の id は段階を末尾に含む（`gemini-3.8-flash-low`）。段階は別の値としては返らない。
// 他のエージェントと同じく model と effort に分け、起動時にこの id へ組み直す。`--effort` は使わない。
// `--model gemini-4-neon-high --effort low` の結果が読み取れず、組み直した id なら候補の値をそのまま渡せる。

// 段階の語彙は `agy --help` の `--effort`（1.5.20）。語彙に無い接尾辞（`-neon` などのコードネーム）は
// 分けない。並びは弱い順で、`agy models` の行は強さ順に並ばない（`high` `xhigh` `medium` `low`）ので、
// effort の候補はこの並びに直して出す。
export const AGY_EFFORTS = ["low", "medium", "high", "xhigh", "max"] as const;

const AGY_EFFORT_SUFFIX = new RegExp(`^(.+)-(${AGY_EFFORTS.join("|")})$`);

export function splitAgyModelId(id: string): { model: string; effort: string | null } {
  const [, model, effort] = AGY_EFFORT_SUFFIX.exec(id) ?? [];
  return model === undefined || effort === undefined
    ? { model: id, effort: null }
    : { model, effort };
}

export function joinAgyModelId(model: string, effort: string | null): string {
  return effort === null ? model : `${model}-${effort}`;
}
