// フローチャートの解析と配置の契約。Mermaid の全記法ではなく、hwc が描く範囲を固定する。
import { test } from "bun:test";
import assert from "node:assert/strict";
import {
  MERMAID_MAX_EDGES,
  MERMAID_MAX_NODES,
  MERMAID_MAX_SOURCE_LENGTH,
  parseMermaid,
  type MermaidFlowchart,
} from "./mermaid";
import {
  layoutFlowchart,
  MERMAID_EDGE_FONT_SIZE,
  MERMAID_EDGE_LINE_HEIGHT,
  type MermaidEdgeLayout,
  type MermaidLayout,
} from "./mermaid-layout";

function chart(source: string): MermaidFlowchart {
  const parsed = parseMermaid(source);
  assert.equal(parsed.kind, "flowchart", JSON.stringify(parsed));
  if (parsed.kind !== "flowchart") throw new Error("unreachable");
  return parsed.chart;
}

function layout(source: string): MermaidLayout {
  return layoutFlowchart(chart(source));
}

function node(layoutValue: MermaidLayout, id: string) {
  const found = layoutValue.nodes.find((entry) => entry.id === id);
  assert.ok(found, `${id} が見つからない`);
  return found;
}

test("方向・ノード・矢印・ラベルを読む", () => {
  const parsed = chart(`flowchart TD
  A[開始] --> B{確認}
  B -->|はい| C[完了]
  B -- いいえ --> D[やり直し]`);
  assert.equal(parsed.direction, "TD");
  assert.deepEqual(parsed.nodes, [
    { id: "A", label: "開始", shape: "rect" },
    { id: "B", label: "確認", shape: "diamond" },
    { id: "C", label: "完了", shape: "rect" },
    { id: "D", label: "やり直し", shape: "rect" },
  ]);
  assert.deepEqual(parsed.edges, [
    { from: "A", to: "B", label: null, style: "solid", start: "none", end: "arrow" },
    { from: "B", to: "C", label: "はい", style: "solid", start: "none", end: "arrow" },
    { from: "B", to: "D", label: "いいえ", style: "solid", start: "none", end: "arrow" },
  ]);
});

test("graph / TB / LR / RL / BT と既定の TD を扱う", () => {
  assert.equal(chart("graph LR\n A --> B").direction, "LR");
  assert.equal(chart("graph TB\n A --> B").direction, "TD");
  assert.equal(chart("flowchart RL\n A --> B").direction, "RL");
  assert.equal(chart("flowchart BT\n A --> B").direction, "BT");
  assert.equal(chart("flowchart\n A --> B").direction, "TD");
});

test("代表的なノード形状と引用符・改行を読む", () => {
  const parsed = chart(`flowchart LR
  A[四角]
  B(丸)
  C([スタジアム])
  D[[サブルーチン]]
  E[(データベース)]
  F((円))
  G{ひし形}
  H{{六角形}}
  I[/平行四辺形/]
  J[\\台形/]
  K["角括弧 ] を含む"]
  L["1 行目<br/>2 行目"]`);
  assert.deepEqual(
    parsed.nodes.map((entry) => [entry.id, entry.label, entry.shape]),
    [
      ["A", "四角", "rect"],
      ["B", "丸", "round"],
      ["C", "スタジアム", "stadium"],
      ["D", "サブルーチン", "subroutine"],
      ["E", "データベース", "cylinder"],
      ["F", "円", "circle"],
      ["G", "ひし形", "diamond"],
      ["H", "六角形", "hexagon"],
      ["I", "平行四辺形", "parallelogram"],
      ["J", "台形", "trapezoid"],
      ["K", "角括弧 ] を含む", "rect"],
      ["L", "1 行目\n2 行目", "rect"],
    ],
  );
});

test("鎖・& のノード列・後から定義した形状を扱う", () => {
  const parsed = chart(`flowchart TD
  A --> B --> C
  D & E --> F
  A[開始]`);
  assert.deepEqual(
    parsed.edges.map((edge) => [edge.from, edge.to]),
    [
      ["A", "B"],
      ["B", "C"],
      ["D", "F"],
      ["E", "F"],
    ],
  );
  assert.equal(parsed.nodes.find((entry) => entry.id === "A")?.label, "開始");
  assert.equal(parsed.nodes.find((entry) => entry.id === "D")?.label, "D");
});

test("開リンクの鎖をラベル付き辺にしない", () => {
  const parsed = chart(`flowchart LR
  A --- B --- C
  D === E === F
  G -.- H -.- I`);
  assert.deepEqual(
    parsed.edges.map((edge) => [edge.from, edge.to, edge.style, edge.label]),
    [
      ["A", "B", "solid", null],
      ["B", "C", "solid", null],
      ["D", "E", "thick", null],
      ["E", "F", "thick", null],
      ["G", "H", "dotted", null],
      ["H", "I", "dotted", null],
    ],
  );
});

test("閉じ記号の直後にノードが続くラベルも読む", () => {
  const parsed = chart(`flowchart LR
  A-- text -->B
  C-. dotted .->D
  E== thick ==>F`);
  assert.deepEqual(
    parsed.edges.map((edge) => [edge.from, edge.to, edge.style, edge.label]),
    [
      ["A", "B", "solid", "text"],
      ["C", "D", "dotted", "dotted"],
      ["E", "F", "thick", "thick"],
    ],
  );
});

test("開始端点付きのラベルも読み、鎖とは区別する", () => {
  const parsed = chart(`flowchart LR
  A <-- text -->B
  C o-- circle -->D
  E x-- cross -->F
  G <-- mid -->H`);
  assert.deepEqual(
    parsed.edges.map((edge) => [edge.from, edge.to, edge.start, edge.end, edge.label]),
    [
      ["A", "B", "arrow", "arrow", "text"],
      ["C", "D", "circle", "arrow", "circle"],
      ["E", "F", "cross", "arrow", "cross"],
      ["G", "H", "arrow", "arrow", "mid"],
    ],
  );
  assert.deepEqual(
    parsed.nodes.map((node) => node.id),
    ["A", "B", "C", "D", "E", "F", "G", "H"],
  );

  const chain = chart("flowchart LR\n A <--- B --> C");
  assert.deepEqual(
    chain.nodes.map((node) => node.id),
    ["A", "B", "C"],
  );
  assert.deepEqual(
    chain.edges.map((edge) => [edge.from, edge.to, edge.start, edge.end, edge.label]),
    [
      ["A", "B", "arrow", "none", null],
      ["B", "C", "none", "arrow", null],
    ],
  );
});

test("& の掛け算で上限を超える辺は too-large になる", () => {
  const left = Array.from({ length: 16 }, (_, index) => `L${index}`).join(" & ");
  const right = Array.from({ length: 16 }, (_, index) => `R${index}`).join(" & ");
  assert.equal(parseMermaid(`flowchart TD\n ${left} --> ${right}`).kind, "too-large");
});

test("線種・両端の印・3 種類のラベル記法を読む", () => {
  const parsed = chart(`flowchart LR
  A --> B
  A --- B
  A -.-> B
  A -.- B
  A ==> B
  A === B
  A <--> B
  A --o B
  A x--x B
  A -- block --> B
  A -. dotted .-> B
  A == thick ==> B
  A -->|pipe| B
  A ---|middle| B`);
  assert.deepEqual(
    parsed.edges.map((edge) => [edge.style, edge.start, edge.end, edge.label]),
    [
      ["solid", "none", "arrow", null],
      ["solid", "none", "none", null],
      ["dotted", "none", "arrow", null],
      ["dotted", "none", "none", null],
      ["thick", "none", "arrow", null],
      ["thick", "none", "none", null],
      ["solid", "arrow", "arrow", null],
      ["solid", "none", "circle", null],
      ["solid", "cross", "cross", null],
      ["solid", "none", "arrow", "block"],
      ["dotted", "none", "arrow", "dotted"],
      ["thick", "none", "arrow", "thick"],
      ["solid", "none", "arrow", "pipe"],
      ["solid", "none", "none", "middle"],
    ],
  );
});

test("辺ラベルの中の %% と ; をコメント・文の区切りにしない", () => {
  const parsed = chart(`flowchart TD
  A -->|100%%| B
  A -->|a;b| C
  A -- 50%% --> D`);
  assert.deepEqual(
    parsed.edges.map((edge) => edge.label),
    ["100%%", "a;b", "50%%"],
  );
});

test("コメント・frontmatter・スタイル指定・subgraph を読み飛ばす", () => {
  const parsed = chart(`---
config:
  theme: base
---
%% 全体のコメント
flowchart LR
  %%{init: {"theme":"base"}}%%
  A[開始] --> B[完了] %% 行末コメント
  style A fill:#f00
  classDef hot fill:#f00
  class A hot
  linkStyle 0 stroke:#00f
  click A callback
  subgraph group
    direction TB
    C[内側]
  end
  accTitle: 見出し
  accDescr: 説明`);
  assert.deepEqual(
    parsed.nodes.map((entry) => entry.id),
    ["A", "B", "C"],
  );
  assert.deepEqual(
    parsed.edges.map((edge) => [edge.from, edge.to]),
    [["A", "B"]],
  );
});

test("subgraph の id を指す辺は未対応としてコードへ戻す", () => {
  const parsed = parseMermaid(`flowchart TD
  subgraph group [グループ]
    A
  end
  A --> group`);
  assert.deepEqual(parsed, { kind: "unsupported", diagram: "subgraph の接続" });
});

test("フローチャート以外は未対応として図の種類を返す", () => {
  assert.deepEqual(parseMermaid("sequenceDiagram\n  Alice->>Bob: Hi"), {
    kind: "unsupported",
    diagram: "sequenceDiagram",
  });
  assert.deepEqual(parseMermaid("classDiagram\n  A <|-- B"), {
    kind: "unsupported",
    diagram: "classDiagram",
  });
});

test("空・不正な方向・壊れた文は invalid になる", () => {
  assert.equal(parseMermaid("").kind, "invalid");
  assert.equal(parseMermaid("flowchart XX\n A --> B").kind, "invalid");
  assert.equal(parseMermaid("flowchart TD\n A -->").kind, "invalid");
  assert.equal(parseMermaid("flowchart TD\n A[").kind, "invalid");
  assert.equal(parseMermaid("flowchart TD").kind, "invalid");
});

test("上限を超えた入力は too-large になる", () => {
  assert.equal(
    parseMermaid(`flowchart TD\n A[${"x".repeat(MERMAID_MAX_SOURCE_LENGTH)}]`).kind,
    "too-large",
  );
  const nodeLines = Array.from({ length: MERMAID_MAX_NODES + 1 }, (_, index) => `N${index}[n]`);
  assert.equal(parseMermaid(`flowchart TD\n${nodeLines.join("\n")}`).kind, "too-large");
  const edgeLines = Array.from({ length: MERMAID_MAX_EDGES + 1 }, () => "A --> B");
  assert.equal(parseMermaid(`flowchart TD\n${edgeLines.join("\n")}`).kind, "too-large");
});

test("TD は rank の順に下へ並ぶ", () => {
  const value = layout("flowchart TD\n A --> B\n B --> C");
  assert.ok(node(value, "A").y < node(value, "B").y);
  assert.ok(node(value, "B").y < node(value, "C").y);
  assert.equal(node(value, "A").x, node(value, "C").x);
});

test("BT は rank 0 が下、RL は rank 0 が右に来る", () => {
  const bt = layout("flowchart BT\n A --> B\n B --> C");
  assert.ok(node(bt, "A").y > node(bt, "B").y);
  assert.ok(node(bt, "B").y > node(bt, "C").y);

  const rl = layout("flowchart RL\n A --> B\n B --> C");
  assert.ok(node(rl, "A").x > node(rl, "B").x);
  assert.ok(node(rl, "B").x > node(rl, "C").x);
});

test("同じ層のノードは重ならず、全体の大きさが正になる", () => {
  const value = layout("flowchart TD\n A --> C\n B --> C");
  const a = node(value, "A");
  const b = node(value, "B");
  const [left, right] = a.x <= b.x ? [a, b] : [b, a];
  assert.ok(left.x + left.width <= right.x);
  assert.ok(value.width > 0);
  assert.ok(value.height > 0);
  assert.ok(value.edges.every((edge) => edge.path.startsWith("M ")));
});

test("戻り辺は図の外側を通り、自己ループも描ける", () => {
  const back = layout("flowchart TD\n A --> B\n B --> A");
  const maxRight = Math.max(...back.nodes.map((entry) => entry.x + entry.width));
  assert.ok(back.width > maxRight);
  assert.equal(back.edges.length, 2);
  assert.ok(back.edges.some((edge) => edge.path.includes(" L ")));

  const loop = layout("flowchart TD\n A --> A");
  assert.equal(loop.edges.length, 1);
  assert.ok(loop.edges[0].path.includes(" C "));
});

test("層を 2 つ以上飛ばす辺も図の外側を通る", () => {
  const value = layout("flowchart LR\n A --> B\n B --> C\n A --> C");
  const skip = value.edges.find((edge) => edge.from === "A" && edge.to === "C");
  assert.ok(skip, "A から C の辺が見つからない");
  assert.ok(skip.path.includes(" L "), "外側を通る折れ線になっていない");
  const maxBottom = Math.max(...value.nodes.map((entry) => entry.y + entry.height));
  assert.ok(value.height > maxBottom);
});

test("長いラベルは折り返し、ノードの高さに反映される", () => {
  const value = layout(
    "flowchart TD\n A[これはとても長いラベルで、折り返しが必要になることを確かめます]",
  );
  const a = node(value, "A");
  assert.ok(a.lines.length > 1);
  assert.ok(a.height > 36);
});

test("縦向きの自己ループのラベルはノードの上に置く", () => {
  const value = layout("flowchart TD\n A --> B\n A --> C\n C -->|retry| C");
  const loop = value.edges.find((edge) => edge.from === "C" && edge.to === "C");
  const b = node(value, "B");
  const c = node(value, "C");
  assert.ok(loop, "自己ループが見つからない");
  assert.ok(loop.labelY < c.y);
  assert.ok(loop.labelX >= c.x && loop.labelX <= c.x + c.width);
  assert.ok(loop.labelY + (loop.labelLines.length * MERMAID_EDGE_LINE_HEIGHT) / 2 <= b.y);
});

test("自己ループのラベルは上のノードにも重ならない", () => {
  const long = Array.from({ length: 36 }, () => "再").join("");
  const cases = [
    layout(`flowchart TD\n A --> C\n C -->|${long}| C`),
    layout(`flowchart LR\n A --> B\n A --> C\n C -->|${long}| C`),
  ];
  for (const value of cases) {
    const loop = value.edges.find((edge) => edge.from === "C" && edge.to === "C");
    assert.ok(loop, "自己ループが見つからない");
    assert.equal(loop.labelLines.length, 3);
    const current = node(value, "C");
    const top = loop.labelY - (loop.labelLines.length * MERMAID_EDGE_LINE_HEIGHT) / 2;
    const labelLeft = loop.labelX - 70;
    const labelRight = loop.labelX + 70;
    assert.ok(loop.labelY < current.y);
    for (const other of value.nodes) {
      if (other.id === "C" || other.y + other.height > current.y) continue;
      if (other.x + other.width <= labelLeft || other.x >= labelRight) continue;
      assert.ok(top >= other.y + other.height, `${other.id} と重なる`);
    }
  }
});

type Box = { left: number; top: number; right: number; bottom: number };

const TARGET_FLOWCHART = `flowchart LR
  H[ホスト]
  G[ゲスト]
  P[PeerJS公開クラウド<br/>WSSシグナリング]
  T[TURNリレー<br/>未設定]

  H <-->|ID登録・SDP/ICE交換| P
  G <-->|ID解決・SDP/ICE交換| P
  H <==>|WebRTC DataChannel<br/>UDP/DTLS・STUNで直接到達できる場合| G
  H -.->|直接到達できない場合| T
  G -.-> T`;

function labelBox(edge: MermaidEdgeLayout): Box {
  const width = Math.max(...edge.labelLines.map((line) => textWidth(line, MERMAID_EDGE_FONT_SIZE)));
  const height = edge.labelLines.length * MERMAID_EDGE_LINE_HEIGHT;
  const left =
    edge.labelAnchor === "start"
      ? edge.labelX
      : edge.labelAnchor === "end"
        ? edge.labelX - width
        : edge.labelX - width / 2;
  return {
    left,
    top: edge.labelY - height / 2,
    right: left + width,
    bottom: edge.labelY + height / 2,
  };
}

function nodeBox(node: { x: number; y: number; width: number; height: number }): Box {
  return { left: node.x, top: node.y, right: node.x + node.width, bottom: node.y + node.height };
}

function overlaps(a: Box, b: Box): boolean {
  return a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
}

function textWidth(line: string, fontSize: number): number {
  let total = 0;
  for (const char of line) {
    const code = char.codePointAt(0) ?? 0;
    if (code === 0x20) total += fontSize * 0.32;
    else if (
      (code >= 0x1100 && code <= 0x115f) ||
      (code >= 0x2e80 && code <= 0xa4cf) ||
      (code >= 0xac00 && code <= 0xd7a3) ||
      (code >= 0xf900 && code <= 0xfaff) ||
      (code >= 0xfe30 && code <= 0xfe4f) ||
      (code >= 0xff00 && code <= 0xff60) ||
      (code >= 0xffe0 && code <= 0xffe6) ||
      (code >= 0x1f300 && code <= 0x1faff) ||
      (code >= 0x20000 && code <= 0x3fffd)
    ) {
      total += fontSize;
    } else total += fontSize * 0.58;
  }
  return total;
}

test("横向きの図で辺ラベルがノードや別のラベルに重ならない", () => {
  const value = layout(TARGET_FLOWCHART);
  const nodes = value.nodes.map(nodeBox);
  const labels = value.edges.filter((edge) => edge.labelLines.length > 0).map(labelBox);
  assert.equal(labels.length, 4);
  for (const [index, label] of labels.entries()) {
    for (const other of nodes) assert.ok(!overlaps(label, other), `ノードと重なる: ${index}`);
    for (const other of labels.slice(index + 1)) {
      assert.ok(!overlaps(label, other), `ラベル同士が重なる: ${index}`);
    }
  }
});

test("層を 2 つ以上飛ばす辺と戻り辺は他のノードを通らない", () => {
  const cases = [
    TARGET_FLOWCHART,
    // 対象より外側の層にノードがある
    `flowchart LR
  A --> B
  B --> C
  C --> D
  A -->|飛ばす辺| C`,
    // 戻り辺が、戻り先より外側の層のノードを通らない
    `flowchart LR
  A --> B
  B --> C
  C --> D
  A -->|飛ばす辺| C
  D -->|戻る| B`,
    `flowchart RL
  A --> B
  B --> C
  C --> D
  A -->|飛ばす辺| C
  D -->|戻る| B`,
  ];
  for (const source of cases) {
    const value = layout(source);
    for (const edge of value.edges) {
      if (!edge.path.includes(" L ")) continue;
      const points = [...edge.path.matchAll(/[ML] (-?[\d.]+) (-?[\d.]+)/g)].map((match) => ({
        x: Number(match[1]),
        y: Number(match[2]),
      }));
      for (const node of value.nodes) {
        if (node.id === edge.from || node.id === edge.to) continue;
        const box = nodeBox(node);
        for (let at = 0; at + 1 < points.length; at += 1) {
          const a = points[at];
          const b = points[at + 1];
          const crosses =
            a.x === b.x
              ? a.x > box.left &&
                a.x < box.right &&
                Math.max(a.y, b.y) > box.top &&
                Math.min(a.y, b.y) < box.bottom
              : a.y === b.y &&
                a.y > box.top &&
                a.y < box.bottom &&
                Math.max(a.x, b.x) > box.left &&
                Math.min(a.x, b.x) < box.right;
          assert.ok(!crosses, `${edge.from} -> ${edge.to} が ${node.id} を通る`);
        }
      }
    }
  }
});

test("側路の折れ線は他の辺のラベルに重ならない", () => {
  // 同じ層に幅の異なるノードがあると、ラベルは層間の中央からずれる。
  const mixedWidth = `
  A[これは非常に長いノードラベルで幅を広げるための文章です] --> C[中]
  B[短] -->|とても長い説明ラベルその一| D[先]
  A --> E[終]
  C --> E
  D --> E`;
  const cases = [
    TARGET_FLOWCHART,
    `flowchart LR${mixedWidth}`,
    `flowchart RL${mixedWidth}`,
    `flowchart LR${mixedWidth}\n  D -->|戻る| B`,
  ];
  // 文字の縁取り（4px）が折れ線に掛からない余白。
  const margin = 4;
  for (const source of cases) {
    const value = layout(source);
    let checked = 0;
    for (const edge of value.edges) {
      if (!edge.path.includes(" L ")) continue;
      const points = [...edge.path.matchAll(/[ML] (-?[\d.]+) (-?[\d.]+)/g)].map((match) => ({
        x: Number(match[1]),
        y: Number(match[2]),
      }));
      for (const other of value.edges) {
        if (other === edge || other.labelLines.length === 0) continue;
        const box = labelBox(other);
        for (let at = 0; at + 1 < points.length; at += 1) {
          const a = points[at];
          const b = points[at + 1];
          const segment = {
            left: Math.min(a.x, b.x) - margin,
            right: Math.max(a.x, b.x) + margin,
            top: Math.min(a.y, b.y) - margin,
            bottom: Math.max(a.y, b.y) + margin,
          };
          assert.ok(
            !overlaps(segment, box),
            `${edge.from} -> ${edge.to} が ${other.label} に重なる`,
          );
          checked += 1;
        }
      }
    }
    assert.ok(checked > 0, "側路が 1 本もない");
  }
});

test("近い辺ラベルは折り返しても互いに重ならない", () => {
  const cases = [
    `flowchart LR
  A[開始] -->|とても長い説明ラベルその一| B[完了]
  A -->|とても長い説明ラベルその二| B`,
    `flowchart TD
  A[開始] -->|とても長い説明ラベルその一| B[完了]
  A -->|とても長い説明ラベルその二| B`,
  ];
  for (const source of cases) {
    const value = layout(source);
    const nodes = value.nodes.map(nodeBox);
    const labels = value.edges.filter((edge) => edge.labelLines.length > 0).map(labelBox);
    assert.equal(labels.length, 2);
    assert.ok(!overlaps(labels[0], labels[1]));
    for (const label of labels) {
      for (const node of nodes) assert.ok(!overlaps(label, node));
    }
  }
});
