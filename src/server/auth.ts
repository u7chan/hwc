import { createHmac, randomBytes, randomInt, timingSafeEqual } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createStateFile } from "./state-file";

export const SESSION_COOKIE = "hwc_session";
export const SESSION_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;
const MIN_LOGIN_INTERVAL_MS = 1_000;

const PIN_PATTERN = /^\d{6}$/;

export type AuthFile = {
  path: string;
  read: () => string | null;
  write: (raw: string) => void;
};

export function authPath(root: string): string {
  return join(root, "auth.json");
}

export function createAuthFile(root: string): AuthFile {
  const path = authPath(root);
  const file = createStateFile(path, { mode: 0o600 });
  return {
    path,
    // createStateFile は読めない理由を問わず null を返す。ここで null にするのは「無い」
    // だけ。読めないファイルを無いものとして作り直すと、PIN と署名鍵が無断で入れ替わる。
    read: () => {
      try {
        return readFileSync(path, "utf8");
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
        throw error;
      }
    },
    write: file.write,
  };
}

export type LoginResult =
  | { ok: true; cookie: string }
  | { ok: false; reason: "wrong_pin" | "too_fast" };

// isActive は呼ぶたびに期限を見直す。接続し続ける SSE が、期限が来たところで閉じるために使う。
export type Session = { isActive: () => boolean };

export type Auth = {
  // 起動で PIN を作ったときだけ入る。ログに出す側が受け取る。
  generatedPin: string | null;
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

  // 無いときだけ作る。あるのに読めない・形が違うときは、上書きせずに止める。書けない
  // ときも throw して止める。PIN を保存できないまま、認証なしや再起動で変わる PIN で動かさない。
  const raw = file.read();
  const stored = raw === null ? null : parseCredentials(raw);
  if (raw !== null && stored === null) {
    throw new Error(
      `auth: ${file.path} is not credentials JSON ({"pin":"<6 digits>","secret":"<text>"}). Fix it, or delete it and restart to create new ones`,
    );
  }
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
      const expires = String(at + SESSION_MAX_AGE_MS);
      return { ok: true, cookie: `${expires}.${sign(expires)}` };
    },
    session: (cookie) => {
      if (cookie === undefined) return null;
      const parts = cookie.split(".");
      const [expires, signature] = parts;
      if (parts.length !== 2 || expires === undefined || signature === undefined) return null;
      if (!/^\d+$/.test(expires) || !safeEqual(signature, sign(expires))) return null;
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

function generateCredentials(): Credentials {
  return {
    pin: String(randomInt(0, 1_000_000)).padStart(6, "0"),
    secret: randomBytes(32).toString("hex"),
  };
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
