import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  apiKeyHint,
  type Endpoint,
  type EndpointInput,
  type EndpointView,
  isOpencodeGoUrl,
  MAX_ENDPOINTS,
  parseEndpoint,
} from "../shared/endpoints";
import { createJsonStore, createStateFile, type StateFile } from "./state-file";

// 接続先の保存。キーは AES-256-GCM で暗号化し、復号の鍵は別のファイルに置く
// （docs/adr/model-endpoints.md）。

const CIPHER = "aes-256-gcm";
const SECRET_BYTES = 32;
const IV_BYTES = 12;
const TAG_BYTES = 16;

type SealedKey = { iv: string; data: string; tag: string };
type StoredEndpoint = Endpoint & { key: SealedKey };

export type EndpointsFiles = { data: StateFile; secret: StateFile };

// createStateFile の read はどの失敗も「無い」にする。鍵をそう扱うと、一時的に読めないだけで新しい鍵が
// 古い鍵を上書きし、保存済みのキーが二度と開けなくなる。
function createSecretFile(path: string): StateFile {
  return {
    ...createStateFile(path, { mode: 0o600 }),
    read: () => {
      try {
        return readFileSync(path, "utf8");
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
        throw error;
      }
    },
  };
}

export function createEndpointsFiles(root: string): EndpointsFiles {
  return {
    data: createStateFile(join(root, "endpoints.json"), { mode: 0o600 }),
    secret: createSecretFile(join(root, "endpoints.key")),
  };
}

export type EndpointWriteError =
  | "not_found"
  | "key_required"
  | "duplicate_name"
  | "duplicate_opencode_go"
  | "too_many";

const readSecretKey = (file: StateFile): Buffer | null => {
  const raw = file.read();
  if (raw === null) return null;
  const secret = Buffer.from(raw.trim(), "base64");
  return secret.length === SECRET_BYTES ? secret : null;
};

// 起動した Claude のキー取り出し役が呼ぶ。何も書かない。URL も一致を求めるので、接続先の URL が
// 変わった後に、古い起動設定のペインへ新しいキーを渡さない。
export function readEndpointKey(files: EndpointsFiles, id: string, url: string): string | null {
  const stored = createJsonStore<StoredEndpoint[]>(files.data, [], parseStored).get();
  const endpoint = stored.find((item) => item.id === id && item.url === url);
  if (endpoint === undefined) return null;
  const secret = readSecretKey(files.secret);
  return secret === null ? null : unseal(secret, endpoint);
}

// 書き込めなかったときは投げる。
export type EndpointsStore = {
  list: () => EndpointView[];
  create: (input: EndpointInput) => EndpointWriteError | null;
  update: (id: string, input: EndpointInput) => EndpointWriteError | null;
  remove: (id: string) => EndpointWriteError | null;
};

// URL も認証の対象にする。保存ファイルの URL だけを書き換えても、キーは別の宛先へ出ない。
function boundTo(endpoint: Endpoint): Buffer {
  return Buffer.from(`${endpoint.id}\n${endpoint.url}`);
}

function seal(secret: Buffer, endpoint: Endpoint, key: string): SealedKey {
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv(CIPHER, secret, iv);
  cipher.setAAD(boundTo(endpoint));
  const data = Buffer.concat([cipher.update(key, "utf8"), cipher.final()]);
  return {
    iv: iv.toString("base64"),
    data: data.toString("base64"),
    tag: cipher.getAuthTag().toString("base64"),
  };
}

function unseal(secret: Buffer, { key, ...endpoint }: StoredEndpoint): string | null {
  try {
    // タグの長さを固定しないと、切り詰めたタグも通る。
    const decipher = createDecipheriv(CIPHER, secret, Buffer.from(key.iv, "base64"), {
      authTagLength: TAG_BYTES,
    });
    decipher.setAAD(boundTo(endpoint));
    decipher.setAuthTag(Buffer.from(key.tag, "base64"));
    const data = Buffer.from(key.data, "base64");
    return Buffer.concat([decipher.update(data), decipher.final()]).toString("utf8");
  } catch {
    return null;
  }
}

function parseSealedKey(value: unknown): SealedKey | null {
  if (typeof value !== "object" || value === null) return null;
  const { iv, data, tag } = value as { iv?: unknown; data?: unknown; tag?: unknown };
  if (typeof iv !== "string" || typeof data !== "string" || typeof tag !== "string") return null;
  return { iv, data, tag };
}

function parseStored(value: unknown): StoredEndpoint[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item: unknown) => {
    const endpoint = parseEndpoint(item);
    if (endpoint === null) return [];
    const key = parseSealedKey((item as { key?: unknown }).key);
    return key === null ? [] : [{ ...endpoint, key }];
  });
}

export function createEndpointsStore(files: EndpointsFiles): EndpointsStore {
  const stored = createJsonStore<StoredEndpoint[]>(files.data, [], parseStored);

  const readSecret = (): Buffer | null => readSecretKey(files.secret);

  // 鍵ファイルが壊れていれば、保存済みのキーはどれも開けないので作り直す。
  const ensureSecret = (): Buffer => {
    const current = readSecret();
    if (current !== null) return current;
    const secret = randomBytes(SECRET_BYTES);
    files.secret.write(secret.toString("base64"));
    return secret;
  };

  const reveal = (endpoint: StoredEndpoint): string | null => {
    const secret = readSecret();
    return secret === null ? null : unseal(secret, endpoint);
  };

  // 一覧は、鍵を読めなくても出す。
  const hintOf = (endpoint: StoredEndpoint): string | null => {
    try {
      const key = reveal(endpoint);
      return key === null ? null : apiKeyHint(key);
    } catch {
      return null;
    }
  };

  const conflict = (input: EndpointInput, id: string | null): EndpointWriteError | null => {
    const others = stored.get().filter((endpoint) => endpoint.id !== id);
    if (others.some((endpoint) => endpoint.name === input.name)) return "duplicate_name";
    if (isOpencodeGoUrl(input.url) && others.some((endpoint) => isOpencodeGoUrl(endpoint.url))) {
      return "duplicate_opencode_go";
    }
    return null;
  };

  const sealed = (id: string, input: EndpointInput, key: string): StoredEndpoint => {
    const endpoint = { id, name: input.name, url: input.url, models: input.models };
    return { ...endpoint, key: seal(ensureSecret(), endpoint, key) };
  };

  return {
    list: () =>
      stored.get().map((item) => {
        const { key: _, ...endpoint } = item;
        return { ...endpoint, keyHint: hintOf(item) };
      }),
    create: (input) => {
      if (stored.get().length >= MAX_ENDPOINTS) return "too_many";
      if (input.key === null) return "key_required";
      const failed = conflict(input, null);
      if (failed !== null) return failed;
      stored.save([...stored.get(), sealed(randomBytes(8).toString("hex"), input, input.key)]);
      return null;
    },
    update: (id, input) => {
      const current = stored.get().find((endpoint) => endpoint.id === id);
      if (current === undefined) return "not_found";
      const failed = conflict(input, id);
      if (failed !== null) return failed;
      // URL が変われば、保存済みのキーは別の宛先へ送られる。入れ直してもらう。
      const key = input.key ?? (input.url === current.url ? reveal(current) : null);
      if (key === null) return "key_required";
      const next = sealed(id, input, key);
      stored.save(stored.get().map((endpoint) => (endpoint.id === id ? next : endpoint)));
      return null;
    },
    remove: (id) => {
      const rest = stored.get().filter((endpoint) => endpoint.id !== id);
      if (rest.length === stored.get().length) return "not_found";
      stored.save(rest);
      return null;
    },
  };
}
