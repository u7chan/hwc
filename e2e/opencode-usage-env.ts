import { Database } from "bun:sqlite";
import { mkdir } from "node:fs/promises";
import { join, sep } from "node:path";
import { E2E_OPENCODE_GO_KEY } from "./fixtures/scenario";

// E2E が本物のキーを本物の URL へ送らないための、起動側の防御。BFF の読み出しの規則には頼らず、
// 取得先が架空サービス（127.0.0.1 の http）で、キーが架空の値だけの opencode.db を指すと確かめられた
// ときだけ、BFF に渡す環境変数を返す。確かめられなければ throw し、呼び出し側は BFF を import しない。
export async function opencodeUsageEnv(source: {
  root: string;
  url: string | undefined;
  dbPath: string | undefined;
}): Promise<Record<"HWC_OPENCODE_USAGE_URL" | "HWC_OPENCODE_DB" | "XDG_DATA_HOME", string>> {
  const { root, url, dbPath } = source;
  if (url === undefined || dbPath === undefined) {
    throw new Error("the fake OpenCode Go usage url and database are both required");
  }
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error("the fake OpenCode Go usage url is invalid");
  }
  if (parsed.protocol !== "http:" || parsed.hostname !== "127.0.0.1") {
    throw new Error("the fake OpenCode Go usage url is not on 127.0.0.1 over http");
  }
  if (!dbPath.startsWith(`${root}${sep}`)) {
    throw new Error("the fake OpenCode database is outside the fixture root");
  }
  // 本物のキーが 1 つでも混ざっていれば拒否するので、行は active や integration で絞らず全部見る。
  let keys: unknown[];
  try {
    const db = new Database(dbPath, { readonly: true });
    try {
      keys = db
        .query<{ value: string }, []>("select value from credential")
        .all()
        .map((row) => (JSON.parse(row.value) as Record<string, unknown>).key);
    } finally {
      db.close();
    }
  } catch {
    throw new Error("the fake OpenCode database cannot be read");
  }
  if (keys.length === 0 || keys.some((key) => key !== E2E_OPENCODE_GO_KEY)) {
    throw new Error("the fake OpenCode database does not hold only the fixture key");
  }
  // 差し替えを忘れた reader が既定の場所を見ても、キーが無いように、空のディレクトリへ向ける。
  const dataHome = join(root, "xdg-data");
  await mkdir(dataHome, { recursive: true });
  return {
    HWC_OPENCODE_USAGE_URL: url,
    HWC_OPENCODE_DB: dbPath,
    XDG_DATA_HOME: dataHome,
  };
}
