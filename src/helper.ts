import { ChildProcess, spawn } from "child_process";
import * as fs from "fs";
import * as path from "path";
import { isMac } from "./platform";

const IMAGE_TIMEOUT_MS = 15000;
const TRASH_TIMEOUT_MS = 60000;
const MAX_IMAGE_CRASHES = 3;

interface Reply { id: number; ok: boolean; path?: string; error?: string }
/** unstarted は起動できず要求が届いていない。lost は届いたかもしれないが返事が無い */
type Outcome = Reply | "unstarted" | "lost";

/** 補助プログラム1プロセス分の起動と、要求と返事の対応づけ */
class Channel {
  crashes = 0;
  private child: ChildProcess | undefined;
  private nextId = 1;
  private readonly waiting = new Map<number, (outcome: Outcome) => void>();

  constructor(private readonly file: string) {}

  request(body: object, timeoutMs: number, killOnTimeout: boolean): Promise<Outcome> {
    let child: ChildProcess;
    try { child = this.child ?? this.start(); } catch { return Promise.resolve("unstarted"); }
    const id = this.nextId++;
    return new Promise((resolve) => {
      const done = (outcome: Outcome) => {
        clearTimeout(timer);
        this.waiting.delete(id);
        resolve(outcome);
      };
      const timer = setTimeout(() => {
        done("lost");
        // 失敗と知らせた後で裏の削除が進まないように止める
        if (killOnTimeout && this.child === child) { this.kill(); }
      }, timeoutMs);
      this.waiting.set(id, done);
      child.stdin!.write(JSON.stringify({ id, ...body }) + "\n");
    });
  }

  kill(): void {
    const child = this.child;
    this.child = undefined;
    child?.kill("SIGKILL");
    this.abandon("lost");
  }

  /** 実行中の処理は最後までやらせて、終わったらプロセスを閉じる */
  end(): void { this.child?.stdin!.end(); }

  private abandon(outcome: Outcome): void {
    for (const done of [...this.waiting.values()]) { done(outcome); }
  }

  private start(): ChildProcess {
    const child = spawn(this.file, [], { stdio: ["pipe", "pipe", "ignore"] });
    const stop = () => {
      if (this.child !== child) { return; }
      this.child = undefined;
      this.crashes++;
      this.abandon(child.pid === undefined ? "unstarted" : "lost");
    };
    child.on("error", stop);
    // exit だと読み残した返事を取りこぼすので、出力を読み切った後の close を使う
    child.on("close", stop);
    child.stdin!.on("error", () => child.kill());
    // readline は U+2028 / U+2029 でも区切るため、それを含むパスの返事が壊れる
    let rest = "";
    child.stdout!.setEncoding("utf8").on("data", (chunk: string) => {
      const lines = (rest + chunk).split("\n");
      rest = lines.pop()!;
      for (const line of lines) {
        try {
          const r = JSON.parse(line) as Reply;
          this.waiting.get(r.id)?.(r);
        } catch { /* 壊れた行は無視する（待ち側は時間切れで進む） */ }
      }
    });
    this.child = child;
    return child;
  }
}

/**
 * 補助プログラム（bin/iconhelper）の窓口。
 * 画像と trash は別のプロセスにする。画像の行列で待たされず、画像側の異常終了で削除の結果を失わないため。
 */
export class Helper {
  readonly available: boolean;
  private disposed = false;
  private readonly images: Channel;
  private readonly trasher: Channel;
  private trashQueue: Promise<unknown> = Promise.resolve();

  constructor(file: string, private readonly trashTimeoutMs = TRASH_TIMEOUT_MS) {
    this.available = isMac && fs.existsSync(file);
    this.images = new Channel(file);
    this.trasher = new Channel(file);
  }

  /** out に PNG を書けたら true。size は画素（省くと 256） */
  async image(kind: "dir" | "ext" | "thumb", value: string, out: string, size?: number): Promise<boolean> {
    if (!this.available || this.disposed || this.images.crashes >= MAX_IMAGE_CRASHES) { return false; }
    // 小数は補助プログラムが解読できず、返事が来ない
    const reply = await this.images.request({ kind, value, out, size: size === undefined ? undefined : Math.round(size) }, IMAGE_TIMEOUT_MS, false);
    return typeof reply !== "string" && reply.ok;
  }

  /**
   * ゴミ箱に入れて、入った先の絶対パスを返す。
   * 「結果が分かりません」の失敗は実際には入っている可能性があるので、呼び出し側は消し直さないこと。
   */
  trash(target: string): Promise<string> {
    // 1件ずつ送る。途中で落ちても、まだ送っていない要求は巻き込まれない
    const result = this.trashQueue.then(() => this.runTrash(target));
    this.trashQueue = result.catch(() => undefined);
    return result;
  }

  dispose(): void {
    if (this.disposed) { return; }
    this.disposed = true;
    this.images.kill();
    this.trasher.end();
  }

  private async runTrash(target: string): Promise<string> {
    const fail = (reason: string) => new Error(`ゴミ箱に入れられませんでした: ${target}（${reason}）`);
    if (this.disposed) { throw fail("終了処理中のため実行していません"); }
    if (!this.available) { throw fail("補助プログラムがありません"); }
    // NUL があると手前で切れた別のパスとして扱われる
    if (!path.isAbsolute(target) || target.includes("\0")) { throw fail("パスが正しくありません"); }
    // 末尾の / が付いたシンボリックリンクは、リンク先を指してしまう
    const value = target.replace(/(?!^)\/+$/, "");
    const reply = await this.trasher.request({ kind: "trash", value }, this.trashTimeoutMs, true);
    if (reply === "unstarted") { throw fail("補助プログラムを起動できませんでした"); }
    if (reply === "lost") {
      throw new Error(`ゴミ箱に入れた結果が分かりません: ${target}（補助プログラムから返事がありません。ゴミ箱と元の場所を確かめてください）`);
    }
    if (!reply.ok) { throw fail(reply.error ?? "理由は不明です"); }
    if (!reply.path) { throw new Error(`ゴミ箱に入れましたが、入った先が分かりません（元に戻す操作はできません）: ${target}`); }
    return reply.path;
  }
}
