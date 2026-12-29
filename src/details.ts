import * as fs from "fs";
import * as path from "path";
import type { Detail } from "./messages";

const PARALLEL = 32;

/** 順番を保って処理する。大量の項目でもファイルを一度に開きすぎないようにする */
export async function mapLimit<T, R>(items: T[], run: (item: T) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      results[i] = await run(items[i]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(PARALLEL, items.length) }, worker));
  return results;
}

/** dir の直下にあるファイルの更新日と大きさ。リンクは指す先を見る。読めないものは含めない */
export async function readDetails(dir: string, names: string[]): Promise<Record<string, Detail>> {
  const entries = await mapLimit(names, async (name): Promise<[string, Detail] | undefined> => {
    try {
      const stat = await fs.promises.stat(path.join(dir, name));
      return stat.isDirectory() ? undefined : [name, [stat.mtimeMs, stat.size]];
    } catch { return undefined; }
  });
  // 代入だと "__proto__" という名前が消えるので fromEntries で作る
  return Object.fromEntries(entries.filter((e): e is [string, Detail] => e !== undefined));
}
