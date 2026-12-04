import { mkdir, readFile } from "node:fs/promises";
import { join, sep } from "node:path";
import { E2E_OPENCODE_GO_KEY } from "./fixtures/scenario";

// E2E が本物のキーを本物の URL へ送らないための、起動側の防御。BFF の読み出しの規則には頼らず、
// 取得先が架空サービス（127.0.0.1 の http）で、キーが架空の値だけの auth.json を指すと確かめられた
// ときだけ、BFF に渡す環境変数を返す。確かめられなければ throw し、呼び出し側は BFF を import しない。
export async function opencodeUsageEnv(source: {
  root: string;
  url: string | undefined;
  authPath: string | undefined;
}): Promise<Record<"HWC_OPENCODE_USAGE_URL" | "HWC_OPENCODE_AUTH" | "XDG_DATA_HOME", string>> {
  const { root, url, authPath } = source;
  if (url === undefined || authPath === undefined) {
    throw new Error("the fake OpenCode Go usage url and auth file are both required");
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
  if (!authPath.startsWith(`${root}${sep}`)) {
    throw new Error("the fake OpenCode auth file is outside the fixture root");
  }
  let key: unknown;
  try {
    key = (JSON.parse(await readFile(authPath, "utf8")) as Record<string, any>)["opencode-go"]?.key;
  } catch {
    throw new Error("the fake OpenCode auth file cannot be read");
  }
  if (key !== E2E_OPENCODE_GO_KEY) {
    throw new Error("the fake OpenCode auth file does not hold the fixture key");
  }
  // 差し替えを忘れた reader が既定の場所を見ても、キーが無いように、空のディレクトリへ向ける。
  const dataHome = join(root, "xdg-data");
  await mkdir(dataHome, { recursive: true });
  return {
    HWC_OPENCODE_USAGE_URL: url,
    HWC_OPENCODE_AUTH: authPath,
    XDG_DATA_HOME: dataHome,
  };
}
