import { client } from "../api";

export type LoginResult = "ok" | "wrong_pin" | "too_many_attempts" | "failed";

// ログインの口はゲートの外にあるので、401 は PIN の誤りだけを指す。
export function loginOutcome(status: number): LoginResult {
  if (status >= 200 && status < 300) return "ok";
  if (status === 401) return "wrong_pin";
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

export async function readSession(signal: AbortSignal): Promise<boolean> {
  const response = await client.api.auth.session.$get({}, { init: { signal } });
  if (!response.ok) throw new Error(`session: ${response.status}`);
  return (await response.json()).authenticated;
}
