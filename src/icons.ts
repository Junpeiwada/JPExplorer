import * as crypto from "crypto";
import * as fs from "fs";
import * as path from "path";
import { Helper } from "./helper";
import { iconKind } from "./iconKinds";

const KEEP_DAYS = 30;

/** 補助プログラムに頼んで、macOS のアイコンとサムネイルを PNG で用意する。builtinDir があれば、代わりにその中の絵を使う */
export class Icons {
  private readonly icons = new Map<string, Promise<string | undefined>>();

  constructor(private readonly helper: Helper, readonly cacheDir: string, private readonly builtinDir?: string) {
    fs.mkdirSync(cacheDir, { recursive: true });
    void this.removeOld();
  }

  /** key は "dir" か "ext:拡張子" */
  icon(key: string): Promise<string | undefined> {
    if (this.builtinDir) { return Promise.resolve(path.join(this.builtinDir, `${iconKind(key)}.svg`)); }
    let p = this.icons.get(key);
    if (!p) {
      const dir = key === "dir";
      const ext = key.slice(4);
      const out = path.join(this.cacheDir, dir ? "dir.png" : `ext-${Buffer.from(ext).toString("hex")}.png`);
      p = this.request(dir ? "dir" : "ext", dir ? "" : ext, out).then((made) => {
        if (!made) { this.icons.delete(key); } // 失敗は覚えず、次に頼まれたら作り直す
        return made;
      });
      this.icons.set(key, p);
    }
    return p;
  }

  /** size は画素 */
  async thumbnail(file: string, size = 256): Promise<string | undefined> {
    size = Math.round(size);
    const stat = await fs.promises.stat(file).catch(() => undefined);
    if (!stat?.isFile() || !stat.size) { return undefined; }
    const hash = crypto.createHash("sha1").update(`${file}|${stat.mtimeMs}|${stat.size}`).digest("hex");
    const out = path.join(this.cacheDir, `thumb-${size}-${hash}.png`);
    if (fs.existsSync(out)) { return out; }
    return this.request("thumb", file, out, size);
  }

  /** Helper は持ち主が閉じる */
  dispose(): void { /* 自分で抱えているものは無い */ }

  private async request(kind: "dir" | "ext" | "thumb", value: string, out: string, size?: number): Promise<string | undefined> {
    return await this.helper.image(kind, value, out, size) ? out : undefined;
  }

  private async removeOld(): Promise<void> {
    const limit = Date.now() - KEEP_DAYS * 86400_000;
    for (const name of await fs.promises.readdir(this.cacheDir).catch(() => [] as string[])) {
      if (!name.startsWith("thumb-")) { continue; }
      const file = path.join(this.cacheDir, name);
      const stat = await fs.promises.stat(file).catch(() => undefined);
      if (stat && stat.mtimeMs < limit) { await fs.promises.unlink(file).catch(() => undefined); }
    }
  }
}
