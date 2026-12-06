import type { ComponentChildren } from "preact";
import { ChevronRightIcon } from "../icons";

// description を持つ行だけが押せる。無い行は、押しても見せるものが無いので押せない。
// スキルの一覧と MCP のツールの一覧が、同じ作りで使う。
export function DescribedRow(props: {
  name: string;
  description: string | null;
  muted: boolean;
  // 名前の隣に出す札。
  badge?: ComponentChildren;
  expanded: boolean;
  onToggle: () => void;
}) {
  const { description, expanded } = props;
  const name = (
    <span class="hwc-skill-name" data-state={props.muted ? "off" : "on"}>
      {props.name}
    </span>
  );

  if (description === null) {
    return (
      <li class="hwc-skill-item">
        <div class="hwc-skill-line">
          <span class="hwc-skill-line-head">
            {name}
            {props.badge}
          </span>
        </div>
      </li>
    );
  }
  return (
    <li class="hwc-skill-item">
      <button
        type="button"
        class="hwc-skill-line hwc-skill-toggle"
        aria-expanded={expanded}
        onClick={props.onToggle}
      >
        <span class="hwc-skill-line-head">
          {name}
          {props.badge}
          <span class="hwc-skill-chevron" data-open={expanded}>
            <ChevronRightIcon size={16} />
          </span>
        </span>
        {expanded ? <span class="hwc-skill-description">{description}</span> : null}
      </button>
    </li>
  );
}
