import { realpath } from "node:fs/promises";
import { homedir } from "node:os";
import { resolve } from "node:path";
import {
  type AgentInstalls,
  type AgentModel,
  CLAUDE_MODEL_ALIASES,
  type ChatAgentKind,
  isAgentEffort,
  isAgentModel,
  modelKey,
} from "../shared/agents";
import { asRecord } from "../shared/json";
import { allowedModelsFor, isModelAllowed, type ModelAllowlist } from "../shared/model-allowlist";
import { AGY_EFFORTS, joinAgyModelId, splitAgyModelId } from "./agy-model-id";
import { OpencodeServiceNotRunningError, readServiceFile, requestJson } from "./chat/opencode";
import { childEnv } from "./child-process";
import { type CodexReader, nextCursor, withCodex } from "./codex";
import { codexModelArgs } from "./codex-launch";
import { createLoadCache } from "./load-cache";
import { loadPiEfforts } from "./pi-efforts";

// 候補を読む操作の指定。refresh は保持している値を無視して取り直す。
export type ModelReadOptions = { refresh?: boolean };

export type AgentModelsClient = {
  // 一覧に出すモデル。許可リストで絞ったものと、絞る前の候補を分ける。設定画面は、隠した
  // モデルを戻せるよう後者を読む（docs/adr/agent-launch.md）。
  list: (
    agent: ChatAgentKind,
    directory: string,
    options?: ModelReadOptions,
  ) => Promise<AgentModel[]>;
  // 絞る前の候補。実装によっては持たないので、設定画面は list へ落として読む。
  catalog?: (
    agent: ChatAgentKind,
    directory: string,
    options?: ModelReadOptions,
  ) => Promise<AgentModel[]>;
  efforts: (
    agent: ChatAgentKind,
    model: AgentModel,
    directory: string,
    options?: ModelReadOptions,
  ) => Promise<string[]>;
  // instructions は OpenCode のセッションの指示エントリに置く本文で、委譲ロールの指示を含む。
  // 渡したときは、置けなければ失敗にする（指示の無いまま起動させない）。省くと、既定のノートを
  // 置けなくても起動は続ける。OpenCode 以外は使わない。
  startArgs: (
    agent: ChatAgentKind,
    model: AgentModel,
    directory: string,
    effort?: string | null,
    instructions?: string,
  ) => Promise<string[]>;
  // モデルを指定しない OpenCode の起動用。instructions を省くと、セッションを作れなくても起動は
  // 続けるので、失敗では空の引数を返す。渡したときは、作れなければ失敗にする。
  openCodeSession?: (directory: string, instructions?: string) => Promise<string[]>;
  // 候補をあらかじめ読んで保持する。失敗は捨てる（取れなかった分は、使うときに待って読む）。
  prewarm?: (directories: readonly string[]) => Promise<void>;
};

export const MODEL_LIST_TIMEOUT_MS = 20_000;
export const MODEL_CACHE_TTL_MS = 5 * 60_000;
// 起動直後に CLI を一斉に起動しない。
const PREWARM_CONCURRENCY = 2;
// 候補を持つ CLI。Claude は静的な一覧なので読まない。
const PREWARM_AGENTS = ["pi", "agy", "codex", "opencode"] as const;
// セッションの指示エントリのキー。同じキーへの PUT は置き換わるので、重ねて足さない。
const OPENCODE_INSTRUCTIONS_KEY = "hwc-herdr";
// `opencode service start` は待ち受けを始めて service.json を書いてから終わる（2.3.2 で約 1 秒）。
const OPENCODE_START_TIMEOUT_MS = 15_000;

// 候補の元は shared の `CLAUDE_MODEL_ALIASES`。表示側と同じ一覧を見る。
const CLAUDE_PROVIDER = "claude";
// `agy models` は提供元を返さない。候補の識別に使うだけの固定値で、表示には出さない。
const AGY_PROVIDER = "agy";
// `claude --help` の `--effort` が示す段階。first-party のエイリアス解決先はすべて対応するが、
// 3P では解決先が変わり、対応しない段階がある（解決は CLI に任せる）。
const CLAUDE_EFFORTS = ["low", "medium", "high", "xhigh", "max"] as const;

function claudeModels(): AgentModel[] {
  return CLAUDE_MODEL_ALIASES.map((id) => ({ provider: CLAUDE_PROVIDER, id }));
}

export function parsePiModels(text: string): AgentModel[] {
  const lines = text.trim().split(/\r?\n/);
  const header = lines.findIndex((line) =>
    /^provider\s+model\s+context\s+max-out\s+thinking\s+images\s*$/.test(line),
  );
  if (header < 0) {
    if (text.includes("No models available")) return [];
    throw new Error("Pi model list is not available");
  }
  const models: AgentModel[] = [];
  for (const line of lines.slice(header + 1)) {
    if (line.trim() === "") continue;
    const [provider, id, context, maxOut, thinking, images, extra] = line.trim().split(/\s+/);
    const model = { provider, id };
    if (
      !isAgentModel(model) ||
      !context ||
      !maxOut ||
      !/^(yes|no)$/.test(thinking ?? "") ||
      !/^(yes|no)$/.test(images ?? "") ||
      extra !== undefined
    ) {
      throw new Error("Pi model list is invalid");
    }
    models.push(model);
  }
  return uniqueModels(models);
}

// 段階を分けた候補。`efforts` は弱い順で、段階を持たないモデルは空。
export type AgyModel = { model: AgentModel; efforts: string[] };

// `agy models` は 1 行 1 モデルの `<id>\t<表示名>` を標準出力へ返す（1.5.20）。進捗の
// `Fetching available models...` は標準エラー出力なので混ざらない。段階は id の末尾
// （`-low` など）に含まれるので、同じ model の行を 1 つにまとめる（docs/adr/antigravity-integration.md）。
// model の並びは CLI が返した順を保ち、effort の並びは段階の強さ順に直す。
export function parseAgyModels(text: string): AgyModel[] {
  const grouped = new Map<string, AgyModel>();
  for (const line of text.split(/\r?\n/)) {
    if (line.trim() === "") continue;
    const [id, label, extra] = line.split("\t");
    if (!label || extra !== undefined || !isAgentModel({ provider: AGY_PROVIDER, id })) {
      throw new Error("Antigravity model list is invalid");
    }
    const split = splitAgyModelId(id);
    const entry = grouped.get(split.model) ?? {
      model: { provider: AGY_PROVIDER, id: split.model },
      efforts: [],
    };
    if (split.effort !== null && !entry.efforts.includes(split.effort)) {
      entry.efforts.push(split.effort);
    }
    grouped.set(split.model, entry);
  }
  if (grouped.size === 0) throw new Error("Antigravity model list is not available");
  const strength = (effort: string) => AGY_EFFORTS.findIndex((known) => known === effort);
  return [...grouped.values()].map((entry) => ({
    ...entry,
    efforts: entry.efforts.sort((a, b) => strength(a) - strength(b)),
  }));
}

export function parseOpencodeModels(raw: unknown): AgentModel[] {
  const data = (raw as { data?: unknown } | null)?.data;
  if (!Array.isArray(data)) throw new Error("OpenCode model list is not available");
  const models: AgentModel[] = [];
  for (const item of data) {
    if (typeof item !== "object" || item === null || item.enabled !== true) continue;
    const model: AgentModel = { provider: item.providerID, id: item.id };
    if (isAgentModel(model)) models.push(isFree(item.cost) ? { ...model, free: true } : model);
  }
  return uniqueModels(models);
}

// `-free` の名前は慣習で、0 円でも名前が付かないモデルがある（2026-12 の `big-pickle`）。
// 料金は 100 万トークンあたりの `cost` が正で、キャッシュ込みの全項目が 0 なら無料。
function isFree(cost: unknown): boolean {
  if (!Array.isArray(cost) || cost.length === 0) return false;
  return cost.every((tier) => {
    const record = asRecord(tier);
    if (record?.input !== 0 || record.output !== 0) return false;
    const cache = asRecord(record.cache);
    return [cache?.read, cache?.write].every((price) => price === undefined || price === 0);
  });
}

// 並びは CLI が返した順を保つ。並べ替えは表示側で行う（docs/adr/agent-launch.md）。
function uniqueModels<T extends AgentModel>(models: T[]): T[] {
  return [...new Map(models.map((model) => [modelKey(model), model])).values()];
}

async function listPiModels(directory: string): Promise<string> {
  const child = Bun.spawn(["pi", "--offline", "--list-models"], {
    cwd: directory,
    env: childEnv({ set: { NO_COLOR: "1" } }),
    stdin: "ignore",
    stdout: "pipe",
    stderr: "ignore",
    timeout: MODEL_LIST_TIMEOUT_MS,
  });
  const [text, code] = await Promise.all([new Response(child.stdout).text(), child.exited]);
  if (code !== 0) throw new Error("Pi model list failed");
  return text;
}

async function listAgyModels(directory: string): Promise<string> {
  const child = Bun.spawn(["agy", "models"], {
    cwd: directory,
    env: childEnv({ set: { NO_COLOR: "1" } }),
    stdin: "ignore",
    stdout: "pipe",
    stderr: "ignore",
    timeout: MODEL_LIST_TIMEOUT_MS,
  });
  const [text, code] = await Promise.all([new Response(child.stdout).text(), child.exited]);
  if (code !== 0) throw new Error("Antigravity model list failed");
  return text;
}

// サービスは自分で setsid して常駐し、起動した側の環境を継ぐ。hwc の作業ディレクトリや
// ペインの HERDR_ を持ち込まないよう、ホームで起動する。
async function startOpencodeService(): Promise<void> {
  const child = Bun.spawn(["opencode", "service", "start"], {
    cwd: homedir(),
    env: childEnv(),
    stdin: "ignore",
    stdout: "ignore",
    stderr: "ignore",
    timeout: OPENCODE_START_TIMEOUT_MS,
  });
  if ((await child.exited) !== 0) throw new Error("OpenCode service did not start");
}

// 1 回の CLI 出力から取れる候補。取れない・使えないモデルは、黙って別の値に置き換えず投げる。
// pi の effort は一覧に含まれず、モデルごとに別の取得になる。
type Catalog = {
  models: AgentModel[];
  efforts: (model: AgentModel) => string[] | Promise<string[]>;
};

function claudeCatalog(): Catalog {
  const models = claudeModels();
  return {
    models,
    efforts: (model) => {
      if (!models.some((candidate) => modelKey(candidate) === modelKey(model)))
        throw new Error("Claude effort is unavailable");
      return [...CLAUDE_EFFORTS];
    },
  };
}

// 同じディレクトリを指す別の綴り（シンボリックリンク・末尾の /）を 1 つの鍵にする。
async function cacheDirectory(directory: string): Promise<string> {
  try {
    return await realpath(directory);
  } catch {
    return resolve(directory);
  }
}

export function createAgentModelsClient(
  options: {
    servicePath?: string;
    piModels?: (directory: string) => Promise<string>;
    agyModels?: (directory: string) => Promise<string>;
    piEfforts?: typeof loadPiEfforts;
    request?: typeof requestJson;
    loadService?: typeof readServiceFile;
    codex?: CodexReader;
    startService?: () => Promise<void>;
    // OpenCode が作るセッションの指示エントリに足す本文。省略すると足さない。
    opencodeInstructions?: string;
    // エージェントごとの許可リスト。省略すると絞らない。
    allowlist?: () => ModelAllowlist;
    // 先読みの対象にする CLI を絞る。省略すると、すべての CLI を試す。
    installed?: () => AgentInstalls;
    ttlMs?: number;
    now?: () => number;
  } = {},
): AgentModelsClient {
  const piModels = options.piModels ?? listPiModels;
  const agyModels = options.agyModels ?? listAgyModels;
  const request = options.request ?? requestJson;
  const loadService = () => (options.loadService ?? readServiceFile)(options.servicePath);
  const codex = options.codex ?? withCodex;
  const piEfforts = options.piEfforts ?? loadPiEfforts;
  const startService = options.startService ?? startOpencodeService;

  // 候補を読む場面（設定画面・作成ダイアログ・再取得）と、モデルなしのセッション作成で起動する。
  // 会話の読み取りは起動済みのペインにしか起きないので、そちらからは起動しない。
  let starting: Promise<void> | null = null;
  const opencode = async (
    path: string,
    timeoutMs: number,
    body?: unknown,
    method?: "POST" | "PUT",
    autoStart = true,
  ) => {
    try {
      return await request(await loadService(), path, timeoutMs, body, method);
    } catch (error) {
      if (!autoStart || !(error instanceof OpencodeServiceNotRunningError)) throw error;
    }
    starting ??= startService().finally(() => {
      starting = null;
    });
    // 起動に失敗したら、読み直しが未起動のまま失敗し、画面は再取得を出す。
    await starting.catch(() => {});
    return request(await loadService(), path, timeoutMs, body, method);
  };

  const createOpencodeSession = async (
    directory: string,
    model: { model: AgentModel; effort: string | null } | null,
    instructions?: string,
  ): Promise<string[]> => {
    const raw = await opencode("/api/session", 5_000, {
      ...(model === null
        ? {}
        : {
            model: {
              providerID: model.model.provider,
              id: model.model.id,
              ...(model.effort === null ? {} : { variant: model.effort }),
            },
          }),
      location: { directory },
    });
    const id = (raw as { data?: { id?: unknown } } | null)?.data?.id;
    if (typeof id !== "string" || !/^ses_[a-zA-Z0-9_-]+$/.test(id)) {
      throw new Error("OpenCode did not create a session");
    }
    // 渡された指示（ロール）は、置けなければ失敗にする。既定のノートだけなら、足せなくても
    // セッションは使える。Herdr の知識が無いだけで、起動は止めない。
    const value = instructions ?? options.opencodeInstructions;
    if (value !== undefined) {
      const put = opencode(
        `/api/experimental/session/${id}/instructions/entries/${OPENCODE_INSTRUCTIONS_KEY}`,
        5_000,
        { value },
        "PUT",
      );
      if (instructions === undefined) await put.catch(() => {});
      else await put;
    }
    return ["--session", id];
  };

  // 許可リストは含めない。読み出しのたびに適用するので、変えても取り直さない。
  const catalogs = createLoadCache<Catalog>({
    ttlMs: options.ttlMs ?? MODEL_CACHE_TTL_MS,
    now: options.now,
  });
  // pi の effort はモデルごとの RPC で、一覧の出力からは取れない。
  const piEffortCache = createLoadCache<string[]>({
    ttlMs: options.ttlMs ?? MODEL_CACHE_TTL_MS,
    now: options.now,
  });

  const loadCatalog = async (
    agent: ChatAgentKind,
    directory: string,
    autoStart = true,
  ): Promise<Catalog> => {
    if (agent === "pi")
      return {
        models: parsePiModels(await piModels(directory)),
        efforts: (model) => piEffortsFor(model, directory),
      };
    if (agent === "agy") {
      const parsed = parseAgyModels(await agyModels(directory));
      return {
        models: parsed.map(({ model }) => model),
        efforts: (model) => findAgyModel(parsed, model).efforts,
      };
    }
    if (agent === "codex") {
      const available = await listCodexModels(codex, directory);
      return {
        models: available.map(({ provider, id }) => ({ provider, id })),
        efforts: (model) => {
          const selected = available.find((candidate) => modelKey(candidate) === modelKey(model));
          const values = selected?.supportedReasoningEfforts;
          if (!Array.isArray(values)) throw new Error("Codex effort is unavailable");
          return effortValues(values.map((value) => asRecord(value)?.reasoningEffort));
        },
      };
    }
    const query = new URLSearchParams({ "location[directory]": directory });
    const raw = await opencode(`/api/model?${query}`, 5_000, undefined, undefined, autoStart);
    const models = parseOpencodeModels(raw);
    // parseOpencodeModels が data の配列であることを確かめている。
    const data = (raw as { data: unknown[] }).data;
    return {
      models,
      efforts: (model) => {
        const selected = data
          .map(asRecord)
          .find(
            (candidate) =>
              candidate?.enabled === true &&
              candidate.providerID === model.provider &&
              candidate.id === model.id,
          );
        if (!Array.isArray(selected?.variants))
          throw new Error("OpenCode variants are unavailable");
        return effortValues(selected.variants.map((value: unknown) => asRecord(value)?.id));
      },
    };
  };

  const readCatalog = async (
    agent: ChatAgentKind,
    directory: string,
    { refresh }: ModelReadOptions = {},
  ): Promise<Catalog> => {
    if (agent === "claude") return claudeCatalog();
    return catalogs.get(await catalogKey(agent, directory), () => loadCatalog(agent, directory), {
      refresh,
    });
  };

  const catalogKey = async (agent: ChatAgentKind, directory: string) =>
    `${agent}\n${await cacheDirectory(directory)}`;

  const allowedOnly = (agent: ChatAgentKind, models: AgentModel[]): AgentModel[] => {
    const allowed = allowedModelsFor(options.allowlist?.() ?? {}, agent);
    return allowed === null ? models : models.filter((model) => isModelAllowed(allowed, model));
  };

  const piEffortsFor = async (
    model: AgentModel,
    directory: string,
    read?: ModelReadOptions,
  ): Promise<string[]> => {
    const key = `${await cacheDirectory(directory)}\n${modelKey(model)}`;
    return piEffortCache.get(key, () => piEfforts(directory, model), read);
  };

  const catalog: AgentModelsClient["catalog"] = async (agent, directory, read) =>
    (await readCatalog(agent, directory, read)).models;

  const list: AgentModelsClient["list"] = async (agent, directory, read) =>
    allowedOnly(agent, (await readCatalog(agent, directory, read)).models);

  const efforts: AgentModelsClient["efforts"] = async (agent, model, directory, read) => {
    // pi の effort は一覧の出力に含まれない。一覧を読まずにモデルごとに取る。
    if (agent === "pi") return piEffortsFor(model, directory, read);
    return (await readCatalog(agent, directory, read)).efforts(model);
  };

  return {
    list,
    catalog,
    efforts,
    async startArgs(agent, model, directory, effort = null, instructions) {
      // 一覧と段階を別々に読むと、CLI の出力を 2 回取ることになる（agy は各 2〜3 秒）。
      // 1 回読んだ一覧から、モデルの確認と段階の確認を済ませる。
      const read = await readCatalog(agent, directory);
      if (agent === "agy") {
        const selected = await read.efforts(model);
        if (effort === null && selected.length > 0)
          throw new Error("The selected model requires an effort");
        if (effort !== null && !selected.includes(effort))
          throw new Error("The selected effort is not available");
        return ["--model", joinAgyModelId(model.id, effort)];
      }
      if (
        !allowedOnly(agent, read.models).some(
          (candidate) => modelKey(candidate) === modelKey(model),
        )
      ) {
        throw new Error("The selected model is not available");
      }
      if (effort !== null && !(await read.efforts(model)).includes(effort))
        throw new Error("The selected effort is not available");
      if (agent === "claude")
        return ["--model", model.id, ...(effort === null ? [] : ["--effort", effort])];
      if (agent === "pi")
        return ["--model", modelKey(model), ...(effort === null ? [] : ["--thinking", effort])];
      if (agent === "codex") return codexModelArgs(model, effort);

      // OpenCode 2 の通常 TUI に --model は無い。新規セッションだけにモデルを指定し、
      // --session で開く。共有の既定設定や実行中のセッションには触れない。
      return createOpencodeSession(directory, { model, effort }, instructions);
    },
    async openCodeSession(directory, instructions) {
      const session = createOpencodeSession(directory, null, instructions);
      return instructions === undefined ? session.catch(() => []) : session;
    },
    async prewarm(directories) {
      const installed = options.installed?.();
      const agents = PREWARM_AGENTS.filter((agent) => installed === undefined || installed[agent]);
      const resolved = [...new Set(await Promise.all(directories.map(cacheDirectory)))];
      const jobs = resolved.flatMap((directory) => agents.map((agent) => ({ agent, directory })));
      // OpenCode のサービスは先読みで起こさない。service.json が残っていても止まっていることが
      // あるので、事前の確認ではなく、起動しない読みの失敗で飛ばす。この読みは通常の読みと
      // 取得中を共有しない（共有すると、通常の読みが起動を試みないまま失敗を引き継ぐ）。
      const worker = async () => {
        for (let job = jobs.shift(); job !== undefined; job = jobs.shift()) {
          const { agent, directory } = job;
          if (agent === "opencode") {
            await catalogs
              .warm(await catalogKey(agent, directory), () => loadCatalog(agent, directory, false))
              .catch(() => {});
          } else {
            await readCatalog(agent, directory).catch(() => {});
          }
        }
      };
      await Promise.all(Array.from({ length: PREWARM_CONCURRENCY }, worker));
    },
  };
}

function findAgyModel(models: AgyModel[], model: AgentModel): AgyModel {
  const found = models.find((candidate) => modelKey(candidate.model) === modelKey(model));
  if (found === undefined) throw new Error("The selected model is not available");
  return found;
}

function effortValues(values: unknown[]): string[] {
  if (!values.every(isAgentEffort)) throw new Error("Effort values are invalid");
  return [...new Set(values)];
}

async function listCodexModels(
  read: CodexReader,
  directory: string,
): Promise<(AgentModel & { supportedReasoningEfforts?: unknown })[]> {
  return read(directory, async (request) => {
    const raw = await request("config/read", { cwd: directory, includeLayers: false });
    const config = asRecord(asRecord(raw)?.config);
    if (config === null) throw new Error("Codex config is not available");
    const provider = config.model_provider ?? "openai";
    const models: (AgentModel & { supportedReasoningEfforts?: unknown })[] = [];
    let cursor: string | null = null;
    const seen = new Set<string>();
    for (let page = 0; page < 10; page += 1) {
      const result = asRecord(
        await request("model/list", {
          includeHidden: false,
          limit: 100,
          ...(cursor === null ? {} : { cursor }),
        }),
      );
      if (!Array.isArray(result?.data)) throw new Error("Codex model list is not available");
      for (const item of result.data) {
        const record = asRecord(item);
        const model = { provider, id: record?.model };
        if (record?.hidden !== true && isAgentModel(model))
          models.push({ ...model, supportedReasoningEfforts: record?.supportedReasoningEfforts });
      }
      cursor = nextCursor(result);
      if (cursor === null) return uniqueModels(models);
      if (seen.has(cursor)) throw new Error("Codex cursor did not advance");
      seen.add(cursor);
    }
    throw new Error("Codex model list is too large");
  });
}
