import { randomBytes } from "node:crypto";
import {
  chmodSync,
  linkSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname } from "node:path";

export type StateFile = {
  read: () => string | null;
  write: (raw: string) => void;
};

// 状態ディレクトリ配下の 1 ファイルを丸ごと置き換える（docs/adr/state-storage.md）。固定の
// tmp 名は並行した書き込みや前回の残骸と衝突するので、プロセス内の連番を足した一意な名前で
// 作ってから rename で置き換える。資格情報を含むファイルは mode 0o600 を渡す。
export function createStateFile(path: string, options: { mode?: number } = {}): StateFile {
  const { mode } = options;
  let serial = 0;
  return {
    read: () => {
      try {
        return readFileSync(path, "utf8");
      } catch {
        // まだ無い・読めないは各設定の既定で始める。設定を読めないだけで起動は止めない。
        return null;
      }
    },
    write: (raw) => {
      mkdirSync(dirname(path), { recursive: true });
      serial += 1;
      const tmp = `${path}.${process.pid}.${serial}.tmp`;
      try {
        writeFileSync(tmp, raw, mode === undefined ? { flag: "wx" } : { mode, flag: "wx" });
        // 既存ファイルの umask に影響されないよう、書き込み後にも明示する。
        if (mode !== undefined) chmodSync(tmp, mode);
        renameSync(tmp, path);
      } catch (error) {
        try {
          rmSync(tmp, { force: true });
        } catch {
          // 後片付けの失敗で元のエラーを隠さない。
        }
        throw error;
      }
    },
  };
}

// その名前が空いているときだけ作る。既にあれば（リンク切れの名前も）作らず false を返す。
// 完成した一時ファイルを link で公開するので、読む側は書きかけの中身を見ない。rename は
// 既存を黙って置き換え、O_EXCL で直接書く案は書きかけを読まれるので、どちらも採らない。
export function createStateFileOnce(path: string, raw: string, mode: number): boolean {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.${process.pid}.${randomBytes(6).toString("hex")}.tmp`;
  try {
    writeFileSync(tmp, raw, { mode, flag: "wx" });
    chmodSync(tmp, mode);
    linkSync(tmp, path);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EEXIST") return false;
    throw error;
  } finally {
    rmSync(tmp, { force: true });
  }
}

// 名前が内容から決まるファイル用。名前が既にあるとき、中身が同じと信じて使うと、リンク切れや
// 書き換えられた別の中身を、指示として渡してしまう。読めない・違うときは投げる。
// UTF-8 で書くと孤立サロゲートは U+FFFD になる。比べる側も同じ形にしないと、同じ本文の 2 回目が
// 別の中身に見える。
export function ensureStateFileOnce(path: string, raw: string, mode: number): void {
  const text = raw.toWellFormed();
  if (createStateFileOnce(path, text, mode)) return;
  if (readFileSync(path, "utf8") !== text) {
    throw new Error(`state file differs from its name: ${path}`);
  }
}

export type JsonStore<T> = {
  get: () => T;
  save: (next: T) => void;
};

// 壊れた JSON は既定値へ落とす。中身を直す入口は設定画面の上書きだけ。書き込みが成功した
// ときだけメモリを置き換えるので、失敗すれば古い値が残る。
export function createJsonStore<T>(
  file: StateFile,
  fallback: T,
  parse: (value: unknown) => T,
): JsonStore<T> {
  let current = parseStoredJson(file.read(), fallback, parse);
  return {
    get: () => current,
    save: (next) => {
      file.write(JSON.stringify(next));
      current = next;
    },
  };
}

function parseStoredJson<T>(raw: string | null, fallback: T, parse: (value: unknown) => T): T {
  if (raw === null) return fallback;
  try {
    return parse(JSON.parse(raw));
  } catch {
    return fallback;
  }
}
