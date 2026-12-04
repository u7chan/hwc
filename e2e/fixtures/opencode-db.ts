import { Database } from "bun:sqlite";

export type OpencodeCredential = {
  integrationId: string | null;
  // 文字列はそのまま、それ以外は JSON にして value 列へ入れる。
  value: unknown;
  // 省略は 1（有効）。
  active?: number | null;
  // 省略は並べた順（後ろほど新しい）。
  updatedAt?: number;
};

// OpenCode 2.4.4 の opencode.db のうち、利用枠が読む credential だけを写した fixture。
export function writeOpencodeDb(path: string, credentials: OpencodeCredential[]): void {
  const db = new Database(path, { create: true });
  try {
    db.run(`create table credential (
      id text primary key,
      integration_id text,
      label text not null,
      value text not null,
      connector_id text,
      method_id text,
      active integer,
      time_created integer not null,
      time_updated integer not null
    )`);
    const insert = db.query(
      "insert into credential (id, integration_id, label, value, active, time_created, time_updated) values (?, ?, 'OpenCode', ?, ?, ?, ?)",
    );
    credentials.forEach((credential, index) => {
      const updatedAt = credential.updatedAt ?? index + 1;
      insert.run(
        `cred-${index}`,
        credential.integrationId,
        typeof credential.value === "string" ? credential.value : JSON.stringify(credential.value),
        credential.active === undefined ? 1 : credential.active,
        updatedAt,
        updatedAt,
      );
    });
  } finally {
    db.close();
  }
}
