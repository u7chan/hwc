import { useId, useState } from "preact/hooks";
import { ChevronRightIcon } from "../icons";
import { OutputText } from "../OutputText";

export function LiveOutput({ text, scheme }: { text: string; scheme: "light" | "dark" }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <div class="hwc-live-output">
      <button
        type="button"
        class="hwc-live-output-toggle"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => setOpen((current) => !current)}
      >
        <ChevronRightIcon size={14} />
        生成中の端末出力
      </button>
      {open ? (
        <div
          id={id}
          class="hwc-live-output-scroll"
          role="region"
          aria-label="端末出力のプレビュー"
          tabIndex={0}
        >
          <pre class="hwc-output">
            <OutputText text={text} scheme={scheme} />
          </pre>
        </div>
      ) : null}
    </div>
  );
}
