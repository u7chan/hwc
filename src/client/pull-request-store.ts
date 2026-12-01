import type { AppState } from "../server/herdr/state";
import type { PullRequest } from "../shared/pull-request";
import { readPullRequest } from "./requests/workspaces";

// 同じスペースの PR は、一覧・メニュー・ペイン詳細で同じ結果を出す。表示ごとに引くと
// 初回の GET が 2 回になり、可視復帰で片方だけが更新されて open のチップが残る。
// 取得結果と進行中の取得を鍵ごとに 1 つにまとめ、表示側は購読して読む。BFF のキャッシュは
// そのまま使い、PR を状態のスナップショット（SSE）に載せない方針も変えない
// （docs/adr/git-github.md）。

export type PullRequestTarget = {
  workspaceId: string;
  branch: string;
  upstreamBranch: string | null;
};

// ブランチと上流が変われば PR も変わる。どちらも鍵に含め、前の条件の応答を新しい表示に
// 残さない。上流が無いときと、上流が同じ名前のブランチのときを混ぜない。
export function pullRequestKey(target: PullRequestTarget): string {
  return `${target.workspaceId}\n${target.branch}\n${target.upstreamBranch ?? ""}`;
}

// 一覧が引く対象。ブランチの無いスペース（git 管理外・detached HEAD）には PR が無い。
export function pullRequestTargets(state: AppState | null): PullRequestTarget[] {
  if (state === null) return [];
  return state.workspaces.flatMap((workspace) =>
    workspace.branch === null || workspace.branch === undefined
      ? []
      : [
          {
            workspaceId: workspace.id,
            branch: workspace.branch,
            upstreamBranch: workspace.sync?.upstreamBranch ?? null,
          },
        ],
  );
}

export type PullRequestReader = (
  workspaceId: string,
  options: { refresh?: boolean; signal: AbortSignal },
) => Promise<PullRequest | null>;

export type PullRequestStore = {
  // 取得済みの PR。未取得・PR 無し・取得できなかったときは null。
  read: (key: string) => PullRequest | null;
  // この listener が購読する鍵を置き換える。同じ listener で呼び直すと、残る鍵の結果と
  // 進行中の取得は引き継ぐ。返り値は listener ごと解除する。
  watch: (keys: readonly string[], listener: () => void) => () => void;
  // 鍵の取得を始める。取得済み・進行中なら何もしない。refresh は同じ鍵でも引き直す。
  load: (target: PullRequestTarget, options?: { refresh?: boolean }) => void;
  // その鍵で取得を始めた時刻。まだ始めていなければ null。一覧と詳細のどちらが始めても
  // 同じ値を返す。
  startedAt: (key: string) => number | null;
};

export function createPullRequestStore(read: PullRequestReader): PullRequestStore {
  const values = new Map<string, PullRequest | null>();
  // 鍵ごとの購読。一覧・メニュー・分割セルの見出しが同じ鍵を共有する。
  const listeners = new Map<string, Set<() => void>>();
  // listener ごとの購読鍵。集合が変わったとき、残る鍵の購読と結果を引き継ぐために使う。
  const watched = new Map<() => void, ReadonlySet<string>>();
  // 進行中の取得。同じ鍵の同時の問い合わせを 1 本にまとめる。
  const pending = new Map<string, AbortController>();
  // 鍵ごとに取得を始めた時刻。可視復帰の下限を鍵ごとに判定するために持つ。
  const started = new Map<string, number>();

  const notify = (key: string) => {
    for (const listener of new Set(listeners.get(key) ?? [])) listener();
  };

  const readValue = (key: string): PullRequest | null => values.get(key) ?? null;

  const release = (key: string, listener: () => void) => {
    const set = listeners.get(key);
    if (set === undefined) return;
    set.delete(listener);
    if (set.size > 0) return;
    // 誰も見ていない値は残さない。条件が戻ったときに前の結果を出さず、開き直しを
    // そのまま取り直しにする。
    listeners.delete(key);
    values.delete(key);
    started.delete(key);
    pending.get(key)?.abort();
    pending.delete(key);
  };

  const watch = (keys: readonly string[], listener: () => void): (() => void) => {
    const previous = watched.get(listener);
    const next = new Set(keys);
    // 残る鍵は触らない。対象の集合が変わっただけで、その鍵の結果と進行中の取得を捨てない。
    for (const key of previous ?? []) {
      if (!next.has(key)) release(key, listener);
    }
    for (const key of next) {
      if (previous?.has(key) === true) continue;
      const set = listeners.get(key) ?? new Set<() => void>();
      set.add(listener);
      listeners.set(key, set);
    }
    watched.set(listener, next);
    return () => {
      const current = watched.get(listener);
      if (current === undefined) return;
      watched.delete(listener);
      for (const key of current) release(key, listener);
    };
  };

  const load = (target: PullRequestTarget, options: { refresh?: boolean } = {}) => {
    const key = pullRequestKey(target);
    if (options.refresh !== true) {
      // 取得済みか、同じ鍵の取得が進行中なら、その結果を待つ。
      if (values.has(key) || pending.has(key)) return;
    } else {
      // BFF のキャッシュを飛ばす。追い越された取得の応答は反映しない。
      pending.get(key)?.abort();
    }

    const controller = new AbortController();
    pending.set(key, controller);
    started.set(key, Date.now());
    const finish = (pullRequest: PullRequest | null) => {
      // 追い越された・購読が外れて捨てた取得の結果は反映しない。
      if (pending.get(key) !== controller) return;
      pending.delete(key);
      if (!listeners.has(key)) return;
      values.set(key, pullRequest);
      notify(key);
    };
    read(target.workspaceId, { refresh: options.refresh === true, signal: controller.signal }).then(
      finish,
      // 引けないときは PR が無いのと同じに畳む。中断された結果は finish が捨てる。
      () => finish(null),
    );
  };

  return { read: readValue, watch, load, startedAt: (key: string) => started.get(key) ?? null };
}

export const pullRequestStore = createPullRequestStore(readPullRequest);
