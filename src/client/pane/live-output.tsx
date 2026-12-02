import { useId, useLayoutEffect, useMemo, useRef } from "preact/hooks";
import { agyLiveOutput } from "../agy-live-output";
import { codexLiveOutput } from "../codex-live-output";
import { ChevronRightIcon } from "../icons";
import type { LiveOutputAgent, LiveOutputTurn } from "../output";
import { OutputText } from "../OutputText";

type PreviewMode = "hidden" | "collapsed" | "expanded";

function usePreviewMotion(mode: PreviewMode) {
  const slot = useRef<HTMLDivElement>(null);
  const settledHeight = useRef(0);
  const animation = useRef<Animation | null>(null);

  useLayoutEffect(() => {
    const element = slot.current;
    if (element === null) return;
    const observer = new ResizeObserver(() => {
      if (animation.current?.playState !== "running") settledHeight.current = element.offsetHeight;
    });
    observer.observe(element, { box: "border-box" });
    return () => {
      observer.disconnect();
      animation.current?.cancel();
    };
  }, []);

  // 出力が増えるたびに高さをアニメーションすると会話が揺れる。開閉のときだけ、今の高さから
  // CSS が決めた高さへ動かす。途中で押し直しても最初の高さには戻さない。
  useLayoutEffect(() => {
    const element = slot.current;
    if (element === null) return;
    const moving = animation.current?.playState === "running";
    const from = moving ? element.offsetHeight : settledHeight.current;
    const opacity = moving ? getComputedStyle(element).opacity : from === 0 ? 0 : 1;
    animation.current?.cancel();
    animation.current = null;
    const to = element.offsetHeight;
    settledHeight.current = to;
    if (from === to || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    animation.current = element.animate(
      [
        { height: `${from}px`, opacity },
        { height: `${to}px`, opacity: mode === "hidden" ? 0 : 1 },
      ],
      { duration: mode === "hidden" ? 160 : 200, easing: "cubic-bezier(0.2, 0, 0, 1)" },
    );
  }, [mode]);

  return slot;
}

export function LiveOutput(props: {
  agent: LiveOutputAgent;
  screen: string | null;
  turn: LiveOutputTurn | null;
  scheme: "light" | "dark";
  collapsedTurn: string | null;
  onCollapseChange: (turnKey: string | null) => void;
}) {
  const { agent, screen, turn, scheme, collapsedTurn, onCollapseChange } = props;
  const id = useId();
  const prompt = turn?.prompt ?? null;
  const text = useMemo(() => {
    if (screen === null || prompt === null) return null;
    return agent === "agy" ? agyLiveOutput(screen, prompt) : codexLiveOutput(screen, prompt);
  }, [agent, screen, prompt]);
  const expanded = collapsedTurn !== turn?.key;
  const mode = text === null ? "hidden" : expanded ? "expanded" : "collapsed";
  const slot = usePreviewMotion(mode);
  return (
    <div class="hwc-live-output" data-mode={mode} ref={slot}>
      {text === null || turn === null ? null : (
        <>
          <button
            type="button"
            class="hwc-live-output-toggle"
            aria-expanded={expanded}
            aria-controls={id}
            onClick={() => onCollapseChange(expanded ? turn.key : null)}
          >
            <ChevronRightIcon size={14} />
            生成中の端末出力
          </button>
          <div class="hwc-live-output-clip" inert={!expanded}>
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
          </div>
        </>
      )}
    </div>
  );
}
