import type { ComponentChildren } from "preact";
import { useEffect, useState } from "preact/hooks";
import { login, readSession, type LoginResult } from "./requests/auth";

type Gate = "checking" | "locked" | "open";

const FAILURE_TEXT: Record<Exclude<LoginResult, "ok">, string> = {
  wrong_pin: "PIN が違います。",
  too_many_attempts: "続けて試せません。1 秒ほど置いて、もう一度押してください。",
  failed: "サーバーに接続できませんでした。もう一度試してください。",
};

// 開くのはセッションの有無で決まる。サーバー状態の正は BFF なので、Cookie の中身は見ない。
// 開いたあとに作り直すと、状態の取得と SSE が Cookie の付いた状態で始まる。
export function AuthGate(props: { children: ComponentChildren }) {
  const [gate, setGate] = useState<Gate>("checking");

  useEffect(() => {
    const controller = new AbortController();
    readSession(controller.signal).then(
      (authenticated) => setGate(authenticated ? "open" : "locked"),
      () => {
        // 読めなければ入力欄を出す。送れば接続できないことが文言で分かる。
        if (!controller.signal.aborted) setGate("locked");
      },
    );
    return () => controller.abort();
  }, []);

  if (gate === "checking") return null;
  if (gate === "open") return <>{props.children}</>;
  return <PinForm onSignedIn={() => setGate("open")} />;
}

function PinForm(props: { onSignedIn: () => void }) {
  const [pin, setPin] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const submit = async () => {
    if (busy || pin.length !== 6) return;
    setBusy(true);
    const result = await login(pin);
    if (result === "ok") {
      props.onSignedIn();
      return;
    }
    setMessage(FAILURE_TEXT[result]);
    if (result === "wrong_pin") setPin("");
    setBusy(false);
  };

  return (
    <main class="hwc-pin">
      <form
        class="hwc-setting-form hwc-pin-form"
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <h1 class="hwc-pin-title">hwc</h1>
        <input
          type="password"
          class="hwc-setting-input hwc-pin-input"
          inputmode="numeric"
          pattern="[0-9]*"
          maxlength={6}
          autocomplete="current-password"
          aria-label="PIN（6 桁）"
          placeholder="PIN（6 桁）"
          value={pin}
          // disabled にするとフォーカスが外れ、スマホではキーボードが閉じて打ち直せない。
          readonly={busy}
          autofocus
          onInput={(event) => {
            const digits = event.currentTarget.value.replace(/\D/g, "");
            // 入力欄にも返す。digits が前の値と同じだと再描画されず、足した文字が欄に残って
            // 次の桁が入らなくなる。
            event.currentTarget.value = digits;
            setPin(digits);
          }}
        />
        {message === null ? null : (
          <p class="hwc-setting-result" data-ok="false" role="alert">
            {message}
          </p>
        )}
        <button
          type="submit"
          class="hwc-setting-button hwc-setting-primary"
          disabled={busy || pin.length !== 6}
        >
          開く
        </button>
      </form>
    </main>
  );
}
