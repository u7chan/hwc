import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { lstatSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { createStateFileOnce } from "./state-file";

export const SESSION_COOKIE = "hwc_session";
export const SESSION_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;
const MIN_LOGIN_INTERVAL_MS = 1_000;

const PIN_PATTERN = /^\d{6}$/;

export type AuthFile = {
  path: string;
  read: () => string | null;
  // 無いときだけ作る。既にあれば作らず false を返す。既存を置き換えない。
  create: (raw: string) => boolean;
};

export function authPath(root: string): string {
  return join(root, "auth.json");
}

export function createAuthFile(root: string): AuthFile {
  const path = authPath(root);
  return {
    path,
    // null にするのは「無い」だけ。読めないファイルを未登録として扱うと、登録で PIN と署名鍵が
    // 上書きされる。リンク切れも readFileSync では ENOENT になるので、名前が残っていないか見る。
    read: () => {
      try {
        return readFileSync(path, "utf8");
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      }
      try {
        lstatSync(path);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
        throw error;
      }
      throw new Error(
        `auth: ${path} is a link to a file that does not exist. Fix the link, or delete it and restart to register a new PIN`,
      );
    },
    create: (raw) => createStateFileOnce(path, raw, 0o600),
  };
}

export type LoginResult =
  | { ok: true; cookie: string }
  | { ok: false; reason: "wrong_pin" | "too_fast" | "not_registered" };

export type RegisterResult =
  | { ok: true; cookie: string }
  | { ok: false; reason: "already_registered" | "invalid_pin" };

// isActive は呼ぶたびに期限を見直す。接続し続ける SSE が、期限が来たところで閉じるために使う。
export type Session = { isActive: () => boolean };

export type Auth = {
  // PIN が決まっているか。ファイルが無い間は false。
  registered: () => boolean;
  // 未登録のときだけ PIN を決める。決めた端末はそのままログインした扱いで Cookie を返す。
  register: (pin: string) => RegisterResult;
  login: (pin: string) => LoginResult;
  // 署名と期限が有効な Cookie のときだけ返す。
  session: (cookie: string | undefined) => Session | null;
};

type Credentials = { pin: string; secret: string };

export function createAuth(options: {
  file: AuthFile;
  // Cookie の期限とログの時刻。壁時計。
  now?: () => number;
  // 試行の間隔。壁時計は補正で跳ぶので、間隔の判定には使わない。
  monotonic?: () => number;
  log?: (line: string) => void;
}): Auth {
  const { file, now = Date.now, monotonic = () => performance.now(), log = console.log } = options;

  // 無いときだけ未登録。あるのに読めない・形が違うときは、未登録にせず止める。未登録にすると、
  // 最初に開いた端末が手で直せるはずの PIN と署名鍵を上書きできる。
  const raw = file.read();
  let credentials = raw === null ? null : parseCredentials(raw);
  if (raw !== null && credentials === null) {
    throw new Error(
      `auth: ${file.path} is not credentials JSON ({"pin":"<6 digits>","secret":"<text>"}). Fix it, or delete it and restart to register a new PIN`,
    );
  }

  const sign = (secret: string, expires: string) =>
    createHmac("sha256", secret).update(expires).digest("hex");
  const issue = (secret: string, at: number) => {
    const expires = String(at + SESSION_MAX_AGE_MS);
    return `${expires}.${sign(secret, expires)}`;
  };

  // 総当たりを遅らせるだけの下限。ロックも失敗回数も持たない。端末ごとには分けない。
  // WSL2 のポート転送越しでは送信元がどの端末も同じに見え得るため。
  let lastAttemptAt: number | null = null;

  return {
    registered: () => credentials !== null,
    register: (pin) => {
      // 同期で判定して書くので、同時に来ても決められるのは最初の 1 件だけ。
      if (credentials !== null) return { ok: false, reason: "already_registered" };
      if (!PIN_PATTERN.test(pin)) return { ok: false, reason: "invalid_pin" };
      const next = { pin, secret: randomBytes(32).toString("hex") };
      // 書けなければ throw する。保存できない PIN を登録済みにすると、再起動で消える。
      if (!file.create(JSON.stringify(next))) {
        // 起動のあとに、別の者が先に作っていた。上書きせず、あるものを採って断る。読めなければ
        // 止める。壊れたものを置き換えると、手で直せるはずの PIN と署名鍵を失う。
        const existing = parseCredentials(file.read() ?? "");
        if (existing === null) {
          throw new Error(
            `auth: ${file.path} appeared after the start and is not credentials JSON. Fix it, or delete it and restart to register a new PIN`,
          );
        }
        credentials = existing;
        log(`auth: ${file.path} appeared after the start; keeping it`);
        return { ok: false, reason: "already_registered" };
      }
      credentials = next;
      const at = now();
      log(`auth: pin registered at ${new Date(at).toISOString()}`);
      return { ok: true, cookie: issue(next.secret, at) };
    },
    login: (pin) => {
      if (credentials === null) return { ok: false, reason: "not_registered" };
      const tick = monotonic();
      if (lastAttemptAt !== null && tick - lastAttemptAt < MIN_LOGIN_INTERVAL_MS) {
        // 遮断した試行は記録しない。総当たりでは毎秒大量に来てログが埋まる。
        return { ok: false, reason: "too_fast" };
      }
      lastAttemptAt = tick;
      const at = now();
      const stamp = new Date(at).toISOString();
      if (!safeEqual(pin, credentials.pin)) {
        log(`auth: login failed at ${stamp}`);
        return { ok: false, reason: "wrong_pin" };
      }
      log(`auth: login ok at ${stamp}`);
      return { ok: true, cookie: issue(credentials.secret, at) };
    },
    session: (cookie) => {
      if (credentials === null || cookie === undefined) return null;
      const parts = cookie.split(".");
      const [expires, signature] = parts;
      if (parts.length !== 2 || expires === undefined || signature === undefined) return null;
      if (!/^\d+$/.test(expires) || !safeEqual(signature, sign(credentials.secret, expires))) {
        return null;
      }
      const expiresAt = Number(expires);
      if (expiresAt <= now()) return null;
      return { isActive: () => expiresAt > now() };
    },
  };
}

function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

// PIN はハッシュにしない。6 桁は読み出されたら即割れ、読み出せる相手はそもそも
// ファイルを読める。ハッシュにすると、忘れたときにファイルから思い出せなくなる。
function parseCredentials(raw: string): Credentials | null {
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
