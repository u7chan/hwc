import type { ComponentChildren } from "preact";
import { useEffect, useState } from "preact/hooks";
import { login, readSession, register, type LoginResult } from "./requests/auth";

type Gate =
  | { kind: "checking" }
  | { kind: "register" }
  | { kind: "locked"; notice: string | null }
  | { kind: "open" };

const LOGIN_FAILURE_TEXT: Record<Exclude<LoginResult, "ok" | "not_registered">, string> = {
  wrong_pin: "PIN が違います。",
  too_many_attempts: "続けて試せません。1 秒ほど置いて、もう一度押してください。",
  failed: "サーバーに接続できませんでした。もう一度試してください。",
};

const MISMATCH_TEXT = "確認の PIN が一致しません。";
const REGISTER_FAILURE_TEXT = "登録できませんでした。もう一度試してください。";
const TAKEN_TEXT = "別の端末が先に PIN を登録していました。その PIN を入れてください。";

// 開くのはセッションの有無で決まる。サーバー状態の正は BFF なので、Cookie の中身は見ない。
// 開いたあとに作り直すと、状態の取得と SSE が Cookie の付いた状態で始まる。
export function AuthGate(props: { children: ComponentChildren }) {
  const [gate, setGate] = useState<Gate>({ kind: "checking" });

  useEffect(() => {
    const controller = new AbortController();
    readSession(controller.signal).then(
      (session) => {
        if (session.authenticated) setGate({ kind: "open" });
        else if (session.registered) setGate({ kind: "locked", notice: null });
        else setGate({ kind: "register" });
      },
      () => {
        // 読めなければ入力欄を出す。送れば接続できないことが文言で分かる。
        if (!controller.signal.aborted) setGate({ kind: "locked", notice: null });
      },
    );
    return () => controller.abort();
  }, []);

  if (gate.kind === "checking") return null;
  if (gate.kind === "open") return <>{props.children}</>;
  if (gate.kind === "register") {
    return (
      <RegisterForm
        onRegistered={() => setGate({ kind: "open" })}
        onTaken={() => setGate({ kind: "locked", notice: TAKEN_TEXT })}
      />
    );
  }
  return (
    <PinForm
      notice={gate.notice}
      onSignedIn={() => setGate({ kind: "open" })}
      onNotRegistered={() => setGate({ kind: "register" })}
    />
  );
}

function PinInput(props: {
  label: string;
  value: string;
  onChange: (digits: string) => void;
  busy: boolean;
  autocomplete: string;
  autofocus?: boolean;
}) {
  return (
    <input
      type="password"
      class="hwc-setting-input hwc-pin-input"
      inputmode="numeric"
      pattern="[0-9]*"
      maxlength={6}
      autocomplete={props.autocomplete}
      aria-label={props.label}
      placeholder={props.label}
      value={props.value}
      // disabled にするとフォーカスが外れ、スマホではキーボードが閉じて打ち直せない。
      readonly={props.busy}
      autofocus={props.autofocus}
      onInput={(event) => {
        const digits = event.currentTarget.value.replace(/\D/g, "");
        // 入力欄にも返す。digits が前の値と同じだと再描画されず、足した文字が欄に残って
        // 次の桁が入らなくなる。
        event.currentTarget.value = digits;
        props.onChange(digits);
      }}
    />
  );
}

function PinForm(props: {
  notice: string | null;
  onSignedIn: () => void;
  onNotRegistered: () => void;
}) {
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
    if (result === "not_registered") {
      props.onNotRegistered();
      return;
    }
    setMessage(LOGIN_FAILURE_TEXT[result]);
    if (result === "wrong_pin") setPin("");
    setBusy(false);
  };

  const shown = message ?? props.notice;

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
        <PinInput
          label="PIN（6 桁）"
          value={pin}
          onChange={setPin}
          busy={busy}
          autocomplete="current-password"
          autofocus
        />
        {shown === null ? null : (
          <p class="hwc-setting-result" data-ok="false" role="alert">
            {shown}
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

function RegisterForm(props: { onRegistered: () => void; onTaken: () => void }) {
  const [pin, setPin] = useState("");
  const [again, setAgain] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const ready = pin.length === 6 && again.length === 6;

  const submit = async () => {
    if (busy || !ready) return;
    if (pin !== again) {
      setMessage(MISMATCH_TEXT);
      setAgain("");
      return;
    }
    setBusy(true);
    const result = await register(pin);
    if (result === "ok") {
      props.onRegistered();
      return;
    }
    if (result === "already_registered") {
      props.onTaken();
      return;
    }
    setMessage(REGISTER_FAILURE_TEXT);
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
        <p class="hwc-setting-result hwc-pin-note">
          6 桁の PIN を決めてください。Cookie が切れたときに入れます。
        </p>
        <PinInput
          label="PIN（6 桁）"
          value={pin}
          onChange={setPin}
          busy={busy}
          autocomplete="off"
          autofocus
        />
        <PinInput
          label="PIN（もう一度）"
          value={again}
          onChange={setAgain}
          busy={busy}
          autocomplete="off"
        />
        {message === null ? null : (
          <p class="hwc-setting-result" data-ok="false" role="alert">
            {message}
          </p>
        )}
        <button
          type="submit"
          class="hwc-setting-button hwc-setting-primary"
          disabled={busy || !ready}
        >
          登録して開く
        </button>
      </form>
    </main>
  );
}
