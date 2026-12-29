import { ChildProcess, spawn } from "child_process";
import * as crypto from "crypto";
import * as fs from "fs";
import * as path from "path";
import * as readline from "readline";

const TIMEOUT_MS = 15000;
const KEEP_DAYS = 30;

/** 補助プログラム（bin/iconhelper）に頼んで、macOS のアイコンとサムネイルを PNG で用意する */
export class Icons {
  private child: ChildProcess | undefined;
  private broken = false;
  private nextId = 1;
  private readonly waiting = new Map<number, (ok: boolean) => void>();
  private readonly icons = new Map<string, Promise<string | undefined>>();

  constructor(private readonly helper: string, readonly cacheDir: string) {
    fs.mkdirSync(cacheDir, { recursive: true });
    void this.removeOld();
  }

  /** key は "dir" か "ext:拡張子" */
  icon(key: string): Promise<string | undefined> {
    let p = this.icons.get(key);
    if (!p) {
      const dir = key === "dir";
      const ext = key.slice(4);
      const out = path.join(this.cacheDir, dir ? "dir.png" : `ext-${Buffer.from(ext).toString("hex")}.png`);
      p = this.request(dir ? "dir" : "ext", dir ? "" : ext, out);
      this.icons.set(key, p);
    }
    return p;
  }

  async thumbnail(file: string): Promise<string | undefined> {
    const stat = await fs.promises.stat(file).catch(() => undefined);
    if (!stat?.isFile() || !stat.size) { return undefined; }
    const hash = crypto.createHash("sha1").update(`${file}|${stat.mtimeMs}|${stat.size}`).digest("hex");
    const out = path.join(this.cacheDir, `thumb-${hash}.png`);
    if (fs.existsSync(out)) { return out; }
    return this.request("thumb", file, out);
  }

  dispose(): void { this.child?.kill(); }

  private request(kind: string, value: string, out: string): Promise<string | undefined> {
    const child = this.start();
    if (!child) { return Promise.resolve(undefined); }
    const id = this.nextId++;
    return new Promise((resolve) => {
      const timer = setTimeout(() => this.waiting.get(id)?.(false), TIMEOUT_MS);
      this.waiting.set(id, (ok) => {
        clearTimeout(timer);
        this.waiting.delete(id);
        resolve(ok ? out : undefined);
      });
      child.stdin!.write(JSON.stringify({ id, kind, value, out }) + "\n");
    });
  }

  private start(): ChildProcess | undefined {
    if (this.child || this.broken) { return this.child; }
    if (process.platform !== "darwin" || !fs.existsSync(this.helper)) { this.broken = true; return undefined; }
    const child = spawn(this.helper, [], { stdio: ["pipe", "pipe", "ignore"] });
    const stop = () => {
      if (this.child !== child) { return; }
      this.child = undefined;
      this.broken = true; // 落ちたら簡易アイコンのまま続ける
      for (const done of [...this.waiting.values()]) { done(false); }
    };
    child.on("error", stop);
    child.on("exit", stop);
    child.stdin!.on("error", stop);
    readline.createInterface({ input: child.stdout! }).on("line", (line) => {
      try {
        const r = JSON.parse(line) as { id: number; ok: boolean };
        this.waiting.get(r.id)?.(r.ok);
      } catch { /* 壊れた行は無視する（待ち側は時間切れで進む） */ }
    });
    this.child = child;
    return child;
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
