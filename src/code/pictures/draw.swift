import AppKit
// Draws the pictures vision models are tested with. Run it with the folder to put them in.
func save(_ name: String, _ w: Int, _ h: Int, _ draw: () -> Void) {
    let r = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: w, pixelsHigh: h, bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
    NSGraphicsContext.saveGraphicsState(); NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: r); fill(.white, 0, 0, w, h); draw(); NSGraphicsContext.restoreGraphicsState()
    try! r.representation(using: .png, properties: [:])!.write(to: URL(fileURLWithPath: CommandLine.arguments[1] + "/" + name + ".png"))
}
func fill(_ c: NSColor, _ x: Int, _ y: Int, _ w: Int, _ h: Int) { c.setFill(); CGRect(x: x, y: y, width: w, height: h).fill() }
func line(_ x: Int, _ y: Int, _ w: Int, _ h: Int) { NSColor.gray.setStroke(); NSBezierPath(rect: CGRect(x: x, y: y, width: w, height: h)).stroke() }
func text(_ s: String, _ x: Int, _ y: Int, _ size: CGFloat, _ c: NSColor = .black, code: Bool = false) { (s as NSString).draw(at: CGPoint(x: x, y: y), withAttributes: [.font: code ? NSFont.monospacedSystemFont(ofSize: size, weight: .regular) : NSFont.systemFont(ofSize: size), .foregroundColor: c]) }

func board(_ name: String, _ rows: [String]) {
    let signs: [Character: String] = ["K": "♔", "Q": "♕", "R": "♖", "B": "♗", "N": "♘", "P": "♙", "k": "♚", "q": "♛", "r": "♜", "b": "♝", "n": "♞", "p": "♟"]
    save(name, 640, 680) {
        for (r, row) in rows.enumerated() { for (c, p) in row.enumerated() {
            fill((r + c) % 2 == 0 ? NSColor(red: 0.94, green: 0.85, blue: 0.71, alpha: 1) : NSColor(red: 0.71, green: 0.53, blue: 0.39, alpha: 1), c * 80, 600 - r * 80, 80, 80)
            if let s = signs[p] { text(s, c * 80 + 12, 606 - r * 80, 54) }
        } }
        text("White to move", 10, 10, 18)
    }
}
board("board", ["rnbqkbnr", "pppppppp", "........", "........", "........", "........", "PPPPPPPP", "RNBQKBNR"])
board("gap", ["rnbqkbnr", "pppppppp", "........", "........", "........", "........", "........", "RNBQKBNR"])
save("form", 900, 560) {
    text("Sign up", 40, 500, 32); text("Email", 40, 440, 16); line(40, 395, 400, 36); text("ada@example", 50, 402, 16); text("Enter a full email address", 40, 368, 14, .systemRed)
    fill(.systemBlue, 380, 380, 160, 44); text("Create account", 402, 392, 16, .white); text("Total: $1,284.50", 40, 60, 20)
}
save("formok", 900, 560) {
    text("Sign up", 40, 500, 32); text("Email", 40, 440, 16); line(40, 395, 400, 36); text("ada@example.com", 50, 402, 16)
    fill(.systemBlue, 40, 320, 160, 44); text("Create account", 62, 332, 16, .white); text("Total: $96.10", 40, 60, 20)
}
save("chart", 900, 560) {
    for (i, v) in [120, 340, 90, 410].enumerated() { fill(.systemTeal, 100 + i * 190, 80, 120, v); text(["Mon", "Tue", "Wed", "Thu"][i], 135 + i * 190, 50, 18) }
    text("Visitors per day", 340, 515, 22)
}
save("todo", 900, 640) {
    text("Shopping list", 40, 580, 28)
    for (i, t) in ["Milk", "Eggs", "Bread", "Apples", "Rice"].enumerated() {
        let y = 510 - i * 70; line(40, y, 28, 28); if i == 1 || i == 4 { text("✓", 44, y - 2, 26, .systemGreen) }; text(t, 90, y, 20)
        if i != 3 { fill(.systemRed, 740, y - 2, 90, 34); text("Remove", 754, y + 4, 16, .white) }
    }
}
save("settings", 900, 560) {
    text("Settings", 40, 500, 30); for (i, t) in ["Name", "Language", "Time zone"].enumerated() { let y = 420 - i * 70; text(t, 40, y, 18); line(220, y - 6, 420, 36); text(["Ada", "English", "Berlin"][i], 232, y + 1, 18) }
    let grey = NSColor(white: 0.93, alpha: 1), pale = NSColor(white: 0.72, alpha: 1)
    fill(.systemBlue, 40, 60, 130, 44); text("Reset", 82, 71, 18, .white); fill(.systemBlue, 190, 60, 130, 44); text("Cancel", 226, 71, 18, .white); fill(grey, 340, 60, 130, 44); text("Save", 384, 71, 18, pale)
}
save("error", 900, 420) {
    fill(NSColor(white: 0.12, alpha: 1), 0, 0, 900, 420); let lines = ["$ node server.js", "Listening on port 8080", "", "TypeError: Cannot read properties of undefined (reading 'price')", "    at total (/shop/basket.js:42:27)", "    at checkout (/shop/server.js:17:12)", "    at Server.<anonymous> (/shop/server.js:88:5)", "", "Node.js v22.11.0"]
    for (i, l) in lines.enumerated() { text(l, 24, 370 - i * 38, 17, i == 3 ? .systemRed : .white, code: true) }
}
save("cards", 900, 480) {
    text("This computer", 40, 420, 28)
    for (i, t) in ["Memory", "Storage", "Battery"].enumerated() { let y = i == 1 ? 130 : 180; fill(NSColor(white: 0.93, alpha: 1), 40 + i * 280, y, 250, 180); text(t, 60 + i * 280, y + 130, 22); text(["24 GB", "512 GB", "87%"][i], 60 + i * 280, y + 40, 34) }
}
