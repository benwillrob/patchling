// Draws the icon of Patchling Code: Patchling's green field, with a prompt on it. Usage: icon <output.iconset>
import AppKit
let out = CommandLine.arguments[1]
try! FileManager.default.createDirectory(atPath: out, withIntermediateDirectories: true)
func draw(_ px: Int) -> Data {
    let rep = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: px, pixelsHigh: px, bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
    NSGraphicsContext.saveGraphicsState(); NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: rep)
    let s = CGFloat(px) / 1024, t = NSAffineTransform(); t.scale(by: s); t.concat()
    let tile = NSBezierPath(roundedRect: NSRect(x: 100, y: 100, width: 824, height: 824), xRadius: 186, yRadius: 186)
    NSGradient(starting: NSColor(red: 0.45, green: 0.82, blue: 0.64, alpha: 1), ending: NSColor(red: 0.07, green: 0.42, blue: 0.33, alpha: 1))!.draw(in: tile, angle: -90)
    let p = NSBezierPath(); p.lineWidth = 84; p.lineCapStyle = .round; p.lineJoinStyle = .round
    p.move(to: NSPoint(x: 318, y: 664)); p.line(to: NSPoint(x: 474, y: 512)); p.line(to: NSPoint(x: 318, y: 360))
    p.move(to: NSPoint(x: 552, y: 360)); p.line(to: NSPoint(x: 712, y: 360))
    NSColor.white.withAlphaComponent(0.95).setStroke(); p.stroke()
    NSGraphicsContext.restoreGraphicsState()
    return rep.representation(using: .png, properties: [:])!
}
for b in [16, 32, 128, 256, 512] {
    try! draw(b).write(to: URL(fileURLWithPath: "\(out)/icon_\(b)x\(b).png"))
    try! draw(b * 2).write(to: URL(fileURLWithPath: "\(out)/icon_\(b)x\(b)@2x.png"))
}
