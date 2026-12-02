import { createHmac, randomBytes, randomInt, timingSafeEqual } from "node:crypto";
import { join } from "node:path";
import { createStateFile, type StateFile } from "./state-file";

export const SESSION_COOKIE = "hwc_session";
export const SESSION_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;
export const MIN_LOGIN_INTERVAL_MS = 1_000;

const PIN_PATTERN = /^\d{6}$/;

export type AuthFile = StateFile;

export function authPath(root: string): string {
  return join(root, "auth.json");
}

export function createAuthFile(root: string): AuthFile {
  return createStateFile(authPath(root), { mode: 0o600 });
}

export type LoginResult =
  | { ok: true; cookie: string }
  | { ok: false; reason: "wrong_pin" | "too_fast" };

export type Auth = {
  // 起動で PIN を作ったときだけ入る。ログに出す側が受け取る。
  generatedPin: string | null;
  login: (pin: string) => LoginResult;
  isAuthenticated: (cookie: string | undefined) => boolean;
};

type Credentials = { pin: string; secret: string };

export function createAuth(options: {
  file: AuthFile;
  now?: () => number;
  log?: (line: string) => void;
}): Auth {
  const { file, now = Date.now, log = console.log } = options;

  const stored = parseCredentials(file.read());
  // 書けないときは throw して起動を止める。PIN を保存できないまま、認証なしや
  // 再起動で変わる PIN で動かさない。
  const credentials = stored ?? generateCredentials();
  if (stored === null) file.write(JSON.stringify(credentials));

  const sign = (expires: string) =>
    createHmac("sha256", credentials.secret).update(expires).digest("hex");

  // 総当たりを遅らせるだけの下限。ロックも失敗回数も持たない。端末ごとには分けない。
  // WSL2 のポート転送越しでは送信元がどの端末も同じに見え得るため。
  let lastAttemptAt: number | null = null;

  return {
    generatedPin: stored === null ? credentials.pin : null,
    login: (pin) => {
      const at = now();
      if (lastAttemptAt !== null && at - lastAttemptAt < MIN_LOGIN_INTERVAL_MS) {
        // 遮断した試行は記録しない。総当たりでは毎秒大量に来てログが埋まる。
        return { ok: false, reason: "too_fast" };
      }
      lastAttemptAt = at;
      const stamp = new Date(at).toISOString();
      if (!safeEqual(pin, credentials.pin)) {
        log(`auth: login failed at ${stamp}`);
        return { ok: false, reason: "wrong_pin" };
      }
      log(`auth: login ok at ${stamp}`);
      const expires = String(at + SESSION_MAX_AGE_MS);
      return { ok: true, cookie: `${expires}.${sign(expires)}` };
    },
    isAuthenticated: (cookie) => {
      if (cookie === undefined) return false;
      const parts = cookie.split(".");
      const [expires, signature] = parts;
      if (parts.length !== 2 || expires === undefined || signature === undefined) return false;
      if (!/^\d+$/.test(expires) || Number(expires) <= now()) return false;
      return safeEqual(signature, sign(expires));
    },
  };
}

function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

function generateCredentials(): Credentials {
  return {
    pin: String(randomInt(0, 1_000_000)).padStart(6, "0"),
    secret: randomBytes(32).toString("hex"),
  };
}

// 壊れた・形の違うファイルは無いものとして作り直す。PIN も Cookie の鍵も入れ替わる。
// PIN はハッシュにしない。6 桁は読み出されたら即割れ、読み出せる相手はそもそも
// ファイルを読める。ハッシュにすると、忘れたときにファイルから思い出せなくなる。
function parseCredentials(raw: string | null): Credentials | null {
  if (raw === null) return null;
  try {
    const value: unknown = JSON.parse(raw);
    if (typeof value !== "object" || value === null) return null;
    const { pin, secret } = value as { pin?: unknown; secret?: unknown };
    if (typeof pin !== "string" || !PIN_PATTERN.test(pin)) return null;
    if (typeof secret !== "string" || secret === "") return null;
    return { pin, secret };
  } catch {
    return null;
  }
}
