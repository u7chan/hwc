import {
  AGENT_LABELS,
  type AgentModel,
  DELEGATION_AGENTS,
  type DelegationAgent,
  isAgentEffort,
  isAgentModel,
} from "./agents";
import { isEndpointId } from "./endpoints";
import { characterCount } from "./templates";

// MCP の launch_agent が起動する構成を、名前付きで持つ（docs/adr/mcp-server.md）。BFF が正で、
// 設定画面が一覧を丸ごと置き換える。対象エージェントの正は agents.ts。
export type RoleProvider = DelegationAgent;

export const ROLE_PROVIDERS: readonly RoleProvider[] = DELEGATION_AGENTS;

// model が null なら、起動のたびにエージェント画面の既定を読む。値を写すと、既定を変えても
// ロールに届かない。effort はモデルの候補に依存するので、model が null の間は必ず null にする。
// hint と prompt は空文字で「無し」を表す。endpoint は接続先の id で、null は指定なし。指定できるのは
// Claude だけで、そのとき model は接続先のモデル（docs/adr/model-endpoints.md）。
export type DelegateRole = {
  name: string;
  hint: string;
  provider: RoleProvider;
  endpoint: string | null;
  model: AgentModel | null;
  effort: string | null;
  prompt: string;
};

// 消せず、名前も変えられない。並び順はほかのロールと同じく利用者が決める。
export const PRESET_ROLE_NAMES = ["実装", "レビュー"] as const;

export const MAX_ROLES = 20;
export const MAX_ROLE_NAME_LENGTH = 20;
export const MAX_ROLE_HINT_LENGTH = 300;
export const MAX_ROLE_PROMPT_LENGTH = 4000;

export const DELEGATE_ROLES_EXPORT_FORMAT = "hwc.delegate-roles";

// 名前が「〜して」と続く言葉（実装・レビュー・調査）のときに文として読める。定型はここに 1 つだけ持ち、
// 設定では変えない。
export function hintFromName(name: string): string {
  return `${name}を別のエージェントに任せるとき。例: 別ペインで${name}して、別AIで${name}して、別エージェントで${name}して、別で${name}して`;
}

export function isPresetRole(name: string): boolean {
  return (PRESET_ROLE_NAMES as readonly string[]).includes(name);
}

// 「初期値に戻す」の行き先。保存はせず、コードから毎回作る。
export function presetRole(name: (typeof PRESET_ROLE_NAMES)[number]): DelegateRole {
  return {
    name,
    hint: hintFromName(name),
    provider: "claude",
    endpoint: null,
    model: null,
    effort: null,
    prompt: "",
  };
}

export function presetRoles(): DelegateRole[] {
  return PRESET_ROLE_NAMES.map(presetRole);
}

// 本文に改行とタブは許す。それ以外の制御文字は、画面に見えないまま指示に混ざる。
function hasControlChars(text: string): boolean {
  for (const char of text) {
    const code = char.codePointAt(0) ?? 0;
    if (code === 0x09 || code === 0x0a) continue;
    if (code < 0x20 || code === 0x7f) return true;
  }
  return false;
}

// 名前は launch_agent の role にそのまま渡る値なので 1 行に畳む。
export function collapseRoleName(name: string): string {
  return name.trim().replace(/\s+/g, " ");
}

function normalizeName(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const name = collapseRoleName(value);
  if (name === "" || characterCount(name) > MAX_ROLE_NAME_LENGTH) return null;
  return name;
}

function normalizeText(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null;
  const text = value.replace(/\r\n/g, "\n").trim();
  if (characterCount(text) > max || hasControlChars(text)) return null;
  return text;
}

function isRoleProvider(value: unknown): value is RoleProvider {
  return (ROLE_PROVIDERS as readonly unknown[]).includes(value);
}

type RoleRead = { role: DelegateRole } | { error: string };

function readRole(value: unknown): RoleRead {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return { error: "ロールの形になっていません。" };
  }
  const raw = value as Record<string, unknown>;
  const name = normalizeName(raw.name);
  if (name === null) {
    return { error: `名前が空か、${MAX_ROLE_NAME_LENGTH} 文字を超えています。` };
  }
  const hint = normalizeText(raw.hint, MAX_ROLE_HINT_LENGTH);
  if (hint === null) {
    return {
      error: `使いどころが ${MAX_ROLE_HINT_LENGTH} 文字を超えているか、使えない制御文字を含んでいます。`,
    };
  }
  const prompt = normalizeText(raw.prompt, MAX_ROLE_PROMPT_LENGTH);
  if (prompt === null) {
    return {
      error: `差し込むプロンプトが ${MAX_ROLE_PROMPT_LENGTH} 文字を超えているか、使えない制御文字を含んでいます。`,
    };
  }
  if (!isRoleProvider(raw.provider)) {
    const names = ROLE_PROVIDERS.map((provider) => AGENT_LABELS[provider]).join("・");
    return { error: `プロバイダーが ${names} のいずれかではありません。` };
  }
  // 接続先を持つ前に保存したロールには、欄が無い。
  const endpoint = raw.endpoint ?? null;
  if (endpoint !== null && !isEndpointId(endpoint)) return { error: "接続先の形が違います。" };
  if (endpoint !== null && raw.provider !== "claude") {
    return { error: `接続先を指定できるのは ${AGENT_LABELS.claude} だけです。` };
  }
  if (raw.model === null) {
    if (endpoint !== null) return { error: "接続先を指定するときは、モデルが必要です。" };
    if (raw.effort !== null) {
      return { error: "モデルが既定のときは、エフォートを指定できません。" };
    }
    return {
      role: { name, hint, provider: raw.provider, endpoint, model: null, effort: null, prompt },
    };
  }
  if (!isAgentModel(raw.model)) return { error: "モデルの形が違います。" };
  if (raw.effort !== null && !isAgentEffort(raw.effort)) {
    return { error: "エフォートの値が違います。" };
  }
  if (endpoint !== null && raw.model.provider !== "claude") {
    return { error: "モデルの形が違います。" };
  }
  const model = { provider: raw.model.provider, id: raw.model.id };
  return {
    role: { name, hint, provider: raw.provider, endpoint, model, effort: raw.effort, prompt },
  };
}

export function normalizeRole(value: unknown): DelegateRole | null {
  const read = readRole(value);
  return "role" in read ? read.role : null;
}

function roleError(value: unknown): string | null {
  const read = readRole(value);
  return "error" in read ? read.error : null;
}

// 画面からの保存。1 件でも壊れていたら全体を拒む。初期のロールが欠けた一覧は、削除の要求として断る。
export function parseRoles(value: unknown): DelegateRole[] | null {
  if (!Array.isArray(value) || value.length > MAX_ROLES) return null;
  const roles: DelegateRole[] = [];
  const names = new Set<string>();
  for (const item of value) {
    const role = normalizeRole(item);
    if (role === null || names.has(role.name)) return null;
    names.add(role.name);
    roles.push(role);
  }
  if (!PRESET_ROLE_NAMES.every((name) => names.has(name))) return null;
  return roles;
}

// 目印を付ける。roles を持つだけの別の JSON を、書き出しと取り違えない。
export function exportRoles(roles: DelegateRole[]): string {
  return `${JSON.stringify({ format: DELEGATE_ROLES_EXPORT_FORMAT, roles }, null, 2)}\n`;
}

export type RoleImportResult = { ok: true; roles: DelegateRole[] } | { ok: false; error: string };

// parseRoles と同じ規則で受け入れ、断ったときだけ理由を返す。理由を画面に出すために
// 規則を書き分けず、通るかどうかは parseRoles に決めさせる。
function roleListError(value: unknown): string {
  if (!Array.isArray(value)) return "ロールの一覧がありません。";
  if (value.length > MAX_ROLES) return `ロールは ${MAX_ROLES} 件までです。`;
  const names = new Set<string>();
  for (const [index, item] of value.entries()) {
    const role = normalizeRole(item);
    if (role === null) {
      const detail = roleError(item) ?? "条件を満たしていません。";
      return `${index + 1} 件目のロール: ${detail}`;
    }
    if (names.has(role.name)) return `名前「${role.name}」が重複しています。`;
    names.add(role.name);
  }
  const missing = PRESET_ROLE_NAMES.filter((name) => !names.has(name));
  if (missing.length > 0) {
    return `初期のロール「${missing.join("」「")}」がありません。初期のロールは消せません。`;
  }
  return "ロールの一覧が条件を満たしていません。";
}

export function parseRoleExport(text: string): RoleImportResult {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return {
      ok: false,
      error: "JSON として読めません。書き出したテキストをそのまま貼り付けてください。",
    };
  }
  if (
    typeof value !== "object" ||
    value === null ||
    Array.isArray(value) ||
    (value as { format?: unknown }).format !== DELEGATE_ROLES_EXPORT_FORMAT
  ) {
    return {
      ok: false,
      error:
        "委譲ロールの書き出しではありません。hwc の設定から書き出したテキストを貼り付けてください。",
    };
  }
  const raw = (value as { roles?: unknown }).roles;
  const roles = parseRoles(raw);
  if (roles === null) return { ok: false, error: roleListError(raw) };
  return { ok: true, roles };
}

// 状態ディレクトリのファイルは手で書き換えられ得る。読めない行だけを捨て、欠けた初期のロールは
// 初期値で先頭に補う。上限を超えた分は、初期のロールを残して後ろから捨てる。
export function parseStoredRoles(value: unknown): DelegateRole[] {
  if (!Array.isArray(value)) return presetRoles();
  const roles: DelegateRole[] = [];
  const names = new Set<string>();
  for (const item of value) {
    const role = normalizeRole(item);
    if (role === null || names.has(role.name)) continue;
    names.add(role.name);
    roles.push(role);
  }
  const missing = PRESET_ROLE_NAMES.filter((name) => !names.has(name)).map(presetRole);
  const all = [...missing, ...roles];
  const added = all.filter((role) => !isPresetRole(role.name));
  const overflow = new Set(added.slice(MAX_ROLES - PRESET_ROLE_NAMES.length));
  return all.filter((role) => !overflow.has(role));
}

// 中身が初期値と同じ間は「初期値に戻す」を押せない。
export function isPresetUnchanged(role: DelegateRole): boolean {
  if (!isPresetRole(role.name)) return false;
  const preset = presetRole(role.name as (typeof PRESET_ROLE_NAMES)[number]);
  return (
    role.hint === preset.hint &&
    role.provider === preset.provider &&
    role.endpoint === null &&
    role.model === null &&
    role.effort === null &&
    role.prompt === preset.prompt
  );
}
