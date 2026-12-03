import { join } from "node:path";
import {
  parseUsageProviders,
  type UsageAgent,
  type UsageProviders,
} from "../shared/usage-providers";
import { createJsonStore, createStateFile, type JsonStore, type StateFile } from "./state-file";

export type UsageProvidersFile = StateFile;

export function usageProvidersPath(root: string): string {
  return join(root, "usage-providers.json");
}

export function createUsageProvidersFile(root: string): UsageProvidersFile {
  return createStateFile(usageProvidersPath(root));
}

export type UsageProvidersStore = {
  get: () => UsageProviders;
  set: (agent: UsageAgent, enabled: boolean) => void;
};

export function createUsageProvidersStore(file: UsageProvidersFile): UsageProvidersStore {
  const store: JsonStore<UsageProviders> = createJsonStore(
    file,
    parseUsageProviders(null),
    parseUsageProviders,
  );
  return {
    get: () => store.get(),
    set: (agent, enabled) => store.save({ ...store.get(), [agent]: enabled }),
  };
}
