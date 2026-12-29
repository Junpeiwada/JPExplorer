// 標準入力の JSON 行 {"id":1,"kind":"ext|dir|thumb","value":"md か絶対パス","out":"出力 PNG"} を受け、
// PNG を書いて {"id":1,"ok":true} を返す。標準入力が閉じたら終わる。
import AppKit
import QuickLookThumbnailing
import UniformTypeIdentifiers

struct Request: Decodable { let id: Int; let kind: String; let value: String; let out: String }

let pixels = 256
let outputLock = NSLock()

func reply(_ id: Int, _ ok: Bool) {
    outputLock.lock(); defer { outputLock.unlock() }
    FileHandle.standardOutput.write("{\"id\":\(id),\"ok\":\(ok)}\n".data(using: .utf8)!)
}

func write(_ rep: NSBitmapImageRep, to path: String) -> Bool {
    guard let data = rep.representation(using: .png, properties: [:]) else { return false }
    return (try? data.write(to: URL(fileURLWithPath: path), options: .atomic)) != nil
}

func writeIcon(_ image: NSImage, to path: String) -> Bool {
    guard let rep = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: pixels, pixelsHigh: pixels,
        bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false,
        colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0) else { return false }
    NSGraphicsContext.saveGraphicsState()
    NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: rep)
    image.draw(in: NSRect(x: 0, y: 0, width: pixels, height: pixels))
    NSGraphicsContext.restoreGraphicsState()
    return write(rep, to: path)
}

func handle(_ r: Request) {
    switch r.kind {
    case "dir":
        reply(r.id, writeIcon(NSWorkspace.shared.icon(for: .folder), to: r.out))
    case "ext":
        let type = r.value.isEmpty ? UTType.data : (UTType(filenameExtension: r.value) ?? .data)
        reply(r.id, writeIcon(NSWorkspace.shared.icon(for: type), to: r.out))
    case "thumb":
        let q = QLThumbnailGenerator.Request(fileAt: URL(fileURLWithPath: r.value),
            size: CGSize(width: pixels, height: pixels), scale: 1, representationTypes: .thumbnail)
        QLThumbnailGenerator.shared.generateBestRepresentation(for: q) { t, _ in
            guard let t = t else { reply(r.id, false); return }
            reply(r.id, write(NSBitmapImageRep(cgImage: t.cgImage), to: r.out))
        }
    default: reply(r.id, false)
    }
}

DispatchQueue.global().async {
    while let line = readLine() {
        guard let r = try? JSONDecoder().decode(Request.self, from: Data(line.utf8)) else { continue }
        DispatchQueue.main.async { autoreleasepool { handle(r) } }
    }
    exit(0)
}
dispatchMain()
