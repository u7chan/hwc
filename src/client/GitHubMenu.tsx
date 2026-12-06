import { createPortal, type ComponentChildren } from "preact";
import { useCallback, useId, useLayoutEffect, useRef, useState } from "preact/hooks";
import { githubLinks, githubRepoName, type GitHubPage } from "./github-links";
import {
  ActionsIcon,
  BookIcon,
  ChevronRightIcon,
  CloseIcon,
  ExternalIcon,
  GitHubIcon,
  IssueIcon,
  PullRequestIcon,
} from "./icons";
import { flyoutPlacement, MENU_MARGIN, type FlyoutPlacement } from "./Menu";
import { usePresence } from "./presence";
import { Sheet } from "./Sheet";

const PAGES: Record<GitHubPage, { label: string; icon: (size: number) => ComponentChildren }> = {
  top: { label: "リポジトリのトップ", icon: (size) => <BookIcon size={size} /> },
  issues: { label: "Issue 一覧", icon: (size) => <IssueIcon size={size} /> },
  pulls: { label: "PR 一覧", icon: (size) => <PullRequestIcon size={size} /> },
  actions: { label: "Actions", icon: (size) => <ActionsIcon size={size} /> },
};

export type GitHubItemClick = "enter" | "keep" | "toggle";

// キーで押したときは閉じない（閉じるのは Esc と ←）。ホバーで開いた直後のクリックで閉じると、
// マウスでは開いたものがすぐ消えて見える。
export function githubItemClick(input: {
  wide: boolean;
  keyboard: boolean;
  open: boolean;
  openedByHover: boolean;
}): GitHubItemClick {
  if (input.wide && input.keyboard) return "enter";
  if (input.open && input.openedByHover) return "keep";
  return "toggle";
}

type GitHubMenuProps = {
  repoUrl: string;
  // 広い画面は隣のカード、狭い画面は下からのシートで開く。
  wide: boolean;
  onNavigate: () => void;
};

export function GitHubMenu(props: GitHubMenuProps) {
  const [open, setOpen] = useState(false);
  const sheet = usePresence(!props.wide && open);
  const item = useRef<HTMLButtonElement>(null);
  const openedByHover = useRef(false);
  const focusFirst = useRef(false);
  const flyoutId = useId();

  const focusItem = useCallback(() => item.current?.focus({ preventScroll: true }), []);
  const close = useCallback(() => {
    setOpen(false);
    focusItem();
  }, [focusItem]);
  const dismiss = useCallback(() => setOpen(false), []);
  const focusFlyout = () =>
    document
      .getElementById(flyoutId)
      ?.querySelector<HTMLElement>('[role="menuitem"]')
      ?.focus({ preventScroll: true });
  const enterFlyout = () => {
    if (open) {
      focusFlyout();
      return;
    }
    focusFirst.current = true;
    setOpen(true);
  };
  const navigate = () => {
    setOpen(false);
    props.onNavigate();
  };

  useLayoutEffect(() => {
    if (!open || !focusFirst.current) return;
    focusFirst.current = false;
    focusFlyout();
  });

  const links = githubLinks(props.repoUrl).map((link) => ({ ...link, ...PAGES[link.page] }));

  return (
    <>
      <button
        ref={item}
        type="button"
        role="menuitem"
        class="hwc-menu-item"
        aria-haspopup={props.wide ? "menu" : "dialog"}
        aria-expanded={open}
        aria-controls={open && props.wide ? flyoutId : undefined}
        onPointerEnter={() => {
          if (!props.wide || open || !window.matchMedia("(hover: hover)").matches) return;
          openedByHover.current = true;
          setOpen(true);
        }}
        onClick={(event) => {
          const action = githubItemClick({
            wide: props.wide,
            keyboard: event.detail === 0,
            open,
            openedByHover: openedByHover.current,
          });
          if (action === "enter") {
            enterFlyout();
            return;
          }
          openedByHover.current = false;
          if (action === "toggle") setOpen(!open);
        }}
        onKeyDown={(event) => {
          if (!props.wide || event.key !== "ArrowRight") return;
          event.preventDefault();
          enterFlyout();
        }}
      >
        <GitHubIcon size={14} />
        <span class="hwc-menu-item-label">GitHub</span>
        <span class="hwc-menu-item-trail">
          <ChevronRightIcon size={14} />
        </span>
      </button>

      {props.wide && open && item.current !== null ? (
        <Flyout id={flyoutId} item={item.current} onClose={close} onDismiss={dismiss}>
          <div class="hwc-menu-section">
            <GitHubIcon size={14} />
            GitHub
          </div>
          {links.map((link) => (
            <a
              key={link.page}
              class="hwc-menu-item"
              role="menuitem"
              href={link.url}
              target="_blank"
              rel="noreferrer"
              onClick={navigate}
            >
              {link.icon(14)}
              <span class="hwc-menu-item-label">{link.label}</span>
              <span class="hwc-menu-item-trail">
                <ExternalIcon size={14} />
              </span>
            </a>
          ))}
        </Flyout>
      ) : null}

      {!props.wide && sheet.present && item.current !== null ? (
        <Sheet
          label="GitHub"
          open={open}
          onExited={sheet.exited}
          onClose={dismiss}
          returnFocus={focusItem}
        >
          <div class="hwc-sheet-head">
            <GitHubIcon size={16} />
            <span>GitHub</span>
            <span class="hwc-sheet-hint">{githubRepoName(props.repoUrl)}</span>
            <button type="button" class="hwc-menu-copy" aria-label="閉じる" onClick={dismiss}>
              <CloseIcon size={18} />
            </button>
          </div>
          {links.map((link) => (
            <a
              key={link.page}
              class="hwc-menu-item"
              href={link.url}
              target="_blank"
              rel="noreferrer"
              onClick={navigate}
            >
              {link.icon(18)}
              <span class="hwc-menu-item-label">{link.label}</span>
              <span class="hwc-menu-item-trail">
                <ExternalIcon size={14} />
              </span>
            </a>
          ))}
        </Sheet>
      ) : null}
    </>
  );
}

type FlyoutProps = {
  id: string;
  item: HTMLElement;
  // Esc と ← は親の項目へフォーカスを戻す。メニューのほかの項目を押したときは戻さない。
  onClose: () => void;
  onDismiss: () => void;
  children: ComponentChildren;
};

// .hwc-menu は overflow-y: auto なので、中に置くと切れる。body に別のカードとして描く。
function Flyout(props: FlyoutProps) {
  const { item, onClose, onDismiss } = props;
  const card = useRef<HTMLDivElement>(null);
  const [placement, setPlacement] = useState<FlyoutPlacement>({
    top: MENU_MARGIN,
    left: MENU_MARGIN,
  });

  useLayoutEffect(() => {
    const node = card.current;
    if (node === null) return;
    const menu = item.closest<HTMLElement>('[role="menu"]') ?? item;
    const measure = () => {
      // 出る動きの transform に左右されないよう、矩形ではなく offset で測る。
      const first = node.firstElementChild;
      const inset = node.clientTop + (first instanceof HTMLElement ? first.offsetTop : 0);
      const next = flyoutPlacement(
        item.getBoundingClientRect(),
        menu.getBoundingClientRect(),
        { width: window.innerWidth, height: window.innerHeight },
        { width: node.offsetWidth, height: node.offsetHeight },
        inset,
      );
      setPlacement((current) =>
        current.top === next.top && current.left === next.left ? current : next,
      );
    };
    measure();
    // メニューは大きさが変わると自分の位置を描き直す。その後で測るため、1 フレーム待つ。
    let frame = 0;
    const later = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(measure);
    };
    const observer = new ResizeObserver(later);
    observer.observe(node);
    observer.observe(menu);
    window.addEventListener("scroll", later, true);
    const onPointerDown = (event: PointerEvent) => {
      if (event.target instanceof Node && !item.contains(event.target)) onDismiss();
    };
    menu.addEventListener("pointerdown", onPointerDown);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      window.removeEventListener("scroll", later, true);
      menu.removeEventListener("pointerdown", onPointerDown);
    };
  }, [item, onDismiss]);

  // useEffect では登録が表示より遅れ、unmount 後の解除も描画の後になる。その間の Esc を取り違える。
  useLayoutEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      onClose();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose]);

  return createPortal(
    <div
      id={props.id}
      ref={card}
      class="hwc-menu hwc-menu-flyout"
      data-open="true"
      role="menu"
      aria-label="GitHub"
      tabIndex={-1}
      style={{ top: `${placement.top}px`, left: `${placement.left}px` }}
      onKeyDown={(event) => {
        if (event.key !== "ArrowLeft") return;
        event.preventDefault();
        onClose();
      }}
    >
      {props.children}
    </div>,
    document.body,
  );
}
