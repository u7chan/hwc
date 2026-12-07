import { join } from "node:path";
import { type DelegateRole, parseStoredRoles, presetRoles } from "../shared/delegate-roles";
import { createJsonStore, createStateFile, type StateFile } from "./state-file";

export function delegateRolesPath(root: string): string {
  return join(root, "delegate-roles.json");
}

// 定型文と同じ状態ディレクトリ配下の 1 ファイル。資格情報を含まないので 0600 にしない。
export function createDelegateRolesFile(root: string): StateFile {
  return createStateFile(delegateRolesPath(root));
}

export type DelegateRolesStore = {
  get: () => DelegateRole[];
  save: (roles: DelegateRole[]) => void;
};

export function createDelegateRolesStore(file: StateFile): DelegateRolesStore {
  const store = createJsonStore(file, presetRoles(), parseStoredRoles);
  return { get: () => store.get(), save: (roles) => store.save(roles) };
}
