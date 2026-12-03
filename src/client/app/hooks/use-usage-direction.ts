import { useState } from "preact/hooks";
import { loadUsageDirection, saveUsageDirection, type UsageDirection } from "../../usage-direction";
import { storage } from "../../storage";

export function useUsageDirection(): {
  direction: UsageDirection;
  change: (next: UsageDirection) => void;
} {
  const [direction, setDirection] = useState<UsageDirection>(() => loadUsageDirection(storage()));

  const change = (next: UsageDirection) => {
    setDirection(next);
    saveUsageDirection(storage(), next);
  };

  return { direction, change };
}
