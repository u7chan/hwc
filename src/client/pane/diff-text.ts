export type DiffRowKind = "hunk" | "context" | "add" | "del" | "note";

// gutter は新旧の行番号を 1 つの文字列にしたもの。全行が同じ文字数に揃うので、等幅で並べれば
// 桁が合い、行ごとに要素を作らずに済む（プレビューの行番号と同じ理由）。
export type DiffRow = { kind: DiffRowKind; gutter: string; text: string };

export type DiffView = { rows: DiffRow[]; additions: number; deletions: number };

type Line = {
  kind: Exclude<DiffRowKind, "hunk">;
  old: number | null;
  next: number | null;
  text: string;
};
type Hunk = { header: string; lines: Line[] };

const HUNK = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/;

// hunk のあとに続くのは、先頭 1 文字（空白・+・-・\）で決まる行だけ。ヘッダー（diff --git・
// index・---・+++）は最初の hunk より前にしか出ないので読み飛ばす。`@@@` で始まる
// 結合 diff は 2 列の接頭辞を持ち、この形では読めないので、hunk ごと捨てる。
function parseHunks(diff: string): Hunk[] {
  const hunks: Hunk[] = [];
  const lines = diff.split("\n");
  if (lines.at(-1) === "") lines.pop();

  let current: Hunk | null = null;
  let old = 0;
  let next = 0;
  for (const raw of lines) {
    const line = raw.endsWith("\r") ? raw.slice(0, -1) : raw;
    if (line.startsWith("diff --git ")) {
      current = null;
      continue;
    }
    const header = HUNK.exec(line);
    if (header !== null) {
      current = { header: line, lines: [] };
      hunks.push(current);
      old = Number(header[1]);
      next = Number(header[2]);
      continue;
    }
    if (line.startsWith("@@")) {
      current = null;
      continue;
    }
    if (current === null) continue;

    const mark = line[0];
    const text = line.slice(1);
    if (mark === "+") current.lines.push({ kind: "add", old: null, next: next++, text });
    else if (mark === "-") current.lines.push({ kind: "del", old: old++, next: null, text });
    else if (mark === "\\") current.lines.push({ kind: "note", old: null, next: null, text: line });
    // 末尾の空白を落とす道具を通った diff では、空の文脈行が空行になる。
    else if (mark === " " || mark === undefined) {
      current.lines.push({ kind: "context", old: old++, next: next++, text });
    }
  }
  return hunks;
}

const SIGN: Record<Exclude<DiffRowKind, "hunk" | "note">, string> = {
  add: "+",
  del: "-",
  context: " ",
};

// unified 形式の本文を、描画する行に直す。hunk が 1 つも無い（バイナリ・権限だけの変更・
// 差分なし）ときは行が空で、呼び出し側は差分を出さない。
export function diffView(diff: string): DiffView {
  const hunks = parseHunks(diff);
  let widest = 1;
  for (const hunk of hunks) {
    for (const line of hunk.lines) {
      widest = Math.max(widest, String(line.old ?? 0).length, String(line.next ?? 0).length);
    }
  }
  const pad = (value: number | null) => (value === null ? "" : String(value)).padStart(widest);
  const blank = " ".repeat(widest * 2 + 1);

  const rows: DiffRow[] = [];
  let additions = 0;
  let deletions = 0;
  for (const hunk of hunks) {
    rows.push({ kind: "hunk", gutter: blank, text: hunk.header });
    for (const line of hunk.lines) {
      if (line.kind === "add") additions += 1;
      if (line.kind === "del") deletions += 1;
      if (line.kind === "note") {
        rows.push({ kind: "note", gutter: blank, text: line.text });
        continue;
      }
      rows.push({
        kind: line.kind,
        gutter: `${pad(line.old)} ${pad(line.next)}`,
        text: `${SIGN[line.kind]}${line.text}`,
      });
    }
  }
  return { rows, additions, deletions };
}
