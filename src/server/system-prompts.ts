import { join } from "node:path";
import {
  defaultSystemPromptList,
  parseStoredSystemPromptList,
  type SystemPromptList,
} from "../shared/system-prompts";
import { createJsonStore, createStateFile, type StateFile } from "./state-file";

export function systemPromptsPath(root: string): string {
  return join(root, "system-prompts.json");
}

// 委譲ロールと同じ状態ディレクトリ配下の 1 ファイル。資格情報を含まないので 0600 にしない。
// 起動に渡すファイルの置き場 `system-prompts/` は別（herdr-note.ts）。
export function createSystemPromptsFile(root: string): StateFile {
  return createStateFile(systemPromptsPath(root));
}

export type SystemPromptsStore = {
  get: () => SystemPromptList;
  save: (list: SystemPromptList) => void;
};

export function createSystemPromptsStore(file: StateFile): SystemPromptsStore {
  const store = createJsonStore(file, defaultSystemPromptList(), parseStoredSystemPromptList);
  return { get: () => store.get(), save: (list) => store.save(list) };
}
