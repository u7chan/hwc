import { characterCount, hasControlChars } from "./templates";

// 画面から起動するエージェントのシステムプロンプトに足す文面（docs/adr/system-prompts.md）。
// BFF が正で、設定画面が一覧を丸ごと置き換える。
export type SystemPrompt = {
  id: string;
  name: string;
  body: string;
  // 切ると、起動ダイアログのプルダウンに並ばない。既定にも使われない。
  enabled: boolean;
};

// defaultId は一覧にある id か null。無効な文面を指していても残し、有効に戻したら既定に戻る。
export type SystemPromptList = {
  prompts: SystemPrompt[];
  defaultId: string | null;
};

export const MAX_SYSTEM_PROMPTS = 20;
export const MAX_SYSTEM_PROMPT_NAME_LENGTH = 20;
// Codex は起動引数 1 行が約 4 KB で、ノートなどを除くと本文に残るのは約 2.2 KB。どの CLI でも
// 収まる大きさにそろえ、起動の側で断る分岐を持たない（docs/adr/system-prompts.md）。
export const MAX_SYSTEM_PROMPT_BODY_LENGTH = 700;

// 消せず、名前も本文も変えられない。スイッチと既定にだけなれる。本文は保存せず、コードから毎回読む。
export const BUILTIN_PROMPTS: readonly Pick<SystemPrompt, "id" | "name" | "body">[] = [
  {
    id: "builtin-direct",
    name: "結論先行・説明のみ",
    body: [
      "- Lead with the conclusion, then give the reasoning.",
      "- Do not write or edit code, and do not show code in explanations, unless the user asks for it. Explain in words.",
      "- Explain structure (components, flows, relationships) with a Mermaid diagram.",
      "- When you need to ask the user something and a question tool is available, use it proactively instead of asking in plain text.",
    ].join("\n"),
  },
];

// id はクライアントが crypto.randomUUID() で振る（定型文と同じ）。
const PROMPT_ID = /^[A-Za-z0-9_-]{1,64}$/;

export function isPromptId(value: unknown): value is string {
  return typeof value === "string" && PROMPT_ID.test(value);
}

export function isBuiltinPrompt(id: string): boolean {
  return BUILTIN_PROMPTS.some((prompt) => prompt.id === id);
}

export function defaultSystemPromptList(): SystemPromptList {
  return {
    prompts: BUILTIN_PROMPTS.map((prompt) => ({ ...prompt, enabled: true })),
    defaultId: null,
  };
}

// 名前は 1 行にする。改行と連続する空白は 1 つに畳む。
function normalizeName(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const name = value.trim().replace(/\s+/g, " ");
  if (name === "" || characterCount(name) > MAX_SYSTEM_PROMPT_NAME_LENGTH) return null;
  return name;
}

function normalizeBody(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const body = value.replace(/\r\n/g, "\n").trim();
  if (body === "" || characterCount(body) > MAX_SYSTEM_PROMPT_BODY_LENGTH) return null;
  if (hasControlChars(body)) return null;
  return body;
}

export function normalizePrompt(value: unknown): SystemPrompt | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  if (!isPromptId(raw.id)) return null;
  if (typeof raw.enabled !== "boolean") return null;
  const builtin = BUILTIN_PROMPTS.find((prompt) => prompt.id === raw.id);
  if (builtin !== undefined) return { ...builtin, enabled: raw.enabled };
  const name = normalizeName(raw.name);
  const body = normalizeBody(raw.body);
  if (name === null || body === null) return null;
  return { id: raw.id, name, body, enabled: raw.enabled };
}

// 応答と保存の両方で使う。1 件でも壊れていたら全体を拒む。組み込みの欠けた一覧は削除の要求なので断る。
export function parseSystemPromptList(value: unknown): SystemPromptList | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const { prompts: items, defaultId } = value as { prompts?: unknown; defaultId?: unknown };
  if (!Array.isArray(items) || items.length > MAX_SYSTEM_PROMPTS) return null;
  const prompts: SystemPrompt[] = [];
  const ids = new Set<string>();
  const names = new Set<string>();
  for (const item of items) {
    const prompt = normalizePrompt(item);
    if (prompt === null || ids.has(prompt.id) || names.has(prompt.name)) return null;
    ids.add(prompt.id);
    names.add(prompt.name);
    prompts.push(prompt);
  }
  if (!BUILTIN_PROMPTS.every((prompt) => ids.has(prompt.id))) return null;
  if (defaultId !== null && (typeof defaultId !== "string" || !ids.has(defaultId))) return null;
  return { prompts, defaultId };
}

// 状態ディレクトリのファイルは手で書き換えられ得る。読めない行だけを捨て、欠けた組み込みは
// 先頭に補う。上限を超えた分は、組み込みを残して後ろから捨てる。
export function parseStoredSystemPromptList(value: unknown): SystemPromptList {
  const { prompts: items, defaultId } =
    typeof value === "object" && value !== null && !Array.isArray(value)
      ? (value as { prompts?: unknown; defaultId?: unknown })
      : { prompts: undefined, defaultId: undefined };
  const read: SystemPrompt[] = [];
  const ids = new Set<string>();
  const names = new Set<string>();
  for (const item of Array.isArray(items) ? items : []) {
    const prompt = normalizePrompt(item);
    if (prompt === null || ids.has(prompt.id) || names.has(prompt.name)) continue;
    ids.add(prompt.id);
    names.add(prompt.name);
    read.push(prompt);
  }
  const missing = BUILTIN_PROMPTS.filter((prompt) => !ids.has(prompt.id)).map((prompt) => ({
    ...prompt,
    enabled: true,
  }));
  const all = [...missing, ...read];
  const added = all.filter((prompt) => !isBuiltinPrompt(prompt.id));
  const overflow = new Set(added.slice(MAX_SYSTEM_PROMPTS - BUILTIN_PROMPTS.length));
  const prompts = all.filter((prompt) => !overflow.has(prompt));
  const kept = typeof defaultId === "string" && prompts.some((prompt) => prompt.id === defaultId);
  return { prompts, defaultId: kept ? defaultId : null };
}

// 起動ダイアログのプルダウンに並べるもの。
export function enabledPrompts(list: SystemPromptList): SystemPrompt[] {
  return list.prompts.filter((prompt) => prompt.enabled);
}

// ダイアログを開いたときに選ばれている文面の id。無効にした文面は、既定でも選ばない。
export function initialPromptId(list: SystemPromptList): string | null {
  const prompt = enabledPrompts(list).find((item) => item.id === list.defaultId);
  return prompt === undefined ? null : prompt.id;
}

// 起動に使える文面。無い id と無効な文面は null。
export function findLaunchPrompt(list: SystemPromptList, id: string): SystemPrompt | null {
  return enabledPrompts(list).find((prompt) => prompt.id === id) ?? null;
}
