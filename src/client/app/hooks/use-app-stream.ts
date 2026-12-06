import type { RefObject } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import type { AppState } from "../../../server/herdr/state";
import { connectionAfter, INITIAL_CONNECTION, type ConnectionStatus } from "../../connection";
import { fetchState, parseAppState, type StateMessage } from "../../requests/workspaces";
import { decideSnapshotApply } from "../../snapshot-apply";
import { gateSnapshot, type SnapshotOrigin } from "../../snapshot";
import type { SplitView } from "../../split-view";
import type { UseLeaveAnimation } from "./use-leave-animation";

export type UseAppStream = {
  connection: ConnectionStatus;
  // SSE の接続ごとに数える。切れるたびに進め、並べ替えの版をどの接続で照合するかを決める。
  streamEpoch: number;
  // SSE で届いた状態と、届いた接続。保留して後で描く状態も同じ object なので、
  // 描いている状態から引ける。
  streamStates: RefObject<WeakMap<AppState, number>>;
  // 再接続の最初のスナップショットは差分の基準にしない。切断中の増加を一斉に開かない。
  resynced: RefObject<boolean>;
};

type AppStreamOptions = {
  setState: (next: AppState) => void;
  receive: (message: StateMessage) => void;
  leave: UseLeaveAnimation;
  // 閉じるペインがタブとして開いているか（消える演出に渡せるか）の判定に使う。
  splitRef: RefObject<SplitView>;
};

// 状態の書き込み元は 1 つ。初回の fetch は SSE が最初のスナップショットを届けるまでの
// つなぎで、届いた後は捨てる（遅れて返った古い応答で上書きしない）。消える演出の間だけ
// 適用を保留し、演出が終わってから 1 回だけ適用する。
export function useAppStream(options: AppStreamOptions): UseAppStream {
  const { setState, receive, leave, splitRef } = options;
  const [connection, setConnection] = useState<ConnectionStatus>(INITIAL_CONNECTION);
  const [streamEpoch, setStreamEpoch] = useState(0);
  const streamStates = useRef(new WeakMap<AppState, number>());
  const resynced = useRef(false);
  const live = useRef(false);
  const heldSnapshot = useRef<AppState | null>(null);
  const snapshotWriter = useRef<SnapshotOrigin>("initial-fetch");
  const { removing, closing, leavingTabRef } = leave;

  // 受信したスナップショットで丸ごと置き換える。適用するか保留するかは snapshot-apply が決め、
  // ここは決まった先の後始末だけを行う。
  const applyState = (next: AppState) => {
    const decision = decideSnapshotApply({
      next,
      removing: removing.latest.current,
      closing: closing.latest.current,
      leavingTab: leavingTabRef.current !== null,
      layout: splitRef.current.layout,
    });
    switch (decision.kind) {
      case "hold":
        heldSnapshot.current = next;
        return;
      case "leave-space":
        heldSnapshot.current = next;
        leave.beginRemovalLeave();
        return;
      case "leave-tab":
        // ペインが無い以上 close の目的は達しているので、確認は閉じ、遅れて返る応答は捨てる。
        heldSnapshot.current = next;
        leave.beginTabLeave(decision.paneId, decision.successor);
        closing.update(() => null);
        return;
      case "apply-now":
        heldSnapshot.current = null;
        closing.update(() => null);
        setState(next);
        return;
      case "apply":
        // 保留していた古い状態は、これより新しい next に置き換わった。残すと、保留を解く
        // ときに古い状態で上書きしてしまう。
        heldSnapshot.current = null;
        setState(next);
        return;
    }
  };

  // タブのアニメーションと削除のアニメーションがどちらも終わったら、保留した
  // スナップショットを 1 回だけ適用する。待つのは描画だけで、状態の正は BFF のまま。
  useEffect(() => {
    if (leave.leavingTab !== null || removing.state?.phase === "leave") return;
    const held = heldSnapshot.current;
    if (held === null) return;
    heldSnapshot.current = null;
    // 保留中に別の対象が消えていれば、そのアニメーションへもう一度渡す。
    applyState(held);
  }, [leave.leavingTab, removing.state?.phase]);

  useEffect(() => {
    const controller = new AbortController();
    fetchState(controller.signal).then(
      (message) => {
        receive(message);
        const decision = gateSnapshot(snapshotWriter.current, "initial-fetch");
        snapshotWriter.current = decision.writer;
        // 取得できた時点で最新の状態はある。最初の SSE スナップショットを再接続扱いにしない。
        live.current = true;
        if (decision.apply) applyState(message.state);
      },
      () => undefined,
    );
    return () => controller.abort();
  }, []);

  useEffect(() => {
    const events = new EventSource("/api/events");
    let epoch = 0;
    events.onmessage = (event) => {
      const message = parseAppState(event.data);
      if (message === null) return;
      streamStates.current.set(message.state, epoch);
      receive(message);
      const decision = gateSnapshot(snapshotWriter.current, "stream");
      snapshotWriter.current = decision.writer;
      if (!decision.apply) return;
      if (!live.current) resynced.current = true;
      live.current = true;
      applyState(message.state);
      setConnection(connectionAfter("snapshot"));
    };
    events.addEventListener("unavailable", () => setConnection(connectionAfter("unavailable")));
    // 再接続はブラウザに任せる。ここでは表示だけを切り替える。
    events.onerror = () => {
      live.current = false;
      epoch += 1;
      setStreamEpoch(epoch);
      setConnection(connectionAfter("error"));
    };
    return () => events.close();
  }, []);

  return { connection, streamEpoch, streamStates, resynced };
}
