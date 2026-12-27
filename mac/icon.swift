// Draws the app icon: a bandage over a code-green field. Usage: icon <output.iconset>
import AppKit
let out = CommandLine.arguments[1]
try! FileManager.default.createDirectory(atPath: out, withIntermediateDirectories: true)
func draw(_ px: Int) -> Data {
    let rep = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: px, pixelsHigh: px, bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
    NSGraphicsContext.saveGraphicsState(); NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: rep)
    let s = CGFloat(px) / 1024, t = NSAffineTransform(); t.scale(by: s); t.concat()
    let tile = NSBezierPath(roundedRect: NSRect(x: 100, y: 100, width: 824, height: 824), xRadius: 186, yRadius: 186)
    NSGradient(starting: NSColor(red: 0.45, green: 0.82, blue: 0.64, alpha: 1), ending: NSColor(red: 0.07, green: 0.42, blue: 0.33, alpha: 1))!.draw(in: tile, angle: -90)
    let r = NSAffineTransform(); r.translateX(by: 512, yBy: 512); r.rotate(byDegrees: 45); r.concat()
    NSColor.white.withAlphaComponent(0.93).setFill()
    NSBezierPath(roundedRect: NSRect(x: -310, y: -115, width: 620, height: 230), xRadius: 115, yRadius: 115).fill()
    NSColor(red: 0.10, green: 0.47, blue: 0.36, alpha: 1).setFill()
    for x in [-48, 48] { for y in [-48, 48] { NSBezierPath(ovalIn: NSRect(x: x - 19, y: y - 19, width: 38, height: 38)).fill() } }
    NSGraphicsContext.restoreGraphicsState()
    return rep.representation(using: .png, properties: [:])!
}
for b in [16, 32, 128, 256, 512] {
    try! draw(b).write(to: URL(fileURLWithPath: "\(out)/icon_\(b)x\(b).png"))
    try! draw(b * 2).write(to: URL(fileURLWithPath: "\(out)/icon_\(b)x\(b)@2x.png"))
}
