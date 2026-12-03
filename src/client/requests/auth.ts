import { client } from "../api";

export type LoginResult = "ok" | "wrong_pin" | "too_many_attempts" | "not_registered" | "failed";

// ログインの口はゲートの外にあるので、401 は PIN の誤りだけを指す。
export function loginOutcome(status: number): LoginResult {
  if (status >= 200 && status < 300) return "ok";
  if (status === 401) return "wrong_pin";
  if (status === 409) return "not_registered";
  if (status === 429) return "too_many_attempts";
  return "failed";
}

export async function login(pin: string): Promise<LoginResult> {
  try {
    const body = { pin };
    const response = await client.api.auth.login.$post({ json: body });
    return loginOutcome(response.status);
  } catch {
    return "failed";
  }
}

export type RegisterResult = "ok" | "already_registered" | "failed";

// 400（6 桁でない）は画面が先に弾くので、ここへ来るのは通信か保存の失敗として扱う。
export function registerOutcome(status: number): RegisterResult {
  if (status >= 200 && status < 300) return "ok";
  if (status === 409) return "already_registered";
  return "failed";
}

export async function register(pin: string): Promise<RegisterResult> {
  try {
    const body = { pin };
    const response = await client.api.auth.register.$post({ json: body });
    return registerOutcome(response.status);
  } catch {
    return "failed";
  }
}

export type Session = { authenticated: boolean; registered: boolean };

export async function readSession(signal: AbortSignal): Promise<Session> {
  const response = await client.api.auth.session.$get({}, { init: { signal } });
  if (!response.ok) throw new Error(`session: ${response.status}`);
  return await response.json();
}
