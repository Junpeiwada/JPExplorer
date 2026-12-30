import * as fs from "fs";
import * as path from "path";
import { foldName, isTaken, lstatIfExists } from "./fileOps";

export type UndoStep =
  | { kind: "move"; from: string; to: string }   // from → to へ動かした。取り消しは to → from
  | { kind: "trash"; from: string; to: string }  // from をゴミ箱の to へ入れた。取り消しは to → from
  | { kind: "create"; path: string };            // 作った。取り消しはゴミ箱へ

/** 1つの記録の手順は互いに独立（a→b, b→c のようにつながらない）という前提で、実行前にまとめて検査する */
export interface UndoEntry { label: string; steps: UndoStep[] }

export interface UndoIO {
  move(from: string, to: string): Promise<void>;
  restore(from: string, to: string): Promise<void>;
  trash(path: string): Promise<void>;
}

/** moves は実際に動いた分（移動も復元も）、removed はゴミ箱に入れた分 */
export interface UndoDone { label: string; moves: { from: string; to: string }[]; removed: string[]; error?: Error }

type Identity = { dev: bigint; ino: bigint };

export class UndoStack {
  /** ゴミ箱に入れたもの・作ったものの実体。同じ名前の別のものを動かさないために控える */
  private readonly identities = new WeakMap<UndoStep, Identity>();
  private readonly entries: UndoEntry[] = [];
  private queue: Promise<unknown> = Promise.resolve();

  constructor(private readonly io: UndoIO, private readonly limit = 50) {}

  push(entry: UndoEntry): void {
    if (!entry.steps.length) { return; }
    // 控えは手順ごとに持つので、呼び出し側の手順とは別の物にする
    const steps = entry.steps.map((s) => ({ ...s }));
    for (const step of steps) {
      // move は控えない。置き換えて保存する編集ソフトを使うと実体が変わり、正しい対象まで拒んでしまう
      if (step.kind === "move") { continue; }
      try {
        const { dev, ino } = fs.lstatSync(sourceOf(step), { bigint: true });
        this.identities.set(step, { dev, ino });
      } catch { /* 取れなければ、入れ替わりは調べない */ }
    }
    this.entries.push({ label: entry.label, steps });
    if (this.entries.length > this.limit) { this.entries.shift(); }
  }

  /** 空なら undefined。何も変えられないと分かったときは投げる。対象が消えた・入れ替わった分を除き、記録は残す */
  undo(): Promise<UndoDone | undefined> {
    const result = this.queue.then(() => this.undoLast());
    this.queue = result.catch(() => undefined);
    return result;
  }

  private async undoLast(): Promise<UndoDone | undefined> {
    const entry = this.entries[this.entries.length - 1];
    if (!entry) { return undefined; }
    await this.dropMissing(entry);
    const steps = [...entry.steps].reverse();
    const targets = new Set<string>();
    for (const step of steps) {
      await this.check(step);
      if (step.kind === "create") { continue; }
      const target = foldName(step.from);
      if (targets.has(target)) { throw new Error(`戻す先「${path.basename(step.from)}」が重なっています`); }
      targets.add(target);
    }

    const done: UndoDone = { label: entry.label, moves: [], removed: [] };
    let count = 0;
    try {
      for (const step of steps) {
        // 移動は上書きになり得るので、直前にもう一度確かめる
        await this.check(step);
        if (step.kind === "create") {
          await this.io.trash(step.path);
          done.removed.push(step.path);
        } else {
          if (step.kind === "move") { await this.io.move(step.to, step.from); }
          else { await this.io.restore(step.to, step.from); }
          done.moves.push({ from: step.to, to: step.from });
        }
        count++;
      }
    } catch (e) {
      done.error = e instanceof Error ? e : new Error(String(e));
    }
    // 実行中に新しい記録が積まれることがあるので、位置は探し直す
    const index = this.entries.lastIndexOf(entry);
    if (index >= 0) {
      if (count === steps.length) { this.entries.splice(index, 1); }
      else { entry.steps.splice(entry.steps.length - count, count); }
    }
    return done;
  }

  /**
   * 消えた・入れ替わったものは戻せない。残すと古い操作まで取り消せなくなるので忘れる。
   * 一時的に見えないだけのものも忘れるが、古い操作が詰まるよりよい
   */
  private async dropMissing(entry: UndoEntry): Promise<void> {
    const states = await Promise.all(entry.steps.map((s) => this.stateOf(s)));
    const bad = entry.steps.filter((_, i) => states[i] !== "ok");
    if (!bad.length) { return; }
    const describe = (state: State, text: string) => {
      const found = entry.steps.filter((_, i) => states[i] === state);
      if (!found.length) { return []; }
      return [`「${path.basename(sourceOf(found[0]))}」${found.length > 1 ? `など${found.length}個` : ""}${text}`];
    };
    const reasons = [...describe("missing", "が見つからない"), ...describe("replaced", "は別のものに入れ替わっている")];
    entry.steps = entry.steps.filter((s) => !bad.includes(s));
    const index = this.entries.lastIndexOf(entry);
    if (!entry.steps.length && index >= 0) { this.entries.splice(index, 1); }
    throw new Error(`${reasons.join("、また")}ため戻せません。`
      + (entry.steps.length ? "もう一度取り消すと、残りを戻します" : "この操作の記録は消しました"));
  }

  private async stateOf(step: UndoStep): Promise<State> {
    const there = await lstatIfExists(sourceOf(step));
    if (!there) { return "missing"; }
    const known = this.identities.get(step);
    return known && (known.dev !== there.dev || known.ino !== there.ino) ? "replaced" : "ok";
  }

  /** この手順を取り消せなければ、理由を投げる */
  private async check(step: UndoStep): Promise<void> {
    const source = sourceOf(step);
    const state = await this.stateOf(step);
    if (state === "missing") { throw new Error(`「${path.basename(source)}」が見つかりません`); }
    if (state === "replaced") { throw new Error(`「${path.basename(source)}」は別のものに入れ替わっているため戻せません`); }
    if (step.kind === "create") { return; }
    const parent = path.dirname(step.from);
    const stat = await fs.promises.stat(parent).catch(() => undefined);
    if (!stat?.isDirectory()) { throw new Error(`戻す先のフォルダ「${path.basename(parent)}」がありません`); }
    if (await isTaken(source, step.from)) { throw new Error(`戻す先に「${path.basename(step.from)}」が既にあります`); }
  }
}

type State = "ok" | "missing" | "replaced";

const sourceOf = (step: UndoStep) => step.kind === "create" ? step.path : step.to;
