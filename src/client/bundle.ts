// 画面が古いかは、版の文字列ではなく、読み込んだ JS・CSS の URL で決める。URL にはハッシュが
// 入るので内容を表す。版を基準にすると、最初の取得に失敗したまま再起動をまたいだとき、
// 古い画面を新しい版と取り違えて、読み直しが起きない。
export function assetUrls(root: ParentNode): string[] {
  const elements = root.querySelectorAll('script[src], link[rel="stylesheet"][href]');
  const urls: string[] = [];
  for (const element of elements) {
    const url = element.getAttribute("src") ?? element.getAttribute("href");
    if (url !== null) urls.push(url);
  }
  return urls;
}

// どちらかが空のときは判断しない。読み込めていない、または配られた HTML が解釈できていない。
export function isStale(loaded: readonly string[], served: readonly string[]): boolean {
  if (loaded.length === 0 || served.length === 0) return false;
  const current = new Set(served);
  return loaded.length !== current.size || loaded.some((url) => !current.has(url));
}
