// フローチャートの配置と SVG 用の座標を作る。DOM / Preact に依存しない (docs/adr/client-rendering.md)。
import type {
  MermaidDirection,
  MermaidEndpoint,
  MermaidFlowchart,
  MermaidFlowchartEdge,
  MermaidFlowchartNode,
  MermaidLineStyle,
  MermaidShape,
} from "./mermaid";

export type MermaidPoint = { x: number; y: number };

export type MermaidNodeLayout = {
  id: string;
  shape: MermaidShape;
  x: number;
  y: number;
  width: number;
  height: number;
  lines: string[];
};

export type MermaidEdgeLayout = {
  from: string;
  to: string;
  label: string | null;
  labelLines: string[];
  labelX: number;
  labelY: number;
  labelAnchor: "middle" | "start" | "end";
  path: string;
  style: MermaidLineStyle;
  start: MermaidEndpoint;
  end: MermaidEndpoint;
};

export type MermaidLayout = {
  direction: MermaidDirection;
  width: number;
  height: number;
  nodes: MermaidNodeLayout[];
  edges: MermaidEdgeLayout[];
};

type NodeSize = {
  shape: MermaidShape;
  lines: string[];
  width: number;
  height: number;
};

type RawEdge = {
  from: string;
  to: string;
  label: string | null;
  labelLines: string[];
  labelAt: MermaidPoint | null;
  labelAnchor: "middle" | "start" | "end";
  style: MermaidLineStyle;
  start: MermaidEndpoint;
  end: MermaidEndpoint;
  points: MermaidPoint[];
  cubic: boolean;
};

type EdgeLabelMetrics = {
  lines: string[];
  width: number;
  height: number;
};

type Rect = {
  left: number;
  top: number;
  right: number;
  bottom: number;
};

export const MERMAID_NODE_FONT_SIZE = 13;
export const MERMAID_NODE_LINE_HEIGHT = 18;
export const MERMAID_EDGE_FONT_SIZE = 11;
export const MERMAID_EDGE_LINE_HEIGHT = 15;
// 縦に長すぎる図はチャットの 1 メッセージを埋め尽くす。SVG は横スクロールで読めるが、
// 縦はページのスクロールに任せるため、ここを超えたらコードへ戻す。
export const MERMAID_MAX_LAYOUT_HEIGHT = 2400;

const FONT_SIZE = MERMAID_NODE_FONT_SIZE;
const LINE_HEIGHT = MERMAID_NODE_LINE_HEIGHT;
const EDGE_FONT_SIZE = MERMAID_EDGE_FONT_SIZE;
const EDGE_LINE_HEIGHT = MERMAID_EDGE_LINE_HEIGHT;
// 自己ループはノードの左へ 30px 出る。同じ層の隣と重ならない幅を空ける。
// 横向きの図では、自己ループのラベルをノードの上に置くため、縦の間隔も広げる。
const NODE_GAP = 60;
const RANK_GAP = 52;
const PADDING = 16;
const LABEL_MAX_WIDTH = 180;
const EDGE_LABEL_MAX_WIDTH = 140;
// ラベルがノードや別のラベルに接しないよう、層・側路の間隔に足す余白。
const LABEL_MARGIN = 20;
// 側路の縦区間は層の縁からこの距離に置く。矢印（9px）が折れ曲がりに掛からない長さを残す。
const SIDE_CHANNEL_INSET = 12;
// 側路とラベルの間に空ける余白。文字の縁取り（4px）を含める。
const SIDE_LABEL_CLEARANCE = 6;
const LABEL_COLLISION_GAP = 4;
const SIDE_LABEL_GAP = 10;
const SIDE_GAP = 24;

export function layoutFlowchart(chart: MermaidFlowchart): MermaidLayout {
  const sizes = new Map<string, NodeSize>();
  for (const node of chart.nodes) sizes.set(node.id, nodeSize(node));

  const ranks = rankNodes(chart);
  const layers = orderLayers(chart, ranks);
  const vertical = chart.direction === "TD" || chart.direction === "BT";
  const labels = chart.edges.map((edge) => measureEdgeLabel(edge.label));
  const layerMain = layerMainSizes(layers, sizes, vertical);
  const rankGaps = rankGapsFor(chart, ranks, layerMain, sizes, vertical, labels);
  const dimensions = layerDimensions(layers, sizes, vertical, chart.direction, layerMain, rankGaps);

  const positioned = new Map<string, MermaidNodeLayout>();
  for (let rank = 0; rank < layers.length; rank += 1) {
    for (const id of layers[rank]) {
      const size = sizes.get(id);
      if (size === undefined) continue;
      const slot = dimensions.slots.get(id);
      if (slot === undefined) continue;
      positioned.set(id, {
        id,
        shape: size.shape,
        x: slot.x,
        y: slot.y,
        width: size.width,
        height: size.height,
        lines: size.lines,
      });
    }
  }

  const pair = pairIndexes(chart);
  // rank を 2 つ以上飛ばす辺は、中間の層のノードの裏を通って見えなくなる。
  // 戻り辺と同じく図の外側へ回し、側路の位置を辺ごとにずらす。
  const side = new Map<number, number>();
  let hasSide = false;
  let sideCursor = SIDE_GAP;
  let previousHalf = 0;
  for (let index = 0; index < chart.edges.length; index += 1) {
    const edge = chart.edges[index];
    if (edge.from === edge.to) continue;
    const delta = (ranks.get(edge.to) ?? 0) - (ranks.get(edge.from) ?? 0);
    if (delta < 0 || delta > 1) {
      const label = labels[index];
      const half = vertical ? label.width / 2 : label.height / 2;
      sideCursor += hasSide ? previousHalf + half + SIDE_LABEL_GAP : half;
      side.set(index, sideCursor);
      previousHalf = half;
      hasSide = true;
    }
  }

  const edgeBounds = nodeBounds(positioned);
  const layerBounds = rankBounds(layers, positioned);
  const rawEdges: RawEdge[] = [];
  for (let index = 0; index < chart.edges.length; index += 1) {
    const edge = chart.edges[index];
    const source = positioned.get(edge.from);
    const target = positioned.get(edge.to);
    if (source === undefined || target === undefined) continue;
    const pairInfo = pair.get(index) ?? { index: 0, total: 1 };
    const offset = (pairInfo.index - (pairInfo.total - 1) / 2) * 10;
    const raw = routeEdge(edge, source, target, {
      vertical,
      ranks,
      offset,
      sideOffset: side.get(index) ?? SIDE_GAP,
      loopIndex: edge.from === edge.to ? pairInfo.index : 0,
      nodeBounds: edgeBounds,
      layerBounds,
      label: labels[index],
    });
    rawEdges.push(raw);
  }

  resolveLabelOverlaps(rawEdges, positioned, vertical);

  const bounds = layoutBounds(positioned, rawEdges);
  const dx = PADDING - bounds.minX;
  const dy = PADDING - bounds.minY;
  const nodes = [...positioned.values()].map((node) => ({
    ...node,
    x: node.x + dx,
    y: node.y + dy,
  }));
  const edges = rawEdges.map((edge) => {
    const points = edge.points.map((point) => ({ x: point.x + dx, y: point.y + dy }));
    const labelAt =
      edge.labelAt === null ? null : { x: edge.labelAt.x + dx, y: edge.labelAt.y + dy };
    return {
      from: edge.from,
      to: edge.to,
      label: edge.label,
      labelLines: edge.labelLines,
      labelX: labelAt?.x ?? 0,
      labelY: labelAt?.y ?? 0,
      labelAnchor: edge.labelAnchor,
      path: edge.cubic ? cubicPath(points) : polylinePath(points),
      style: edge.style,
      start: edge.start,
      end: edge.end,
    } satisfies MermaidEdgeLayout;
  });

  return {
    direction: chart.direction,
    width: bounds.maxX - bounds.minX + PADDING * 2,
    height: bounds.maxY - bounds.minY + PADDING * 2,
    nodes,
    edges,
  };
}

function rankNodes(chart: MermaidFlowchart): Map<string, number> {
  const ids = chart.nodes.map((node) => node.id);
  const index = new Map(ids.map((id, position) => [id, position]));
  const out: number[][] = ids.map(() => []);
  for (let edgeIndex = 0; edgeIndex < chart.edges.length; edgeIndex += 1) {
    const edge = chart.edges[edgeIndex];
    if (edge.from === edge.to) continue;
    const from = index.get(edge.from);
    if (from === undefined) continue;
    out[from].push(edgeIndex);
  }

  const state = Array.from({ length: ids.length }, () => 0);
  const back = new Set<number>();
  const visit = (from: number): void => {
    state[from] = 1;
    for (const edgeIndex of out[from]) {
      const edge = chart.edges[edgeIndex];
      const to = index.get(edge.to);
      if (to === undefined) continue;
      if (state[to] === 1) back.add(edgeIndex);
      else if (state[to] === 0) visit(to);
    }
    state[from] = 2;
  };
  for (let at = 0; at < ids.length; at += 1) if (state[at] === 0) visit(at);

  const incoming = Array.from({ length: ids.length }, () => 0);
  const dag: number[][] = ids.map(() => []);
  for (let edgeIndex = 0; edgeIndex < chart.edges.length; edgeIndex += 1) {
    if (back.has(edgeIndex)) continue;
    const edge = chart.edges[edgeIndex];
    if (edge.from === edge.to) continue;
    const from = index.get(edge.from);
    const to = index.get(edge.to);
    if (from === undefined || to === undefined) continue;
    dag[from].push(to);
    incoming[to] += 1;
  }

  const rank = Array.from({ length: ids.length }, () => 0);
  const queue = ids.map((_, at) => at).filter((at) => incoming[at] === 0);
  for (let head = 0; head < queue.length; head += 1) {
    const from = queue[head];
    for (const to of dag[from]) {
      rank[to] = Math.max(rank[to], rank[from] + 1);
      incoming[to] -= 1;
      if (incoming[to] === 0) queue.push(to);
    }
  }

  return new Map(ids.map((id, at) => [id, rank[at]]));
}

function orderLayers(chart: MermaidFlowchart, ranks: Map<string, number>): string[][] {
  const count = Math.max(0, ...ranks.values()) + 1;
  const layers: string[][] = Array.from({ length: count }, () => []);
  for (const node of chart.nodes) (layers[ranks.get(node.id) ?? 0] ??= []).push(node.id);

  const neighbors = new Map<string, string[]>();
  for (const node of chart.nodes) neighbors.set(node.id, []);
  for (const edge of chart.edges) {
    if (edge.from === edge.to) continue;
    neighbors.get(edge.from)?.push(edge.to);
    neighbors.get(edge.to)?.push(edge.from);
  }

  const position = new Map<string, number>();
  const update = (): void => {
    for (const layer of layers)
      for (let at = 0; at < layer.length; at += 1) position.set(layer[at], at);
  };
  update();

  for (let pass = 0; pass < 6; pass += 1) {
    const downward = pass % 2 === 0;
    const order = downward
      ? Array.from({ length: count }, (_, at) => at)
      : Array.from({ length: count }, (_, at) => count - 1 - at);
    for (const rank of order) {
      const layer = layers[rank];
      const sorted = layer.map((id, at) => {
        const pool = neighbors.get(id) ?? [];
        const sum = pool.reduce((total, next) => total + (position.get(next) ?? 0), 0);
        return { id, at, key: pool.length === 0 ? at : sum / pool.length };
      });
      sorted.sort((a, b) => a.key - b.key || a.at - b.at);
      layers[rank] = sorted.map((entry) => entry.id);
      for (let at = 0; at < layers[rank].length; at += 1) position.set(layers[rank][at], at);
    }
  }
  return layers;
}

function layerMainSizes(
  layers: string[][],
  sizes: Map<string, NodeSize>,
  vertical: boolean,
): number[] {
  return layers.map((layer) => {
    let max = 0;
    for (const id of layer) {
      const size = sizes.get(id);
      if (size !== undefined) max = Math.max(max, vertical ? size.height : size.width);
    }
    return max;
  });
}

function layerDimensions(
  layers: string[][],
  sizes: Map<string, NodeSize>,
  vertical: boolean,
  direction: MermaidDirection,
  layerMain: number[],
  rankGaps: number[],
): { slots: Map<string, MermaidPoint> } {
  const main = (size: NodeSize): number => (vertical ? size.height : size.width);
  const cross = (size: NodeSize): number => (vertical ? size.width : size.height);
  const layerCross = layers.map((layer) => {
    let total = 0;
    let count = 0;
    for (const id of layer) {
      const size = sizes.get(id);
      if (size === undefined) continue;
      if (count > 0) total += NODE_GAP;
      total += cross(size);
      count += 1;
    }
    return total;
  });
  const maxCross = Math.max(0, ...layerCross);
  const starts: number[] = [];
  let cursor = 0;
  for (let rank = 0; rank < layers.length; rank += 1) {
    starts.push(cursor);
    cursor += layerMain[rank];
    if (rank < layers.length - 1) cursor += rankGaps[rank] ?? RANK_GAP;
  }
  const totalMain = Math.max(0, cursor);

  const slots = new Map<string, MermaidPoint>();
  for (let rank = 0; rank < layers.length; rank += 1) {
    let crossCursor = (maxCross - layerCross[rank]) / 2;
    for (const id of layers[rank]) {
      const size = sizes.get(id);
      if (size === undefined) continue;
      const mainStart = starts[rank] + (layerMain[rank] - main(size)) / 2;
      const crossStart = crossCursor;
      crossCursor += cross(size) + NODE_GAP;
      let x: number;
      let y: number;
      if (vertical) {
        x = crossStart;
        y = direction === "BT" ? totalMain - mainStart - main(size) : mainStart;
      } else {
        x = direction === "RL" ? totalMain - mainStart - main(size) : mainStart;
        y = crossStart;
      }
      slots.set(id, { x, y });
    }
  }

  return { slots };
}

function nodeSize(node: MermaidFlowchartNode): NodeSize {
  const maxWidth = node.shape === "circle" ? 96 : node.shape === "diamond" ? 150 : LABEL_MAX_WIDTH;
  const maxLines = node.shape === "circle" ? 5 : node.shape === "diamond" ? 6 : 8;
  const lines = wrapText(node.label, maxWidth, FONT_SIZE, maxLines);
  const textWidth = Math.max(0, ...lines.map((line) => measure(line, FONT_SIZE)));
  const textHeight = lines.length * LINE_HEIGHT;
  let width: number;
  let height: number;
  switch (node.shape) {
    case "circle": {
      const diameter = Math.max(textWidth + 28, textHeight + 24, 52);
      width = diameter;
      height = diameter;
      break;
    }
    case "diamond":
      width = textWidth * 1.55 + 36;
      height = textHeight * 1.55 + 26;
      break;
    case "stadium":
      width = textWidth + 40;
      height = textHeight + 20;
      break;
    case "subroutine":
      width = textWidth + 36;
      height = textHeight + 20;
      break;
    case "hexagon":
      width = textWidth + 48;
      height = textHeight + 20;
      break;
    case "cylinder":
      width = textWidth + 30;
      height = textHeight + 30;
      break;
    case "parallelogram":
      width = textWidth + 40;
      height = textHeight + 20;
      break;
    case "trapezoid":
      width = textWidth + 44;
      height = textHeight + 20;
      break;
    case "rect":
    case "round":
      width = textWidth + 28;
      height = textHeight + 20;
      break;
    default:
      width = textWidth + 28;
      height = textHeight + 20;
      break;
  }
  return {
    shape: node.shape,
    lines,
    width: Math.max(width, node.shape === "diamond" ? 64 : 48),
    height: Math.max(height, node.shape === "diamond" ? 52 : 36),
  };
}

function wrapText(text: string, maxWidth: number, fontSize: number, maxLines: number): string[] {
  const source = text === "" ? [""] : text.split("\n");
  const lines: string[] = [];
  for (const sourceLine of source) {
    const tokens = textTokens(sourceLine);
    let current = "";
    let currentWidth = 0;
    const push = (): void => {
      lines.push(current.trimEnd());
      current = "";
      currentWidth = 0;
    };
    for (const token of tokens) {
      if (token.space) {
        if (current === "") continue;
        const width = measure(token.text, fontSize);
        if (currentWidth + width <= maxWidth) {
          current += token.text;
          currentWidth += width;
        } else {
          push();
        }
        continue;
      }
      const width = measure(token.text, fontSize);
      if (current !== "" && currentWidth + width > maxWidth) push();
      if (width <= maxWidth) {
        current += token.text;
        currentWidth += width;
        continue;
      }
      for (const char of token.text) {
        const charWidth = measure(char, fontSize);
        if (current !== "" && currentWidth + charWidth > maxWidth) push();
        current += char;
        currentWidth += charWidth;
      }
    }
    push();
  }
  while (lines.length > 1 && lines.at(-1) === "") lines.pop();
  if (lines.length > maxLines) {
    const kept = lines.slice(0, maxLines);
    kept[maxLines - 1] = ellipsize(kept[maxLines - 1], maxWidth, fontSize);
    return kept;
  }
  return lines.length === 0 ? [""] : lines;
}

function textTokens(line: string): { text: string; space: boolean }[] {
  const tokens: { text: string; space: boolean }[] = [];
  let word = "";
  const flush = (): void => {
    if (word !== "") tokens.push({ text: word, space: false });
    word = "";
  };
  for (const char of line) {
    if (char === " " || char === "\t") {
      flush();
      tokens.push({ text: char, space: true });
    } else if (isWide(char)) {
      flush();
      tokens.push({ text: char, space: false });
    } else {
      word += char;
    }
  }
  flush();
  return tokens;
}

function isWide(char: string): boolean {
  const code = char.codePointAt(0) ?? 0;
  return (
    (code >= 0x1100 && code <= 0x115f) ||
    (code >= 0x2e80 && code <= 0xa4cf) ||
    (code >= 0xac00 && code <= 0xd7a3) ||
    (code >= 0xf900 && code <= 0xfaff) ||
    (code >= 0xfe30 && code <= 0xfe4f) ||
    (code >= 0xff00 && code <= 0xff60) ||
    (code >= 0xffe0 && code <= 0xffe6) ||
    (code >= 0x1f300 && code <= 0x1faff) ||
    (code >= 0x20000 && code <= 0x3fffd)
  );
}

function measure(text: string, fontSize: number): number {
  let total = 0;
  for (const char of text) {
    const code = char.codePointAt(0) ?? 0;
    if (code === 0x20) total += fontSize * 0.32;
    else if (isWide(char)) total += fontSize;
    else if (code >= 0x0300 && code <= 0x036f) total += 0;
    else total += fontSize * 0.58;
  }
  return total;
}

function ellipsize(line: string, maxWidth: number, fontSize: number): string {
  const ellipsis = "…";
  const chars = [...line];
  while (chars.length > 0 && measure(chars.join("") + ellipsis, fontSize) > maxWidth) chars.pop();
  return chars.join("") + ellipsis;
}

function pairIndexes(chart: MermaidFlowchart): Map<number, { index: number; total: number }> {
  const groups = new Map<string, number[]>();
  chart.edges.forEach((edge, index) => {
    const key = `${edge.from}\u0000${edge.to}`;
    const group = groups.get(key);
    if (group === undefined) groups.set(key, [index]);
    else group.push(index);
  });
  const result = new Map<number, { index: number; total: number }>();
  for (const group of groups.values()) {
    group.forEach((edge, index) => result.set(edge, { index, total: group.length }));
  }
  return result;
}

function measureEdgeLabel(label: string | null): EdgeLabelMetrics {
  if (label === null) return { lines: [], width: 0, height: 0 };
  const lines = wrapText(label, EDGE_LABEL_MAX_WIDTH, EDGE_FONT_SIZE, 3);
  const width = Math.max(0, ...lines.map((line) => measure(line, EDGE_FONT_SIZE)));
  return { lines, width, height: lines.length * EDGE_LINE_HEIGHT };
}

function rankGapsFor(
  chart: MermaidFlowchart,
  ranks: Map<string, number>,
  layerMain: number[],
  sizes: Map<string, NodeSize>,
  vertical: boolean,
  labels: EdgeLabelMetrics[],
): number[] {
  const gaps = Array.from({ length: Math.max(0, layerMain.length - 1) }, () => RANK_GAP);
  for (let index = 0; index < chart.edges.length; index += 1) {
    const edge = chart.edges[index];
    if (edge.from === edge.to) continue;
    const from = ranks.get(edge.from) ?? 0;
    const to = ranks.get(edge.to) ?? 0;
    if (to !== from + 1 || from >= gaps.length) continue;
    const label = labels[index];
    if (label.lines.length === 0) continue;
    // 横長では、隙間の両縁の側路がラベルに掛からない幅まで広げる。層内で中央寄せされた
    // ノードが層の最大幅より細いと、ポート中点のラベルは隙間の中央から両端の差の半分ずれる。
    let needed = label.height + LABEL_MARGIN;
    if (!vertical) {
      const source = sizes.get(edge.from);
      const target = sizes.get(edge.to);
      const shift =
        source === undefined || target === undefined
          ? 0
          : Math.abs((layerMain[from] - source.width) / 2 - (layerMain[to] - target.width) / 2);
      needed = label.width + 2 * (SIDE_CHANNEL_INSET + SIDE_LABEL_CLEARANCE) + shift;
    }
    gaps[from] = Math.max(gaps[from], needed);
  }
  return gaps;
}

function rankBounds(
  layers: string[][],
  nodes: Map<string, MermaidNodeLayout>,
): Map<number, { left: number; right: number }> {
  const result = new Map<number, { left: number; right: number }>();
  for (let rank = 0; rank < layers.length; rank += 1) {
    let left = Number.POSITIVE_INFINITY;
    let right = Number.NEGATIVE_INFINITY;
    for (const id of layers[rank]) {
      const node = nodes.get(id);
      if (node === undefined) continue;
      left = Math.min(left, node.x);
      right = Math.max(right, node.x + node.width);
    }
    if (Number.isFinite(left)) result.set(rank, { left, right });
  }
  return result;
}

function resolveLabelOverlaps(
  edges: RawEdge[],
  nodes: Map<string, MermaidNodeLayout>,
  vertical: boolean,
): void {
  const nodeRects: Rect[] = [...nodes.values()].map((node) => ({
    left: node.x,
    top: node.y,
    right: node.x + node.width,
    bottom: node.y + node.height,
  }));
  const labels = edges
    .filter((edge) => edge.labelAt !== null && edge.labelLines.length > 0)
    .map((edge) => ({ edge, rect: edgeLabelRect(edge) }))
    .sort((a, b) => {
      const ac = vertical ? a.rect.left : a.rect.top;
      const bc = vertical ? b.rect.left : b.rect.top;
      return ac - bc || (vertical ? a.rect.top - b.rect.top : a.rect.left - b.rect.left);
    });
  const placed: Rect[] = [];
  for (const { edge, rect } of labels) {
    const mainStart = vertical ? rect.top : rect.left;
    const mainEnd = vertical ? rect.bottom : rect.right;
    const crossCenter = vertical ? (rect.left + rect.right) / 2 : (rect.top + rect.bottom) / 2;
    const extent = vertical ? (rect.right - rect.left) / 2 : (rect.bottom - rect.top) / 2;
    const intervals: { start: number; end: number }[] = [];
    const collect = (other: Rect): void => {
      const otherMainStart = vertical ? other.top : other.left;
      const otherMainEnd = vertical ? other.bottom : other.right;
      if (
        otherMainEnd <= mainStart - LABEL_COLLISION_GAP ||
        otherMainStart >= mainEnd + LABEL_COLLISION_GAP
      ) {
        return;
      }
      intervals.push({
        start: vertical ? other.left : other.top,
        end: vertical ? other.right : other.bottom,
      });
    };
    for (const nodeRect of nodeRects) collect(nodeRect);
    for (const placedRect of placed) collect(placedRect);
    const best = nearestFreeCenter(crossCenter, extent, intervals);
    const delta = best - crossCenter;
    if (delta !== 0 && edge.labelAt !== null) {
      edge.labelAt = vertical
        ? { x: edge.labelAt.x + delta, y: edge.labelAt.y }
        : { x: edge.labelAt.x, y: edge.labelAt.y + delta };
    }
    placed.push(edgeLabelRect(edge));
  }
}

function edgeLabelRect(edge: RawEdge): Rect {
  const labelAt = edge.labelAt;
  if (labelAt === null) return { left: 0, top: 0, right: 0, bottom: 0 };
  const width = Math.max(0, ...edge.labelLines.map((line) => measure(line, EDGE_FONT_SIZE)));
  const height = edge.labelLines.length * EDGE_LINE_HEIGHT;
  const left =
    edge.labelAnchor === "start"
      ? labelAt.x
      : edge.labelAnchor === "end"
        ? labelAt.x - width
        : labelAt.x - width / 2;
  return { left, top: labelAt.y - height / 2, right: left + width, bottom: labelAt.y + height / 2 };
}

function nearestFreeCenter(
  center: number,
  extent: number,
  intervals: { start: number; end: number }[],
): number {
  if (intervals.length === 0) return center;
  const forbidden = intervals
    .map((interval) => ({
      start: interval.start - LABEL_COLLISION_GAP - extent,
      end: interval.end + LABEL_COLLISION_GAP + extent,
    }))
    .sort((a, b) => a.start - b.start);
  const merged: { start: number; end: number }[] = [];
  for (const interval of forbidden) {
    const last = merged.at(-1);
    if (last !== undefined && interval.start <= last.end)
      last.end = Math.max(last.end, interval.end);
    else merged.push({ ...interval });
  }
  for (const interval of merged) {
    if (interval.start >= center) break;
    if (center < interval.end) {
      return center - interval.start <= interval.end - center ? interval.start : interval.end;
    }
  }
  return center;
}

function nodeBounds(nodes: Map<string, MermaidNodeLayout>): {
  left: number;
  right: number;
  top: number;
  bottom: number;
} {
  let left = Number.POSITIVE_INFINITY;
  let right = Number.NEGATIVE_INFINITY;
  let top = Number.POSITIVE_INFINITY;
  let bottom = Number.NEGATIVE_INFINITY;
  for (const node of nodes.values()) {
    left = Math.min(left, node.x);
    right = Math.max(right, node.x + node.width);
    top = Math.min(top, node.y);
    bottom = Math.max(bottom, node.y + node.height);
  }
  if (!Number.isFinite(left)) return { left: 0, right: 0, top: 0, bottom: 0 };
  return { left, right, top, bottom };
}

function routeEdge(
  edge: MermaidFlowchartEdge,
  source: MermaidNodeLayout,
  target: MermaidNodeLayout,
  options: {
    vertical: boolean;
    ranks: Map<string, number>;
    offset: number;
    sideOffset: number;
    loopIndex: number;
    nodeBounds: { left: number; right: number; top: number; bottom: number };
    layerBounds: Map<number, { left: number; right: number }>;
    label: EdgeLabelMetrics;
  },
): RawEdge {
  const base: RawEdge = {
    from: edge.from,
    to: edge.to,
    label: edge.label,
    labelLines: options.label.lines,
    labelAt: null,
    labelAnchor: "middle",
    style: edge.style,
    start: edge.start,
    end: edge.end,
    points: [],
    cubic: false,
  };

  if (edge.from === edge.to) {
    const points = selfLoop(source, options.loopIndex);
    const labelHeight = options.label.height;
    const gap = options.vertical ? Math.max(4, RANK_GAP - labelHeight - 2) : 12;
    return {
      ...base,
      points,
      cubic: true,
      labelAt: { x: source.x + source.width / 2, y: source.y - gap - labelHeight / 2 },
      labelAnchor: "middle",
    };
  }

  const fromRank = options.ranks.get(edge.from) ?? 0;
  const toRank = options.ranks.get(edge.to) ?? 0;
  if (toRank < fromRank || toRank > fromRank + 1) {
    const routed = sideRoute(source, target, {
      vertical: options.vertical,
      sourceRank: fromRank,
      targetRank: toRank,
      sideOffset: options.sideOffset,
      nodeBounds: options.nodeBounds,
      layerBounds: options.layerBounds,
    });
    return {
      ...base,
      points: routed.points,
      labelAt: routed.labelAt,
    };
  }

  if (fromRank === toRank) {
    const points = sameRankRoute(source, target, options.vertical, options.offset);
    return {
      ...base,
      points,
      cubic: true,
      labelAt: cubicMidpoint(points[0], points[1], points[2], points[3]),
    };
  }

  const points = forwardRoute(source, target, options.vertical, options.offset);
  return {
    ...base,
    points,
    cubic: true,
    labelAt: cubicMidpoint(points[0], points[1], points[2], points[3]),
  };
}

function forwardRoute(
  source: MermaidNodeLayout,
  target: MermaidNodeLayout,
  vertical: boolean,
  offset: number,
): MermaidPoint[] {
  if (vertical) {
    const down = target.y + target.height / 2 > source.y + source.height / 2;
    const sx = clamp(
      source.x + source.width / 2 + offset,
      source.x + 8,
      source.x + source.width - 8,
    );
    const tx = clamp(
      target.x + target.width / 2 + offset,
      target.x + 8,
      target.x + target.width - 8,
    );
    const sy = down ? source.y + source.height : source.y;
    const ty = down ? target.y : target.y + target.height;
    const middle = (sy + ty) / 2;
    return [
      { x: sx, y: sy },
      { x: sx, y: middle },
      { x: tx, y: middle },
      { x: tx, y: ty },
    ];
  }
  const right = target.x + target.width / 2 > source.x + source.width / 2;
  const sx = right ? source.x + source.width : source.x;
  const tx = right ? target.x : target.x + target.width;
  const sy = clamp(
    source.y + source.height / 2 + offset,
    source.y + 8,
    source.y + source.height - 8,
  );
  const ty = clamp(
    target.y + target.height / 2 + offset,
    target.y + 8,
    target.y + target.height - 8,
  );
  const middle = (sx + tx) / 2;
  return [
    { x: sx, y: sy },
    { x: middle, y: sy },
    { x: middle, y: ty },
    { x: tx, y: ty },
  ];
}

function sameRankRoute(
  source: MermaidNodeLayout,
  target: MermaidNodeLayout,
  vertical: boolean,
  offset: number,
): MermaidPoint[] {
  if (vertical) {
    const right = target.x + target.width / 2 > source.x + source.width / 2;
    const sx = right ? source.x + source.width : source.x;
    const tx = right ? target.x : target.x + target.width;
    const sy = clamp(
      source.y + source.height / 2 + offset,
      source.y + 6,
      source.y + source.height - 6,
    );
    const ty = clamp(
      target.y + target.height / 2 + offset,
      target.y + 6,
      target.y + target.height - 6,
    );
    const middle = (sx + tx) / 2;
    return [
      { x: sx, y: sy },
      { x: middle, y: sy },
      { x: middle, y: ty },
      { x: tx, y: ty },
    ];
  }
  const down = target.y + target.height / 2 > source.y + source.height / 2;
  const sx = clamp(source.x + source.width / 2 + offset, source.x + 6, source.x + source.width - 6);
  const tx = clamp(target.x + target.width / 2 + offset, target.x + 6, target.x + target.width - 6);
  const sy = down ? source.y + source.height : source.y;
  const ty = down ? target.y : target.y + target.height;
  const middle = (sy + ty) / 2;
  return [
    { x: sx, y: sy },
    { x: sx, y: middle },
    { x: tx, y: middle },
    { x: tx, y: ty },
  ];
}

function sideRoute(
  source: MermaidNodeLayout,
  target: MermaidNodeLayout,
  options: {
    vertical: boolean;
    sourceRank: number;
    targetRank: number;
    sideOffset: number;
    nodeBounds: { left: number; right: number; top: number; bottom: number };
    layerBounds: Map<number, { left: number; right: number }>;
  },
): { points: MermaidPoint[]; labelAt: MermaidPoint } {
  if (options.vertical) {
    const channel = options.nodeBounds.right + options.sideOffset;
    const points = [
      { x: source.x + source.width, y: source.y + source.height / 2 },
      { x: channel, y: source.y + source.height / 2 },
      { x: channel, y: target.y + target.height / 2 },
      { x: target.x + target.width, y: target.y + target.height / 2 },
    ];
    return {
      points,
      labelAt: {
        x: (points[1].x + points[2].x) / 2,
        y: (points[1].y + points[2].y) / 2,
      },
    };
  }
  const toRight = target.x + target.width / 2 >= source.x + source.width / 2;
  const sourceLayer = options.layerBounds.get(options.sourceRank);
  const targetLayer = options.layerBounds.get(options.targetRank);
  const gapX = toRight
    ? (sourceLayer?.right ?? source.x + source.width) + SIDE_CHANNEL_INSET
    : (sourceLayer?.left ?? source.x) - SIDE_CHANNEL_INSET;
  // 図の外周まで回って targetY で戻ると、対象より外側の層のノードを貫く。
  // 対象の層のソース側の隙間から入り、他の層を横切らない。
  const entryX = toRight
    ? (targetLayer?.left ?? target.x) - SIDE_CHANNEL_INSET
    : (targetLayer?.right ?? target.x + target.width) + SIDE_CHANNEL_INSET;
  const crossChannel = options.nodeBounds.bottom + options.sideOffset;
  const exitX = toRight ? source.x + source.width : source.x;
  const enterX = toRight ? target.x : target.x + target.width;
  const exitY = source.y + source.height / 2;
  const targetY = target.y + target.height / 2;
  const points = [
    { x: exitX, y: exitY },
    { x: gapX, y: exitY },
    { x: gapX, y: crossChannel },
    { x: entryX, y: crossChannel },
    { x: entryX, y: targetY },
    { x: enterX, y: targetY },
  ];
  const labelAt = {
    x: (points[2].x + points[3].x) / 2,
    y: (points[2].y + points[3].y) / 2,
  };
  return { points, labelAt };
}

function selfLoop(node: MermaidNodeLayout, index: number): MermaidPoint[] {
  const left = node.x - 30 - index * 10;
  return [
    { x: node.x, y: node.y + node.height * 0.62 },
    { x: left, y: node.y + node.height * 0.8 },
    { x: left, y: node.y + node.height * 0.2 },
    { x: node.x, y: node.y + node.height * 0.38 },
  ];
}

function cubicMidpoint(
  a: MermaidPoint,
  b: MermaidPoint,
  c: MermaidPoint,
  d: MermaidPoint,
): MermaidPoint {
  return {
    x: (a.x + 3 * b.x + 3 * c.x + d.x) / 8,
    y: (a.y + 3 * b.y + 3 * c.y + d.y) / 8,
  };
}

function cubicPath(points: MermaidPoint[]): string {
  const [a, b, c, d] = points;
  return `M ${round(a.x)} ${round(a.y)} C ${round(b.x)} ${round(b.y)}, ${round(c.x)} ${round(c.y)}, ${round(d.x)} ${round(d.y)}`;
}

function polylinePath(points: MermaidPoint[]): string {
  if (points.length === 0) return "";
  let path = `M ${round(points[0].x)} ${round(points[0].y)}`;
  for (let at = 1; at < points.length; at += 1) {
    path += ` L ${round(points[at].x)} ${round(points[at].y)}`;
  }
  return path;
}

function layoutBounds(
  nodes: Map<string, MermaidNodeLayout>,
  edges: RawEdge[],
): {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
} {
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (const node of nodes.values()) {
    minX = Math.min(minX, node.x);
    minY = Math.min(minY, node.y);
    maxX = Math.max(maxX, node.x + node.width);
    maxY = Math.max(maxY, node.y + node.height);
  }
  for (const edge of edges) {
    for (const point of edge.points) {
      minX = Math.min(minX, point.x);
      minY = Math.min(minY, point.y);
      maxX = Math.max(maxX, point.x);
      maxY = Math.max(maxY, point.y);
    }
    if (edge.labelAt !== null && edge.labelLines.length > 0) {
      const width = Math.max(...edge.labelLines.map((line) => measure(line, EDGE_FONT_SIZE)));
      const height = edge.labelLines.length * EDGE_LINE_HEIGHT;
      const left =
        edge.labelAnchor === "start"
          ? edge.labelAt.x
          : edge.labelAnchor === "end"
            ? edge.labelAt.x - width
            : edge.labelAt.x - width / 2;
      minX = Math.min(minX, left - 4);
      maxX = Math.max(maxX, left + width + 4);
      minY = Math.min(minY, edge.labelAt.y - height / 2 - 2);
      maxY = Math.max(maxY, edge.labelAt.y + height / 2 + 2);
    }
  }
  if (!Number.isFinite(minX)) return { minX: 0, minY: 0, maxX: 0, maxY: 0 };
  return { minX, minY, maxX, maxY };
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function round(value: number): number {
  return Math.round(value * 10) / 10;
}
