import { useEffect, useState } from "preact/hooks";
import type { NewSessionReset } from "../../chat";

const NEW_SESSION_TIMEOUT_MS = 60_000;

// /new の待ち。反映されるまで新しい会話として描き、TUI の成否が返らないので一定時間で諦める。
export function useSessionReset(): {
  sessionReset: NewSessionReset | null;
  setSessionReset: (next: NewSessionReset | null) => void;
} {
  const [sessionReset, setSessionReset] = useState<NewSessionReset | null>(null);

  useEffect(() => {
    if (sessionReset === null) return;
    const timer = window.setTimeout(
      () => setSessionReset(null),
      Math.max(0, sessionReset.at + NEW_SESSION_TIMEOUT_MS - Date.now()),
    );
    return () => window.clearTimeout(timer);
  }, [sessionReset]);

  return { sessionReset, setSessionReset };
}
