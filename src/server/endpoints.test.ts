import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type EndpointInput, OPENCODE_GO_URL } from "../shared/endpoints";
import { createEndpointsFiles, createEndpointsStore } from "./endpoints";

const KEY = "sk-example-plaintext-0001";

const INPUT: EndpointInput = {
  name: "テスト接続先",
  url: "https://api.example.com",
  models: [{ id: "deepseek-v4.1-flash", efforts: ["low", "high", "max"] }],
  key: KEY,
};

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function setup() {
  const root = mkdtempSync(join(tmpdir(), "hwc-endpoints-"));
  roots.push(root);
  const files = createEndpointsFiles(root);
  const open = () => createEndpointsStore(files);
  const saved = () => readFileSync(join(root, "endpoints.json"), "utf8");
  return { root, files, open, store: open(), saved };
}

type Saved = { url: string; key: { iv: string; data: string; tag: string } }[];

describe("接続先の保存", () => {
  test("保存ファイルに平文のキーも末尾も残さず、本人だけが読める権限で置く", () => {
    const { root, store, saved } = setup();

    expect(store.create(INPUT)).toBeNull();

    const secret = readFileSync(join(root, "endpoints.key"), "utf8");
    expect(saved()).not.toContain(KEY);
    expect(saved()).not.toContain(Buffer.from(KEY).toString("base64"));
    // 末尾を別の項目で持たない。
    const [record] = JSON.parse(saved()) as Record<string, object>[];
    expect(Object.keys(record!)).toEqual(["id", "name", "url", "models", "key"]);
    expect(Object.keys(record!.key!)).toEqual(["iv", "data", "tag"]);
    expect(Buffer.from(secret, "base64")).toHaveLength(32);
    expect(statSync(join(root, "endpoints.json")).mode & 0o777).toBe(0o600);
    expect(statSync(join(root, "endpoints.key")).mode & 0o777).toBe(0o600);
  });

  test("読み直しても同じキーを開け、画面には末尾だけを返す", () => {
    const { open, store } = setup();
    store.create(INPUT);

    expect(open().list()).toEqual([
      {
        id: expect.any(String),
        name: INPUT.name,
        url: INPUT.url,
        models: INPUT.models,
        keyHint: "…0001",
      },
    ]);
  });

  test("保存のたびに IV を変える", () => {
    const { store, saved } = setup();
    store.create(INPUT);
    const first = (JSON.parse(saved()) as Saved)[0]!;

    store.update(store.list()[0]!.id, { ...INPUT, key: null });
    const second = (JSON.parse(saved()) as Saved)[0]!;

    expect(second.key.iv).not.toBe(first.key.iv);
    expect(second.key.data).not.toBe(first.key.data);
    expect(store.list()[0]!.keyHint).toBe("…0001");
  });

  test.each([
    [
      "暗号文",
      (item: Saved[number]) => (item.key.data = Buffer.from("x".repeat(25)).toString("base64")),
    ],
    ["タグ", (item: Saved[number]) => (item.key.tag = item.key.tag.slice(0, 8))],
    ["URL", (item: Saved[number]) => (item.url = "https://other.example.com")],
  ])("保存ファイルの%sを書き換えると、キーは開けない", (_, tamper) => {
    const { files, open, store, saved } = setup();
    store.create(INPUT);
    const records = JSON.parse(saved()) as Saved;

    tamper(records[0]!);
    files.data.write(JSON.stringify(records));

    expect(open().list()[0]!.keyHint).toBeNull();
  });

  test("鍵ファイルを一時的に読めないときは、鍵を作り直さず保存を断る", () => {
    const { files } = setup();
    let unreadable = false;
    const store = createEndpointsStore({
      data: files.data,
      secret: {
        read: () => {
          if (unreadable) throw new Error("EIO");
          return files.secret.read();
        },
        write: files.secret.write,
      },
    });
    store.create(INPUT);
    const id = store.list()[0]!.id;
    const secret = files.secret.read();

    unreadable = true;
    expect(store.list()[0]!.keyHint).toBeNull();
    expect(() => store.update(id, { ...INPUT, key: null })).toThrow();
    expect(() => store.update(id, INPUT)).toThrow();
    expect(() => store.create({ ...INPUT, name: "もう 1 つ" })).toThrow();

    unreadable = false;
    expect(files.secret.read()).toBe(secret);
    expect(store.list()[0]!.keyHint).toBe("…0001");
  });

  test("鍵ファイルは、無いときだけ空として読み、ほかの失敗は投げる", () => {
    const { root, files } = setup();

    expect(files.secret.read()).toBeNull();
    mkdirSync(join(root, "endpoints.key"));
    expect(() => files.secret.read()).toThrow();
  });

  test("鍵ファイルが壊れたら開けず、キーを入れ直すと使えるようになる", () => {
    const { files, store } = setup();
    store.create(INPUT);
    const id = store.list()[0]!.id;
    files.secret.write("broken");

    expect(store.list()[0]!.keyHint).toBeNull();
    expect(store.update(id, { ...INPUT, key: null })).toBe("key_required");
    expect(store.update(id, INPUT)).toBeNull();
    expect(store.list()[0]!.keyHint).toBe("…0001");
  });
});

describe("接続先の追加・更新・削除", () => {
  test("追加にはキーが要る", () => {
    const { store } = setup();

    expect(store.create({ ...INPUT, key: null })).toBe("key_required");
    expect(store.list()).toEqual([]);
  });

  test("URL を変えるときは、キーの入れ直しが要る", () => {
    const { store } = setup();
    store.create(INPUT);
    const id = store.list()[0]!.id;
    const moved = { ...INPUT, url: "https://other.example.com", key: null };

    expect(store.update(id, moved)).toBe("key_required");
    expect(store.list()[0]!.url).toBe(INPUT.url);
    expect(store.update(id, { ...moved, key: "sk-example-plaintext-0002" })).toBeNull();
    expect(store.list()[0]).toMatchObject({ url: moved.url, keyHint: "…0002" });
  });

  test("名前は重複できない", () => {
    const { store } = setup();
    store.create(INPUT);

    expect(store.create({ ...INPUT, url: "https://other.example.com" })).toBe("duplicate_name");
  });

  test("OpenCode Go の接続先は 1 つだけ", () => {
    const { store } = setup();
    store.create({ ...INPUT, url: OPENCODE_GO_URL });

    expect(store.create({ ...INPUT, name: "もう 1 つ", url: `${OPENCODE_GO_URL}/openai` })).toBe(
      "duplicate_opencode_go",
    );
  });

  test("上限を超えて追加できない", () => {
    const { store } = setup();
    for (let index = 0; index < 10; index += 1) {
      expect(store.create({ ...INPUT, name: `接続先${index}` })).toBeNull();
    }

    expect(store.create({ ...INPUT, name: "11 個目" })).toBe("too_many");
  });

  test("削除すると保存ファイルから消え、無い id は断る", () => {
    const { store, saved } = setup();
    store.create(INPUT);
    const id = store.list()[0]!.id;

    expect(store.remove(id)).toBeNull();
    expect(JSON.parse(saved())).toEqual([]);
    expect(store.remove(id)).toBe("not_found");
    expect(store.update(id, INPUT)).toBe("not_found");
  });
});
