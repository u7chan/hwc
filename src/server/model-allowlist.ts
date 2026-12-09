import { join } from "node:path";
import type { ChatAgentKind } from "../shared/agents";
import {
  allowedModelsFor,
  type ModelAllowlist,
  parseModelAllowlist,
} from "../shared/model-allowlist";
import { createJsonStore, createStateFile, type JsonStore, type StateFile } from "./state-file";

export type ModelAllowlistFile = StateFile;

export function modelAllowlistPath(root: string): string {
  return join(root, "model-allowlist.json");
}

// ほかの設定と同じ状態ディレクトリ配下の 1 ファイル。エージェントごとに丸ごと置き換える。
export function createModelAllowlistFile(root: string): ModelAllowlistFile {
  return createStateFile(modelAllowlistPath(root));
}

export type ModelAllowlistStore = {
  get: () => ModelAllowlist;
  // null は制限なし（すべて選べる）。空配列は parseAllowedModels が作らない。
  allowed: (agent: ChatAgentKind) => readonly string[] | null;
  // null で、そのエージェントの制限を外す。
  set: (agent: ChatAgentKind, keys: string[] | null) => void;
};

export function createModelAllowlistStore(file: ModelAllowlistFile): ModelAllowlistStore {
  const store: JsonStore<ModelAllowlist> = createJsonStore(file, {}, parseModelAllowlist);
  return {
    get: () => store.get(),
    allowed: (agent) => allowedModelsFor(store.get(), agent),
    set: (agent, keys) => {
      const next = { ...store.get() };
      if (keys === null) delete next[agent];
      else next[agent] = keys;
      store.save(next);
    },
  };
}
