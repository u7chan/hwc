import { useEffect, useReducer, useRef } from "preact/hooks";
import type { AppState } from "../server/herdr/state";
import type { PullRequest } from "../shared/pull-request";
import { pullRequestKey, pullRequestStore, pullRequestTargets } from "./pull-request-store";

// ブランチが変われば PR も変わる。見出しを開いたときに 1 回だけ引き、引けなければ何も出さない。
// 引き直しの間隔は BFF のキャッシュが持つので、ここではポーリングしない。
// push 先が分かった時点（push した時点）でも引き直す。PR は push 先の名前で作られる。
export function usePullRequest(
  workspaceId: string,
  branch: string | null,
  upstreamBranch: string | null,
): PullRequest | null {
  const key = branch === null ? null : pullRequestKey({ workspaceId, branch, upstreamBranch });
  // 購読で再描画するだけ。値は毎回 store から読む。
  const [, changed] = useReducer((revision: number) => revision + 1, 0);

  useEffect(() => {
    if (key === null || branch === null) return;
    const update = () => changed(undefined);
    // 購読の前に完了した分を取りこぼさないよう、購読してから読み直す。
    const unwatch = pullRequestStore.watch([key], update);
    update();
    pullRequestStore.load({ workspaceId, branch, upstreamBranch });
    return unwatch;
  }, [key, workspaceId, branch, upstreamBranch]);

  // 同じスペースの一覧・メニューと同じ値になる。別のブランチ・上流の値は鍵で外れる。
  return key === null ? null : pullRequestStore.read(key);
}

export const PULL_REQUEST_REFRESH_MS = 30_000;

// 一覧は複数のワークスペースを同時に出す。購読する鍵の集合だけを effect の鍵にし、
// 可視復帰のときだけ BFF のキャッシュを飛ばして引き直す。結果は store が 1 つにまとめるので、
// 同じスペースを開いている詳細のチップも同じ応答で更新される。
export function useWorkspacePullRequests(
  state: AppState | null,
): ReadonlyMap<string, PullRequest | null> {
  const targets = pullRequestTargets(state);
  const targetsRef = useRef(targets);
  targetsRef.current = targets;
  // 並びが変わっただけで引き直さない。対象の集合だけを鍵にする。
  const key = targets.map(pullRequestKey).sort().join("\u0000");
  const [, changed] = useReducer((revision: number) => revision + 1, 0);
  // 購読の listener は 1 つを使い回す。対象が変わっても同じ listener で鍵の集合だけを
  // 差し替え、集合から外れた鍵だけを解除する（残る鍵の結果と進行中の取得は残す）。
  const update = useRef(() => changed(undefined)).current;
  const unwatch = useRef<(() => void) | null>(null);
  // 直近に取得を始めた時刻。可視復帰の連打で二重に引かないための下限に使う。
  // 取得を始めなかったとき（既に値がある・進行中）は進めない。進めると、値が古いまま
  // 可視復帰の引き直しだけが抑止される。
  const lastFetchAt = useRef(0);

  useEffect(() => {
    // 前回の購読は解除しない。対象が変わっても、残る鍵の結果と進行中の取得を使い続ける。
    unwatch.current = pullRequestStore.watch(targetsRef.current.map(pullRequestKey), update);
    // 購読の前に完了した分を取りこぼさないよう、購読してから読み直す。
    update();
    let started = false;
    for (const target of targetsRef.current) {
      if (pullRequestStore.load(target)) started = true;
    }
    if (started) lastFetchAt.current = Date.now();

    const onVisibility = () => {
      if (document.visibilityState === "hidden") return;
      if (Date.now() - lastFetchAt.current < PULL_REQUEST_REFRESH_MS) return;
      let refreshed = false;
      // ここで受け取った応答は、同じ鍵を購読している詳細のチップにも届く。
      for (const target of targetsRef.current) {
        if (pullRequestStore.load(target, { refresh: true })) refreshed = true;
      }
      if (refreshed) lastFetchAt.current = Date.now();
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, [key, update]);

  // 購読を外すのはアンマウントのときだけ。対象の変化では解除しない。
  useEffect(
    () => () => {
      unwatch.current?.();
      unwatch.current = null;
    },
    [],
  );

  const result = new Map<string, PullRequest | null>();
  for (const target of targets) {
    const pullRequest = pullRequestStore.read(pullRequestKey(target));
    if (pullRequest !== null) result.set(target.workspaceId, pullRequest);
  }
  return result;
}
