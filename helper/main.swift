// 標準入力の JSON 行 {"id":1,"kind":"ext|dir|thumb|trash","value":"md か絶対パス","out":"出力 PNG","size":256} を受ける。
// 画像は PNG を書いて {"id":1,"ok":true}、trash は {"id":1,"ok":true,"path":"ゴミ箱内の絶対パス"} を返す。
// 失敗は {"id":1,"ok":false,"error":"理由"}。標準入力が閉じたら終わる。
import AppKit
import QuickLookThumbnailing
import UniformTypeIdentifiers

struct Request: Decodable { let id: Int; let kind: String; let value: String; let out: String?; let size: Int? }
struct Response: Encodable { let id: Int; let ok: Bool; var path: String? = nil; var error: String? = nil }

let outputLock = NSLock()

func reply(_ response: Response) {
    guard var data = try? JSONEncoder().encode(response) else { return }
    data.append(0x0a)
    outputLock.lock(); defer { outputLock.unlock() }
    FileHandle.standardOutput.write(data)
}

func reply(_ id: Int, _ ok: Bool) { reply(Response(id: id, ok: ok)) }

func write(_ rep: NSBitmapImageRep, to path: String) -> Bool {
    guard let data = rep.representation(using: .png, properties: [:]) else { return false }
    return (try? data.write(to: URL(fileURLWithPath: path), options: .atomic)) != nil
}

func writeIcon(_ image: NSImage, to path: String, pixels: Int) -> Bool {
    guard let rep = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: pixels, pixelsHigh: pixels,
        bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false,
        colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0) else { return false }
    NSGraphicsContext.saveGraphicsState()
    NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: rep)
    image.draw(in: NSRect(x: 0, y: 0, width: pixels, height: pixels))
    NSGraphicsContext.restoreGraphicsState()
    return write(rep, to: path)
}

func trash(_ id: Int, _ path: String) {
    // 空文字や相対パスはカレントフォルダ基準になり、意図しないものを消すので受けない
    guard path.hasPrefix("/"), !path.utf8.contains(0) else {
        reply(Response(id: id, ok: false, error: "絶対パスではありません")); return
    }
    // リンク切れのシンボリックリンクも消せるように、リンク先を追わずに確かめる
    var info = stat()
    guard lstat(path, &info) == 0 else {
        reply(Response(id: id, ok: false, error: String(cString: strerror(errno)))); return
    }
    // ディレクトリかどうかを推測させると、リンクの先をたどる恐れがある
    let url = URL(fileURLWithPath: path, isDirectory: (info.st_mode & S_IFMT) == S_IFDIR)
    do {
        var result: NSURL?
        try FileManager.default.trashItem(at: url, resultingItemURL: &result)
        guard let moved = result?.path else {
            // 削除自体は済んでいるので失敗にはしない（path が無いことで呼び出し側が区別する）
            reply(id, true); return
        }
        reply(Response(id: id, ok: true, path: moved))
    } catch {
        reply(Response(id: id, ok: false, error: error.localizedDescription))
    }
}

func handle(_ r: Request) {
    if r.kind == "trash" { trash(r.id, r.value); return }
    guard let out = r.out else { reply(r.id, false); return }
    let pixels = min(max(r.size ?? 256, 16), 4096)
    switch r.kind {
    case "dir":
        reply(r.id, writeIcon(NSWorkspace.shared.icon(for: .folder), to: out, pixels: pixels))
    case "ext":
        let type = r.value.isEmpty ? UTType.data : (UTType(filenameExtension: r.value) ?? .data)
        reply(r.id, writeIcon(NSWorkspace.shared.icon(for: type), to: out, pixels: pixels))
    case "thumb":
        let q = QLThumbnailGenerator.Request(fileAt: URL(fileURLWithPath: r.value),
            size: CGSize(width: pixels, height: pixels), scale: 1, representationTypes: .thumbnail)
        QLThumbnailGenerator.shared.generateBestRepresentation(for: q) { t, _ in
            guard let t = t else { reply(r.id, false); return }
            reply(r.id, write(NSBitmapImageRep(cgImage: t.cgImage), to: out))
        }
    default: reply(r.id, false)
    }
}

DispatchQueue.global().async {
    while let line = readLine() {
        guard let r = try? JSONDecoder().decode(Request.self, from: Data(line.utf8)) else { continue }
        DispatchQueue.main.async { autoreleasepool { handle(r) } }
    }
    // 受け取り済みの要求（特に trash）を途中で切らないよう、同じ行列の最後で終わる
    DispatchQueue.main.async { exit(0) }
}
dispatchMain()
