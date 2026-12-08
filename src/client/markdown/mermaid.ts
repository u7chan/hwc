// Mermaid のフローチャートだけを解釈する。全記法は扱わず、解釈できない入力は
// 描画側がコードブロックへ戻す。DOM / Preact に依存しない (docs/adr/client-rendering.md)。

// 解析と配置の上限。図が大きいほど、交差を減らす並べ替えと SVG の要素数が増える。
export const MERMAID_MAX_SOURCE_LENGTH = 20 * 1024;
export const MERMAID_MAX_NODES = 120;
export const MERMAID_MAX_EDGES = 240;

export type MermaidDirection = "TD" | "LR" | "RL" | "BT";

export type MermaidShape =
  | "rect"
  | "round"
  | "stadium"
  | "subroutine"
  | "circle"
  | "diamond"
  | "hexagon"
  | "cylinder"
  | "parallelogram"
  | "trapezoid";

export type MermaidLineStyle = "solid" | "dotted" | "thick";

export type MermaidEndpoint = "none" | "arrow" | "circle" | "cross";

export type MermaidFlowchartNode = {
  id: string;
  label: string;
  shape: MermaidShape;
};

export type MermaidFlowchartEdge = {
  from: string;
  to: string;
  label: string | null;
  style: MermaidLineStyle;
  start: MermaidEndpoint;
  end: MermaidEndpoint;
};

export type MermaidFlowchart = {
  direction: MermaidDirection;
  nodes: MermaidFlowchartNode[];
  edges: MermaidFlowchartEdge[];
};

export type MermaidParseResult =
  | { kind: "flowchart"; chart: MermaidFlowchart }
  | { kind: "unsupported"; diagram: string }
  | { kind: "too-large" }
  | { kind: "invalid"; reason: string };

type NodeRef = {
  id: string;
  label: string;
  shape: MermaidShape;
  explicit: boolean;
};

type ParsedLink = {
  style: MermaidLineStyle;
  start: MermaidEndpoint;
  end: MermaidEndpoint;
  label: string | null;
  next: number;
};

type ParsedStatement = {
  groups: NodeRef[][];
  links: ParsedLink[];
};

const DIRECTIONS: Record<string, MermaidDirection> = {
  TD: "TD",
  TB: "TD",
  LR: "LR",
  RL: "RL",
  BT: "BT",
};

const IGNORED_STATEMENT =
  /^(?:subgraph\b|end\b|direction\b|style\b|classDef\b|class\b|click\b|linkStyle\b|accTitle\b|accDescr\b)/;

const HEADER = /^(flowchart|graph)(?:\s+([A-Za-z]+))?/;

export function parseMermaid(source: string): MermaidParseResult {
  const normalized = source.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  if (normalized.length > MERMAID_MAX_SOURCE_LENGTH) return { kind: "too-large" };

  const lines = normalized.split("\n");
  let at = 0;
  if (lines[0]?.trim() === "---") {
    let end = 1;
    while (end < lines.length && lines[end].trim() !== "---") end += 1;
    if (end < lines.length) at = end + 1;
  }

  const statements: string[] = [];
  let header: string | null = null;
  while (at < lines.length) {
    const line = stripComment(lines[at]);
    const trimmed = line.trim();
    at += 1;
    if (trimmed === "") continue;
    if (header === null) {
      header = trimmed;
      continue;
    }
    statements.push(...splitStatements(trimmed));
  }

  if (header === null) return { kind: "invalid", reason: "empty" };
  const match = HEADER.exec(header);
  if (match === null) {
    const diagram = header.split(/\s/, 1)[0] || "その他の図";
    return { kind: "unsupported", diagram };
  }
  const directionToken = (match[2] ?? "TD").toUpperCase();
  const direction = DIRECTIONS[directionToken];
  if (direction === undefined) return { kind: "invalid", reason: "direction" };

  const rest = header.slice(match[0].length).trim();
  if (rest !== "") statements.unshift(...splitStatements(rest));

  const subgraphIds = new Set<string>();
  for (const line of lines) {
    const subgraph = /^\s*subgraph\s+([A-Za-z0-9_.-]+)/.exec(stripComment(line));
    if (subgraph !== null) subgraphIds.add(subgraph[1]);
  }

  const nodes = new Map<string, MermaidFlowchartNode>();
  const order: MermaidFlowchartNode[] = [];
  const edges: MermaidFlowchartEdge[] = [];

  const addNode = (ref: NodeRef): void => {
    const existing = nodes.get(ref.id);
    if (existing === undefined) {
      const node = {
        id: ref.id,
        label: ref.explicit ? ref.label : ref.id,
        shape: ref.explicit ? ref.shape : "rect",
      } satisfies MermaidFlowchartNode;
      nodes.set(ref.id, node);
      order.push(node);
      return;
    }
    if (!ref.explicit) return;
    existing.label = ref.label;
    existing.shape = ref.shape;
  };

  for (const statement of statements) {
    const trimmed = statement.trim();
    if (trimmed === "" || IGNORED_STATEMENT.test(trimmed)) continue;
    const parsed = parseStatement(trimmed);
    if (parsed === null) return { kind: "invalid", reason: "statement" };
    if (parsed.groups.some((group) => group.some((ref) => subgraphIds.has(ref.id)))) {
      return { kind: "unsupported", diagram: "subgraph の接続" };
    }
    for (const group of parsed.groups) {
      for (const ref of group) addNode(ref);
    }
    if (order.length > MERMAID_MAX_NODES) return { kind: "too-large" };
    for (let index = 0; index < parsed.links.length; index += 1) {
      const link = parsed.links[index];
      const fromGroup = parsed.groups[index];
      const toGroup = parsed.groups[index + 1];
      if (edges.length + fromGroup.length * toGroup.length > MERMAID_MAX_EDGES) {
        return { kind: "too-large" };
      }
      for (const from of fromGroup) {
        for (const to of toGroup) {
          edges.push({
            from: from.id,
            to: to.id,
            label: link.label,
            style: link.style,
            start: link.start,
            end: link.end,
          });
        }
      }
    }
  }

  if (order.length === 0) return { kind: "invalid", reason: "empty" };
  if (order.length > MERMAID_MAX_NODES || edges.length > MERMAID_MAX_EDGES) {
    return { kind: "too-large" };
  }
  return { kind: "flowchart", chart: { direction, nodes: order, edges } };
}

function parseStatement(statement: string): ParsedStatement | null {
  let at = 0;
  const first = readNodeGroup(statement, at);
  if (first === null) return null;
  const groups = [first.refs];
  const links: ParsedLink[] = [];
  at = first.next;

  for (;;) {
    at = skipSpaces(statement, at);
    if (at >= statement.length) break;
    const link = readLink(statement, at);
    if (link === null) return null;
    const next = readNodeGroup(statement, link.next);
    if (next === null) return null;
    links.push(link);
    groups.push(next.refs);
    at = next.next;
  }
  if (links.length !== groups.length - 1) return null;
  return { groups, links };
}

function readNodeGroup(input: string, start: number): { refs: NodeRef[]; next: number } | null {
  const first = readNodeRef(input, start);
  if (first === null) return null;
  const refs = [first.ref];
  let at = first.next;
  for (;;) {
    const before = at;
    at = skipSpaces(input, at);
    if (input[at] !== "&") {
      at = before;
      break;
    }
    const next = readNodeRef(input, at + 1);
    if (next === null) return null;
    refs.push(next.ref);
    at = next.next;
  }
  return { refs, next: at };
}

function readNodeRef(input: string, start: number): { ref: NodeRef; next: number } | null {
  let at = skipSpaces(input, start);
  const idStart = at;
  if (!isIdStart(input[at])) return null;
  at += 1;
  while (at < input.length) {
    const char = input[at];
    if (isIdPart(char)) {
      at += 1;
      continue;
    }
    if (char === "-" && !isEdgeAfterHyphen(input[at + 1])) {
      at += 1;
      continue;
    }
    break;
  }
  const id = input.slice(idStart, at);
  at = skipSpaces(input, at);
  const shape = readShape(input, at);
  if (shape === null) {
    return { ref: { id, label: id, shape: "rect", explicit: false }, next: at };
  }
  return {
    ref: { id, label: normalizeLabel(shape.content), shape: shape.shape, explicit: true },
    next: shape.next,
  };
}

function readShape(
  input: string,
  start: number,
): { shape: MermaidShape; content: string; next: number } | null {
  const rest = input.slice(start);
  let close: string | null = null;
  let shape: MermaidShape = "rect";
  let openLength = 1;

  if (rest.startsWith("((")) {
    shape = "circle";
    close = "))";
    openLength = 2;
  } else if (rest.startsWith("([")) {
    shape = "stadium";
    close = "])";
    openLength = 2;
  } else if (rest.startsWith("[[")) {
    shape = "subroutine";
    close = "]]";
    openLength = 2;
  } else if (rest.startsWith("[(")) {
    shape = "cylinder";
    close = ")]";
    openLength = 2;
  } else if (rest.startsWith("{{")) {
    shape = "hexagon";
    close = "}}";
    openLength = 2;
  } else if (rest.startsWith("[")) {
    shape = "rect";
    close = "]";
  } else if (rest.startsWith("(")) {
    shape = "round";
    close = ")";
  } else if (rest.startsWith("{")) {
    shape = "diamond";
    close = "}";
  } else if (rest.startsWith(">")) {
    shape = "rect";
    close = "]";
  }
  if (close === null) return null;

  const contentStart = start + openLength;
  const quoted = readQuoted(input, contentStart);
  if (quoted !== null) {
    const after = skipSpaces(input, quoted.next);
    if (input.startsWith(close, after)) {
      return { shape, content: quoted.content, next: after + close.length };
    }
  }
  const end = input.indexOf(close, contentStart);
  if (end === -1) return null;
  const content = input.slice(contentStart, end);
  if (shape === "rect" && input[start] === "[") {
    const slash = /^\s*([/\\])([\s\S]*)([/\\])\s*$/.exec(content);
    if (slash !== null) {
      const [, front, inner, back] = slash;
      if (front === "/" && back === "/") shape = "parallelogram";
      else if (front === "\\" && back === "\\") shape = "parallelogram";
      else if ((front === "/" && back === "\\") || (front === "\\" && back === "/")) {
        shape = "trapezoid";
      }
      if (shape !== "rect") return { shape, content: inner, next: end + close.length };
    }
  }
  return { shape, content, next: end + close.length };
}

function readQuoted(input: string, start: number): { content: string; next: number } | null {
  const at = skipSpaces(input, start);
  const quote = input[at];
  if (quote !== '"' && quote !== "`") return null;
  let value = "";
  for (let index = at + 1; index < input.length; index += 1) {
    const char = input[index];
    if (char === "\\" && index + 1 < input.length) {
      value += input[index + 1];
      index += 1;
      continue;
    }
    if (char === quote) return { content: value, next: index + 1 };
    value += char;
  }
  return null;
}

function readLink(input: string, start: number): ParsedLink | null {
  let at = skipSpaces(input, start);
  let startEndpoint: MermaidEndpoint = "none";
  const first = input[at];
  if (first === "<" && (input[at + 1] === "-" || input[at + 1] === "=")) {
    startEndpoint = "arrow";
    at += 1;
  } else if ((first === "o" || first === "x") && startsLine(input, at + 1)) {
    startEndpoint = first === "o" ? "circle" : "cross";
    at += 1;
  }

  let style: MermaidLineStyle;
  // 開始側が開リンク（--- / === / -.-）のときは、後ろの同じ記号を閉じラベルと誤認しない。
  // 鎖 A --- B --- C を A -> C のラベル付き辺にしないための区別。
  let labelStart = false;
  if (input.startsWith("-.", at)) {
    style = "dotted";
    at += 2;
    let extra = 0;
    while (input[at] === "-") {
      extra += 1;
      at += 1;
    }
    labelStart = extra === 0;
  } else if (input.startsWith("==", at)) {
    style = "thick";
    let equals = 0;
    while (input[at] === "=") {
      equals += 1;
      at += 1;
    }
    labelStart = equals === 2;
  } else if (input[at] === "-") {
    style = "solid";
    let dashes = 0;
    while (input[at] === "-") {
      dashes += 1;
      at += 1;
    }
    if (dashes < 2) return null;
    labelStart = dashes === 2;
  } else {
    return null;
  }

  let endEndpoint: MermaidEndpoint = "none";
  if (input[at] === ">") {
    endEndpoint = "arrow";
    at += 1;
  } else if (input[at] === "o") {
    endEndpoint = "circle";
    at += 1;
  } else if (input[at] === "x") {
    endEndpoint = "cross";
    at += 1;
  }

  let label: string | null = null;
  if (endEndpoint === "none" && startEndpoint === "none" && labelStart) {
    const pipeAt = skipSpaces(input, at);
    if (input[pipeAt] !== "|") {
      const block = readBlockLabel(input, at, style);
      if (block !== null) {
        const text = normalizeLabel(block.label);
        label = text === "" ? null : text;
        endEndpoint = block.end;
        at = block.next;
      }
    }
  }

  let pipeAt = skipSpaces(input, at);
  if (input[pipeAt] === "|") {
    const close = input.indexOf("|", pipeAt + 1);
    if (close === -1) return null;
    const text = normalizeLabel(input.slice(pipeAt + 1, close));
    label = text === "" ? null : text;
    at = close + 1;
  }

  return { style, start: startEndpoint, end: endEndpoint, label, next: at };
}

function readBlockLabel(
  input: string,
  start: number,
  style: MermaidLineStyle,
): { label: string; end: MermaidEndpoint; next: number } | null {
  const pattern =
    style === "dotted"
      ? /\.-+(?:>|o|x)?/g
      : style === "thick"
        ? /={2,}(?:>|o|x)?/g
        : /-{2,}(?:>|o|x)?/g;
  pattern.lastIndex = start;
  const close = pattern.exec(input);
  if (close === null) return null;
  const marker = close[0].at(-1);
  const end: MermaidEndpoint =
    marker === ">" ? "arrow" : marker === "o" ? "circle" : marker === "x" ? "cross" : "none";
  return {
    label: input.slice(start, close.index),
    end,
    next: close.index + close[0].length,
  };
}

function startsLine(input: string, at: number): boolean {
  return input.startsWith("-.", at) || input.startsWith("--", at) || input.startsWith("==", at);
}

function isEdgeAfterHyphen(char: string | undefined): boolean {
  return char === "-" || char === "=" || char === ".";
}

function isIdStart(char: string | undefined): boolean {
  return char !== undefined && /[A-Za-z0-9_]/.test(char);
}

function isIdPart(char: string): boolean {
  return /[A-Za-z0-9_.]/.test(char);
}

function isSpace(char: string | undefined): boolean {
  return char === " " || char === "\t";
}

function skipSpaces(input: string, start: number): number {
  let at = start;
  while (isSpace(input[at])) at += 1;
  return at;
}

function normalizeLabel(raw: string): string {
  let text = raw.trim();
  if (
    text.length >= 2 &&
    ((text.startsWith('"') && text.endsWith('"')) || (text.startsWith("`") && text.endsWith("`")))
  ) {
    text = text.slice(1, -1);
  }
  return text
    .replace(/\\n/g, "\n")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/#quot;/g, '"')
    .replace(/#39;/g, "'")
    .replace(/#amp;/g, "&")
    .replace(/#lt;/g, "<")
    .replace(/#gt;/g, ">")
    .split("\n")
    .map((line) => line.replace(/[ \t]+/g, " ").trim())
    .join("\n")
    .trim();
}

function stripComment(line: string): string {
  let quote: string | null = null;
  let depth = 0;
  let pipe = false;
  for (let at = 0; at < line.length; at += 1) {
    const char = line[at];
    if (quote !== null) {
      if (char === "\\") at += 1;
      else if (char === quote) quote = null;
      continue;
    }
    if (char === '"' || char === "`") {
      quote = char;
      continue;
    }
    if (char === "|" && depth === 0) {
      pipe = !pipe;
      continue;
    }
    if (char === "(" || char === "[" || char === "{") depth += 1;
    else if (char === ")" || char === "]" || char === "}") depth = Math.max(0, depth - 1);
    else if (char === "%" && line[at + 1] === "%" && depth === 0 && !pipe) {
      const before = line[at - 1];
      if (before === undefined || before === " " || before === "\t") {
        return line.slice(0, at);
      }
    }
  }
  return line;
}

function splitStatements(line: string): string[] {
  const statements: string[] = [];
  let start = 0;
  let quote: string | null = null;
  let depth = 0;
  let pipe = false;
  for (let at = 0; at < line.length; at += 1) {
    const char = line[at];
    if (quote !== null) {
      if (char === "\\") at += 1;
      else if (char === quote) quote = null;
      continue;
    }
    if (char === '"' || char === "`") {
      quote = char;
      continue;
    }
    if (char === "|" && depth === 0) {
      pipe = !pipe;
      continue;
    }
    if (char === "(" || char === "[" || char === "{") depth += 1;
    else if (char === ")" || char === "]" || char === "}") depth = Math.max(0, depth - 1);
    else if (char === ";" && depth === 0 && !pipe) {
      statements.push(line.slice(start, at));
      start = at + 1;
    }
  }
  statements.push(line.slice(start));
  return statements;
}
