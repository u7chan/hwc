export type LoadCache<T> = {
  // refresh を立てると、保持している値を無視して取り直し、失敗は呼び出し元へ返す。
  get: (key: string, load: () => Promise<T>, options?: { refresh?: boolean }) => Promise<T>;
  // 値も取得中の読みも無いときだけ読み、成功した値を残す。読みは取得中として登録しないので、
  // 同じキーの get は先読みの成否を引き継がない。失敗は呼び出し元へ返す。
  warm: (key: string, load: () => Promise<T>) => Promise<void>;
};

// 値だけをメモリに持つ。失敗は保持せず、同じキーの取得は 1 つにまとめる。TTL を過ぎた値は
// 即座に返し、裏で取り直す（失敗なら古い値を残す）。取得を待たせるのは、値が無いときと
// refresh のときだけ。
export function createLoadCache<T>(options: { ttlMs: number; now?: () => number }): LoadCache<T> {
  const now = options.now ?? Date.now;
  const entries = new Map<string, { value: T; at: number }>();
  const inFlight = new Map<string, Promise<T>>();

  const fetchValue = (key: string, load: () => Promise<T>): Promise<T> => {
    const running = inFlight.get(key);
    if (running !== undefined) return running;
    const promise: Promise<T> = (async () => load())()
      .then((value) => {
        entries.set(key, { value, at: now() });
        return value;
      })
      .finally(() => {
        if (inFlight.get(key) === promise) inFlight.delete(key);
      });
    inFlight.set(key, promise);
    return promise;
  };

  return {
    async warm(key, load) {
      if (entries.has(key) || inFlight.has(key)) return;
      const value = await load();
      // 読んでいる間に get が先に値を置いたなら、そちらを残す。
      if (!entries.has(key)) entries.set(key, { value, at: now() });
    },
    async get(key, load, { refresh = false } = {}) {
      const entry = entries.get(key);
      if (entry === undefined || refresh) return fetchValue(key, load);
      if (now() - entry.at >= options.ttlMs) void fetchValue(key, load).catch(() => {});
      return entry.value;
    },
  };
}
