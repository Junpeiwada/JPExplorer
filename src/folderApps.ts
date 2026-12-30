import { execFile } from "child_process";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";

/** フォルダを渡して開けるアプリ。context は、右クリックメニューに出すかを決める名前（package.json と合わせる） */
export const FOLDER_APPS = [
  { name: "Vidspire", command: "jpexplorer.openVidspire", context: "jpexplorer.hasVidspire" },
  { name: "Imagespire", command: "jpexplorer.openImagespire", context: "jpexplorer.hasImagespire" },
] as const;
/** どれか1つでもあるとき、サブメニューを出す */
export const ANY_APP_CONTEXT = "jpexplorer.hasFolderApp";

const APP_DIRS = ["/Applications", path.join(os.homedir(), "Applications")];

/** 決まった置き場所だけを探す。ID で探すと、開発中に作ったアプリが見つかることがある */
export function findApp(name: string, dirs: string[] = APP_DIRS): string | undefined {
  return dirs.map((dir) => path.join(dir, `${name}.app`)).find((app) => fs.existsSync(app));
}

export function openInApp(app: string, folder: string): Promise<void> {
  return new Promise((resolve, reject) => {
    execFile("/usr/bin/open", ["-a", app, folder], (error, _, stderr) =>
      error ? reject(new Error(stderr.trim() || error.message)) : resolve());
  });
}
