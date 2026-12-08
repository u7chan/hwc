import { useId, useMemo } from "preact/hooks";
import { CodeBlock } from "./CodeBlock";
import { useCopy } from "./copy";
import { CopyGlyph } from "./icons";
import { parseMermaid, type MermaidEndpoint, type MermaidParseResult } from "./markdown/mermaid";
import {
  layoutFlowchart,
  MERMAID_EDGE_LINE_HEIGHT,
  MERMAID_MAX_LAYOUT_HEIGHT,
  MERMAID_NODE_FONT_SIZE,
  MERMAID_NODE_LINE_HEIGHT,
  type MermaidEdgeLayout,
  type MermaidLayout,
  type MermaidNodeLayout,
} from "./markdown/mermaid-layout";

export function MermaidBlock({ source }: { source: string }) {
  const view = useMemo(() => {
    const parsed = parseMermaid(source);
    if (parsed.kind === "flowchart") {
      const layout = layoutFlowchart(parsed.chart);
      if (layout.height > MERMAID_MAX_LAYOUT_HEIGHT) {
        return {
          kind: "fallback" as const,
          note: "大きすぎて図にできません",
          tone: "error" as const,
        };
      }
      return { kind: "diagram" as const, layout };
    }
    return {
      kind: "fallback" as const,
      note: fallbackNote(parsed),
      tone: parsed.kind === "unsupported" ? ("unsupported" as const) : ("error" as const),
    };
  }, [source]);
  if (view.kind === "fallback") {
    return <CodeBlock lang="mermaid" text={source} note={view.note} noteTone={view.tone} />;
  }
  return <MermaidDiagram source={source} layout={view.layout} />;
}

function fallbackNote(parsed: Exclude<MermaidParseResult, { kind: "flowchart" }>): string {
  if (parsed.kind === "unsupported") return `未対応: ${parsed.diagram}`;
  if (parsed.kind === "too-large") return "大きすぎて図にできません";
  return "図にできません";
}

function MermaidDiagram({ source, layout }: { source: string; layout: MermaidLayout }) {
  const { copiedId, copy } = useCopy();
  const copied = copiedId === "mermaid";
  const uid = useId().replace(/[^A-Za-z0-9_-]/g, "");
  const markers = {
    arrow: `hwc-mermaid-arrow-${uid}`,
    circle: `hwc-mermaid-circle-${uid}`,
    cross: `hwc-mermaid-cross-${uid}`,
  };
  return (
    <div class="hwc-md-figure hwc-md-mermaid-figure" data-md-source={source}>
      <div class="hwc-md-figure-head">
        <span class="hwc-md-lang">mermaid</span>
        <span class="hwc-md-mermaid-kind">フローチャート</span>
      </div>
      <div class="hwc-md-mermaid">
        <div class="hwc-md-mermaid-scroll">
          <svg
            class="hwc-mermaid-svg"
            width={layout.width}
            height={layout.height}
            viewBox={`0 0 ${layout.width} ${layout.height}`}
            role="img"
            aria-label="Mermaid のフローチャート"
            data-direction={layout.direction}
          >
            <defs>
              {/* 始点と終点で同じ定義を使う。auto-start-reverse で始点だけ向きを反転し、
                  refX を外側の端に置いて、印がノードの内側に隠れないようにする。 */}
              <marker
                id={markers.arrow}
                viewBox="0 0 10 10"
                refX="9"
                refY="5"
                markerWidth="9"
                markerHeight="9"
                markerUnits="userSpaceOnUse"
                orient="auto-start-reverse"
              >
                <path class="hwc-mermaid-arrow" d="M 1 1 L 9 5 L 1 9 Z" />
              </marker>
              <marker
                id={markers.circle}
                viewBox="0 0 10 10"
                refX="10"
                refY="5"
                markerWidth="10"
                markerHeight="10"
                markerUnits="userSpaceOnUse"
                orient="auto-start-reverse"
              >
                <circle class="hwc-mermaid-endpoint" cx="5" cy="5" r="3.5" />
              </marker>
              <marker
                id={markers.cross}
                viewBox="0 0 10 10"
                refX="10"
                refY="5"
                markerWidth="10"
                markerHeight="10"
                markerUnits="userSpaceOnUse"
                orient="auto-start-reverse"
              >
                <path class="hwc-mermaid-endpoint-line" d="M 2 2 L 8 8 M 8 2 L 2 8" />
              </marker>
            </defs>
            {layout.edges.map((edge, index) => (
              <Edge edge={edge} markers={markers} key={index} />
            ))}
            {layout.nodes.map((node) => (
              <Node node={node} key={node.id} />
            ))}
          </svg>
        </div>
        <button
          type="button"
          class="hwc-md-copy hwc-md-mermaid-copy"
          data-copied={copied}
          aria-label={copied ? "コピーしました" : "Mermaid のソースをコピー"}
          title={copied ? "コピーしました" : "ソースをコピー"}
          onClick={() => copy("mermaid", source)}
        >
          <CopyGlyph copied={copied} size={14} />
        </button>
      </div>
    </div>
  );
}

function Edge({
  edge,
  markers,
}: {
  edge: MermaidEdgeLayout;
  markers: Record<Exclude<MermaidEndpoint, "none">, string>;
}) {
  const start = endpointMarker(edge.start, markers);
  const end = endpointMarker(edge.end, markers);
  return (
    <g class="hwc-mermaid-edge" data-style={edge.style}>
      <path class="hwc-mermaid-edge-path" d={edge.path} marker-start={start} marker-end={end} />
      {edge.label === null ? null : (
        <text
          class="hwc-mermaid-edge-label"
          x={edge.labelX}
          y={edge.labelY}
          text-anchor={edge.labelAnchor}
        >
          {edge.labelLines.map((line, index) => (
            <tspan
              x={edge.labelX}
              y={
                edge.labelY + (index - (edge.labelLines.length - 1) / 2) * MERMAID_EDGE_LINE_HEIGHT
              }
              key={index}
            >
              {line === "" ? " " : line}
            </tspan>
          ))}
        </text>
      )}
    </g>
  );
}

function endpointMarker(
  endpoint: MermaidEndpoint,
  markers: Record<Exclude<MermaidEndpoint, "none">, string>,
): string | undefined {
  return endpoint === "none" ? undefined : `url(#${markers[endpoint]})`;
}

function Node({ node }: { node: MermaidNodeLayout }) {
  const cx = node.x + node.width / 2;
  const cy = node.y + node.height / 2;
  const first =
    cy + MERMAID_NODE_FONT_SIZE * 0.36 - ((node.lines.length - 1) * MERMAID_NODE_LINE_HEIGHT) / 2;
  return (
    <g class="hwc-mermaid-node" data-shape={node.shape}>
      <NodeShape node={node} />
      <text class="hwc-mermaid-node-label" x={cx} y={first} text-anchor="middle">
        {node.lines.map((line, index) => (
          <tspan x={cx} y={first + index * MERMAID_NODE_LINE_HEIGHT} key={index}>
            {line === "" ? " " : line}
          </tspan>
        ))}
      </text>
    </g>
  );
}

function NodeShape({ node }: { node: MermaidNodeLayout }) {
  const { x, y, width, height } = node;
  const cx = x + width / 2;
  const cy = y + height / 2;
  switch (node.shape) {
    case "rect":
      return <rect class="hwc-mermaid-shape" x={x} y={y} width={width} height={height} rx={4} />;
    case "round":
      return (
        <rect
          class="hwc-mermaid-shape"
          x={x}
          y={y}
          width={width}
          height={height}
          rx={Math.min(12, height / 2)}
        />
      );
    case "stadium":
      return (
        <rect class="hwc-mermaid-shape" x={x} y={y} width={width} height={height} rx={height / 2} />
      );
    case "subroutine":
      return (
        <>
          <rect class="hwc-mermaid-shape" x={x} y={y} width={width} height={height} rx={4} />
          <line class="hwc-mermaid-shape-line" x1={x + 8} y1={y} x2={x + 8} y2={y + height} />
          <line
            class="hwc-mermaid-shape-line"
            x1={x + width - 8}
            y1={y}
            x2={x + width - 8}
            y2={y + height}
          />
        </>
      );
    case "circle":
      return <ellipse class="hwc-mermaid-shape" cx={cx} cy={cy} rx={width / 2} ry={height / 2} />;
    case "diamond":
      return (
        <polygon
          class="hwc-mermaid-shape"
          points={`${cx},${y} ${x + width},${cy} ${cx},${y + height} ${x},${cy}`}
        />
      );
    case "hexagon": {
      const cut = Math.min(16, width / 4);
      return (
        <polygon
          class="hwc-mermaid-shape"
          points={`${x + cut},${y} ${x + width - cut},${y} ${x + width},${cy} ${x + width - cut},${y + height} ${x + cut},${y + height} ${x},${cy}`}
        />
      );
    }
    case "cylinder": {
      const ry = Math.min(9, height / 5);
      const rx = width / 2;
      return (
        <>
          <path
            class="hwc-mermaid-shape"
            d={`M ${x} ${y + ry} L ${x} ${y + height - ry} A ${rx} ${ry} 0 0 0 ${x + width} ${y + height - ry} L ${x + width} ${y + ry} Z`}
          />
          <ellipse class="hwc-mermaid-shape-line" cx={cx} cy={y + ry} rx={rx} ry={ry} />
        </>
      );
    }
    case "parallelogram": {
      const slant = Math.min(14, width / 4);
      return (
        <polygon
          class="hwc-mermaid-shape"
          points={`${x + slant},${y} ${x + width},${y} ${x + width - slant},${y + height} ${x},${y + height}`}
        />
      );
    }
    case "trapezoid": {
      const inset = Math.min(16, width / 5);
      return (
        <polygon
          class="hwc-mermaid-shape"
          points={`${x + inset},${y} ${x + width - inset},${y} ${x + width},${y + height} ${x},${y + height}`}
        />
      );
    }
  }
}
