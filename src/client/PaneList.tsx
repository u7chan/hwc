import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { ChevronLeftIcon } from "./icons";
import { ActivePaneList, NoPanes, spaceId } from "./list/active";
import { orderSections, sectionOffsets, slideSections } from "./list/reorder-flip";
import { moveToTopPlan, orderUnits } from "./order";
import { ScopeBar } from "./list/scope";
import { TreePaneList } from "./list/tree";
import type { PaneListProps, ReorderRequest } from "./list/types";
import {
  afterResponse,
  intendedGroups,
  intendedWorkspaces,
  isSettled,
  newIntent,
  orderShifted,
  type ReorderIntent,
} from "./reorder";
import { activeGroups, type ActiveGroup, type ListScope } from "./scope";
import { revealScrollDelta } from "./scroll";
import { countPanes, groupWorkspaces } from "./select";

// 一覧の上端は行の途中で止めない。位置を決め直したときに行が半分だけ見えると、
// 見出しのアイコンや案内線が切れて、壊れて見える。指で動かしている間は触らない。
// アクティブの行は対象にしない。帯が上端に貼り付いて行を覆うので、切れて見えない。
const LIST_ROWS = ".hwc-group-row, .hwc-tabrow, .hwc-pane";

function snapListTop(node: HTMLDivElement) {
  const top = node.getBoundingClientRect().top;
  for (const row of node.querySelectorAll<HTMLElement>(LIST_ROWS)) {
    // 閉じた束の中の行は高さ 0 の箱に切り取られて見えない。位置だけが残る。
    if (row.closest('[data-open="false"]') !== null) continue;
    const rect = row.getBoundingClientRect();
    if (rect.top < top && rect.bottom > top) {
      node.scrollTop += rect.top - top;
      return;
    }
  }
}

export function PaneList(props: PaneListProps) {
  // スコープごとの位置を控える。中身が総入れ替えになるので、ブラウザに任せると
  // 先頭や途中の位置へ飛ぶ。
  const scroll = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const positions = useRef(new Map<ListScope, number>());

  // 一覧の知らせは両方のスコープで 1 か所に出す。並べ替えの失敗も先頭移動の失敗も
  // 同じ面に落とす。
  const [notice, setNotice] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState("");

  // 並べ替えの意図。一覧ごとに 1 つだけ持ち、スコープを切り替えても残す。描くときは
  // 最新のスナップショットに当て、外すまで次の並べ替えを受け付けない。
  const [treeIntent, setTreeIntent] = useState<ReorderIntent | null>(null);
  const [activeIntent, setActiveIntent] = useState<ReorderIntent | null>(null);
  const stream = props.stream;
  const shownWorkspaces =
    treeIntent === null || isSettled(treeIntent, stream)
      ? null
      : intendedWorkspaces(props.state, treeIntent);
  const serverGroups = activeGroups(props.state);
  const shownGroups =
    activeIntent === null || isSettled(activeIntent, stream)
      ? null
      : intendedGroups(serverGroups, activeIntent);
  // 外した意図は捨てる。当てられなくなった帯が後で戻っても、意図は戻さない。
  if (treeIntent !== null && shownWorkspaces === null) setTreeIntent(null);
  if (activeIntent !== null && shownGroups === null) setActiveIntent(null);
  const listState =
    shownWorkspaces === null ? props.state : { ...props.state, workspaces: shownWorkspaces };
  const groups = shownGroups ?? serverGroups;

  // 確定の直前の位置。確定した後の最初の描画で、ここから新しい位置へ滑らせる。
  const committed = useRef<{
    offsets: ReadonlyMap<string, number>;
    liftedKey: string;
    revealFirst: boolean;
  } | null>(null);

  const startReorder = (scope: ListScope, request: ReorderRequest, revealFirst = false) => {
    const pending = scope === "all" ? shownWorkspaces : shownGroups;
    const node = scroll.current;
    if (pending !== null || node === null) return;
    const setIntent = scope === "all" ? setTreeIntent : setActiveIntent;
    const mine = newIntent(request.moved, request.before, stream);
    committed.current = {
      offsets: sectionOffsets(orderSections(node)),
      liftedKey: request.liftedKey,
      revealFirst,
    };
    setIntent(mine);
    setNotice(null);
    void request.send().then((outcome) => {
      // 遅れて返った応答で、別の意図を書き換えない。
      setIntent((current) => (current === mine ? afterResponse(mine, outcome) : current));
      if (outcome.ok) setAnnouncement(request.announce);
      else setNotice("並べ替えを保存できませんでした。");
    });
  };

  // 送る単位はドラッグと同じリポジトリ束。メニューはワークスペースを指すが、
  // 1 つだけ動かすと「すべて」の束が割れる。
  const handledMove = useRef(0);
  useLayoutEffect(() => {
    const request = props.moveToTop;
    if (request === null || handledMove.current === request.token) return;
    handledMove.current = request.token;
    // 要求は 1 回で使い切る。一覧が作り直されたときに、古い要求で動かさない。
    props.onMoveToTopHandled();
    const units = orderUnits(groupWorkspaces(listState.workspaces), listState.workspaces);
    const plan = moveToTopPlan(units, request.workspaceId);
    if (plan === null) return;
    const label =
      listState.workspaces.find((workspace) => workspace.id === request.workspaceId)?.label ?? "";
    startReorder(
      "all",
      {
        moved: plan.ids,
        before: plan.beforeWorkspaceId,
        liftedKey: units.find((unit) => unit.ids === plan.ids)?.key ?? "",
        announce: `${label} を先頭に移動しました`,
        send: () => props.onMoveWorkspaces(plan.ids, plan.beforeWorkspaceId),
      },
      true,
    );
  }, [props.moveToTop]);

  // 演出するのは、意図を置いたときと外したときだけ。意図を保ったまま届いた更新では
  // 動かさない。外したときは、残ったブロックの順が変わった場合だけ滑らせる。
  const shown = props.scope === "all" ? shownWorkspaces : shownGroups;
  const flip = useRef<{
    scope: ListScope;
    pending: boolean;
    order: readonly string[];
    offsets: ReadonlyMap<string, number> | null;
    liftedKey: string | null;
  } | null>(null);
  useLayoutEffect(() => {
    const node = scroll.current;
    if (node === null) return;
    const sections = orderSections(node);
    const order = sections.map((section) => section.dataset.orderKey ?? "");
    const pending = shown !== null;
    const previous = flip.current?.scope === props.scope ? flip.current : null;
    // 「先頭へ移動」は layout effect から確定するので、意図を描く前の描画でも控えが立っている。
    // 意図を描いた描画まで残す。
    const start = pending ? committed.current : null;
    if (pending) committed.current = null;
    let liftedKey = previous?.liftedKey ?? null;

    if (previous?.pending === false && start !== null) {
      liftedKey = start.liftedKey;
      if (start.revealFirst) revealFirst(node, sections[0]);
      slideSections(sections, start.offsets, liftedKey);
    } else if (
      previous?.pending === true &&
      !pending &&
      previous.offsets !== null &&
      orderShifted(previous.order, order)
    ) {
      slideSections(sections, previous.offsets, liftedKey);
    }

    flip.current = {
      scope: props.scope,
      pending,
      order,
      offsets: pending ? sectionOffsets(sections) : null,
      liftedKey: pending ? liftedKey : null,
    };
  });

  // 先頭へ移った束は、スクロールしていると画面の外に残る。先頭に寄せて結果を見せる。
  const revealFirst = (node: HTMLDivElement, first: HTMLElement | undefined) => {
    const bodyNode = body.current;
    if (first === undefined || bodyNode === null || first.offsetTop >= node.scrollTop) return;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const padding = Number.parseFloat(getComputedStyle(bodyNode).paddingTop) || 0;
    node.scrollTo({
      top: Math.max(0, first.offsetTop - padding),
      behavior: reduced ? "auto" : "smooth",
    });
  };

  const changeScope = (next: ListScope) => {
    if (scroll.current) positions.current.set(props.scope, scroll.current.scrollTop);
    props.onScope(next);
  };

  useLayoutEffect(() => {
    const node = scroll.current;
    if (node === null) return;
    node.scrollTop = positions.current.get(props.scope) ?? 0;
    snapListTop(node);
  }, [props.scope]);

  // 削除が確定した行は、高さを詰めながら淡く消す。行が途中で切り落とされないよう、
  // スナップショットの適用はアニメーションの完了を待ってから行う（App）。
  const removalFinished = useRef(props.onRemovalFinished);
  removalFinished.current = props.onRemovalFinished;
  const removalPhase = props.removal?.phase ?? null;
  const removalId = props.removal?.workspaceId ?? null;
  useLayoutEffect(() => {
    if (removalPhase !== "leave") return;
    const node = document.querySelector<HTMLElement>('[data-removal="leave"]');
    const finish = () => removalFinished.current();
    if (
      node === null ||
      typeof node.animate !== "function" ||
      window.matchMedia("(prefers-reduced-motion: reduce)").matches
    ) {
      finish();
      return;
    }

    const style = getComputedStyle(node);
    node.style.overflow = "hidden";
    const animation = node.animate(
      [
        {
          height: `${node.offsetHeight}px`,
          marginTop: style.marginTop,
          marginBottom: style.marginBottom,
          opacity: 1,
        },
        { height: "0px", marginTop: "0px", marginBottom: "0px", opacity: 0 },
      ],
      { duration: 220, easing: "cubic-bezier(0.4, 0, 0.2, 1)", fill: "forwards" },
    );
    let active = true;
    const settle = () => {
      if (active) finish();
    };
    void animation.finished.then(settle, settle);
    return () => {
      active = false;
    };
  }, [removalId, removalPhase]);

  // 帯から移ったときは、そのスペースの見出しまで送る。スコープの復元より後に置き、
  // 復元した位置を上書きする。同じ要求で二度動かないよう、token で 1 回だけ処理する。
  const revealed = useRef<number | null>(null);
  useLayoutEffect(() => {
    const request = props.reveal;
    if (request === null || props.scope !== "all") return;
    if (revealed.current === request.token) return;
    revealed.current = request.token;

    const node = scroll.current;
    const bodyNode = body.current;
    const target = document.getElementById(spaceId(request.workspaceId));
    if (node === null || bodyNode === null || target === null) return;
    const padding = Number.parseFloat(getComputedStyle(bodyNode).paddingTop) || 0;
    const top =
      target.getBoundingClientRect().top - node.getBoundingClientRect().top + node.scrollTop;
    node.scrollTop = Math.max(0, top - padding);
    // 一覧の終わりが近いと、見出しを上端まで送れず上の行が切れる。切れた行の頭まで戻す。
    snapListTop(node);
    // キーボードでも続けられるよう、移動先の見出しへフォーカスを送る。次の Tab がメニュー。
    target.querySelector<HTMLElement>(".hwc-group")?.focus({ preventScroll: true });
  }, [props.scope, props.reveal]);

  // 作ったばかりのペインは、一覧の見える位置へ一度だけ送る。すでに見えている行は
  // 動かさない。行がまだ描かれていない（起動中のエージェントをアクティブで待つ間）
  // ときは、次のスナップショットで探し直す。
  const scrolled = useRef<number | null>(null);
  useLayoutEffect(() => {
    const request = props.scrollTo;
    const node = scroll.current;
    if (request === null || node === null) return;
    if (scrolled.current === request.token) return;
    // 別のスコープへ移ったら捨てる。作ったときのスコープの位置だけを動かす。
    if (props.scope !== request.scope) {
      scrolled.current = request.token;
      return;
    }
    const row = node.querySelector<HTMLElement>(`[data-pane-id="${request.paneId}"]`);
    if (row === null) return;
    scrolled.current = request.token;
    // 畳んだ束の中の行は切り取られて見えない。開くまで送り先が決まらないので、何もしない。
    if (row.closest('[data-open="false"]') !== null) return;
    // アクティブの帯は上端に貼り付いて行を覆う。上へ送るときは帯の高さを空ける。
    const inset =
      props.scope === "active"
        ? (node.querySelector<HTMLElement>(".hwc-active-band")?.offsetHeight ?? 0)
        : 0;
    const delta = revealScrollDelta(
      row.getBoundingClientRect(),
      node.getBoundingClientRect(),
      inset,
    );
    if (delta !== 0) node.scrollTop += delta;
  }, [props.scrollTo, props.state, props.scope]);

  if (countPanes(props.state) === 0) return <NoPanes />;

  // 帯からの移動は、いまの active の位置を控えてからスコープを切り替える。
  const revealWorkspace = (workspaceId: string) => {
    changeScope("all");
    props.onRevealWorkspace(workspaceId);
  };

  // セグメントと一覧のスクロール枠は分岐の外に置く。スコープを切り替えても同じ要素を
  // 使い続けるので、つまみが滑り、スクロール枠も作り直されない。
  return (
    <>
      <div class="hwc-list-head">
        {props.onCollapse === null ? null : (
          <button
            type="button"
            id="hwc-sidebar-close"
            class="hwc-sidebar-toggle"
            aria-label="一覧を閉じる"
            aria-controls="hwc-sidebar"
            aria-expanded="true"
            onClick={props.onCollapse}
          >
            <ChevronLeftIcon size={20} />
          </button>
        )}
        <ScopeBar scope={props.scope} count={groups.length} onScope={changeScope} />
      </div>
      <div class="hwc-list-scroll" ref={scroll}>
        <div class="hwc-list-body" ref={body}>
          {notice === null ? null : (
            <p class="hwc-list-notice" role="alert">
              {notice}
            </p>
          )}
          <p class="hwc-visually-hidden" role="status">
            {announcement}
          </p>
          {renderList(
            { ...props, state: listState, onRevealWorkspace: revealWorkspace },
            groups,
            (request) => startReorder(props.scope, request),
          )}
        </div>
      </div>
    </>
  );
}

// 並べ方の分岐はここ 1 か所。active の行はツリーと前提が違う。
function renderList(
  props: PaneListProps,
  groups: readonly ActiveGroup[],
  onReorder: (request: ReorderRequest) => void,
) {
  switch (props.scope) {
    case "active":
      return <ActivePaneList {...props} groups={groups} onReorder={onReorder} />;
    case "all":
      return <TreePaneList {...props} onReorder={onReorder} />;
  }
}
