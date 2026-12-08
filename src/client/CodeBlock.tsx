import { useCopy } from "./copy";
import { CopyGlyph } from "./icons";

// コードブロックの外枠。Mermaid の未対応表示も同じ枠を使い、コードの見た目を揃える。
export function CodeBlock({
  lang,
  text,
  note,
  noteTone = "unsupported",
}: {
  lang: string | null;
  text: string;
  note?: string;
  noteTone?: "unsupported" | "error";
}) {
  const { copiedId, copy } = useCopy();
  const copied = copiedId === "code";
  return (
    <div class="hwc-md-figure">
      {lang !== null || note !== undefined ? (
        <div class="hwc-md-figure-head">
          {lang !== null ? <span class="hwc-md-lang">{lang}</span> : null}
          {note !== undefined ? (
            <span class="hwc-md-note" data-tone={noteTone}>
              {note}
            </span>
          ) : null}
        </div>
      ) : null}
      <div class="hwc-md-code">
        <pre class="hwc-md-pre">
          <code>{text}</code>
        </pre>
        <button
          type="button"
          class="hwc-md-copy"
          data-copied={copied}
          aria-label={copied ? "コピーしました" : "コードをコピー"}
          title={copied ? "コピーしました" : "コピー"}
          onClick={() => copy("code", text)}
        >
          <CopyGlyph copied={copied} size={14} />
        </button>
      </div>
    </div>
  );
}
