import { useEffect, useRef, useState } from "preact/hooks";
import type { AgentInstalls, AgentModel, ChatAgentKind, ModelLabels } from "../shared/agents";
import { type EffortChoicesRead, readEffortChoices } from "./requests/chat";
import {
  type AgentModelsRead,
  readAgentEfforts,
  readAgentInstalls,
  readAgentModels,
  readModelLabels,
} from "./requests/settings";
import type { EffortCandidates, ModelCandidates } from "./launch-choice";

type Candidates<T> = { read: T; reload: () => void };

// 結果は読んだ条件と一緒に持つ。条件が変わった直後の描画で、前の条件の候補を
// 出さずに取得中として扱う。再取得は試行の番号を進めて条件を変える。
function useCandidates<T>(
  key: readonly unknown[] | null,
  load: (signal: AbortSignal, refresh: boolean) => Promise<T>,
): Candidates<T | undefined> {
  const [attempt, setAttempt] = useState(0);
  // 再取得で進めた読みを 1 度だけ、BFF が覚えている候補なしで読む。条件を変えて戻った読みは
  // 覚えている候補を使う。
  const forced = useRef<string | null>(null);
  const [result, setResult] = useState<{ key: string; read: T }>();
  const current = key === null ? null : JSON.stringify([...key, attempt]);

  useEffect(() => {
    if (current === null) return;
    const controller = new AbortController();
    const refresh = forced.current === current;
    if (refresh) forced.current = null;
    void load(controller.signal, refresh).then((read) => {
      if (!controller.signal.aborted) setResult({ key: current, read });
    });
    return () => controller.abort();
    // load は描画ごとに作り直される。何を読むかは current がすべて表すので、load は
    // 依存に入れない。
  }, [current]);

  return {
    read: result !== undefined && result.key === current ? result.read : undefined,
    reload: () => {
      if (key !== null) forced.current = JSON.stringify([...key, attempt + 1]);
      setAttempt((value) => value + 1);
    },
  };
}

// paneId が null なら設定画面の候補で、BFF がホームディレクトリで読む。
export function useModelCandidates(
  paneId: string | null,
  agent: ChatAgentKind,
): Candidates<ModelCandidates> {
  return useCandidates<AgentModelsRead>([paneId, agent], (signal, refresh) =>
    readAgentModels(paneId, agent, signal, refresh),
  );
}

// 複数のプロバイダーの候補をまとめて読む。取り込みの確認で、候補に無いモデルを
// 知らせるために使う。読めなくても取り込みは止めない。
export function useModelCandidatesFor(
  paneId: string | null,
  agents: readonly ChatAgentKind[],
): Candidates<Partial<Record<ChatAgentKind, AgentModel[] | null>> | undefined> {
  const unique = [...new Set(agents)].sort();
  return useCandidates(
    unique.length === 0 ? null : [paneId, ...unique],
    async (signal, refresh) => {
      const entries = await Promise.all(
        unique.map(async (agent) => {
          const read = await readAgentModels(paneId, agent, signal, refresh);
          return [agent, Array.isArray(read) ? read : null] as const;
        }),
      );
      return Object.fromEntries(entries) as Partial<Record<ChatAgentKind, AgentModel[] | null>>;
    },
  );
}

// 開いたときに 1 回読む。取得中と読めなかったときは、どちらも null（全エージェントを使える
// ものとして扱う）。
export function useAgentInstalls(): AgentInstalls | null {
  const [installs, setInstalls] = useState<AgentInstalls | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    void readAgentInstalls(controller.signal).then((read) => {
      if (!controller.signal.aborted) setInstalls(read);
    });
    return () => controller.abort();
  }, []);

  return installs;
}

// 候補は alias のまま返し、表示だけを後から差し替える。読めなければ alias のまま。
export function useModelLabels(enabled: boolean): ModelLabels | null {
  const [labels, setLabels] = useState<ModelLabels | null>(null);

  useEffect(() => {
    setLabels(null);
    if (!enabled) return;
    const controller = new AbortController();
    void readModelLabels(controller.signal).then((read) => {
      if (!controller.signal.aborted) setLabels(read);
    });
    return () => controller.abort();
  }, [enabled]);

  return labels;
}

// effort の候補はモデルごとに違う。モデルが決まるまでは読まない。
export function useEffortCandidates(
  paneId: string | null,
  agent: ChatAgentKind,
  model: AgentModel | null,
): Candidates<EffortCandidates> {
  return useCandidates<string[] | null>(
    model === null ? null : [paneId, agent, model.provider, model.id],
    (signal, refresh) =>
      model === null
        ? Promise.resolve(null)
        : readAgentEfforts(paneId, agent, model, signal, refresh),
  );
}

// pi と OpenCode のペインで、いまのモデルと選べる effort。取得中は undefined。
export function useEffortChoices(paneId: string): Candidates<EffortChoicesRead | undefined> {
  return useCandidates<EffortChoicesRead>([paneId], (signal, refresh) =>
    readEffortChoices(paneId, signal, refresh),
  );
}
