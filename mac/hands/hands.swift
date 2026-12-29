import AppKit
import ApplicationServices
import ScreenCaptureKit

// The hands of Patchling Code: reads what the window of one app shows, and uses its controls, through macOS's own
// accessibility interface. It does not move the pointer. For a model that can see, it can also take a picture of one
// window, never of the whole screen. macOS has a right of its own for that, asked for only when it is first needed.
//
// It is a program of its own, so that the right to control apps belongs to it alone. Commands and programs that a model
// writes run under Patchling Code, and would otherwise get that right too.
// The engine decides what is allowed. Here, one line of JSON comes in for each step, and one goes out.

@_silgen_name("responsibility_spawnattrs_setdisclaim") func disclaim(_ a: UnsafeMutablePointer<posix_spawnattr_t?>, _ on: Int32) -> Int32
@_silgen_name("sandbox_check") func sandboxed(_ pid: pid_t, _ what: UnsafePointer<CChar>?, _ type: Int32) -> Int32

struct Problem: Error { var text: String; init(_ t: String) { text = t } }
typealias El = AXUIElement

func get(_ e: El, _ name: String) -> CFTypeRef? { var v: CFTypeRef?; return AXUIElementCopyAttributeValue(e, name as CFString, &v) == .success ? v : nil }
func element(_ v: CFTypeRef?) -> El? { guard let v, CFGetTypeID(v) == AXUIElementGetTypeID() else { return nil }; return (v as! El) }
func set(_ e: El, _ name: String, _ v: CFTypeRef) -> Bool { AXUIElementSetAttributeValue(e, name as CFString, v) == .success }
func settable(_ e: El, _ name: String) -> Bool { var b: DarwinBoolean = false; return AXUIElementIsAttributeSettable(e, name as CFString, &b) == .success && b.boolValue }
func actions(_ e: El) -> [String] { var a: CFArray?; return AXUIElementCopyActionNames(e, &a) == .success ? (a as? [String] ?? []) : [] }
func act(_ e: El, _ name: String) -> AXError { AXUIElementPerformAction(e, name as CFString) }
func line(_ s: String, _ most: Int = 120) -> String { let t = s.split(whereSeparator: \.isWhitespace).joined(separator: " "); return t.count > most ? String(t.prefix(most)) + "…" : t }

// What is asked about every element, in one go, because each question goes to the other app and back.
let ASKED = ["AXRole", "AXSubrole", "AXTitle", "AXDescription", "AXValue", "AXEnabled", "AXPosition", "AXSize", "AXPlaceholderValue", "AXHelp", "AXSelected", "AXChildren"]
struct Info {
    var a: [String: Any] = [:]
    init(_ e: El) {
        var out: CFArray?; guard AXUIElementCopyMultipleAttributeValues(e, ASKED as CFArray, AXCopyMultipleAttributeOptions(), &out) == .success, let got = out as? [AnyObject] else { return }
        for (k, v) in zip(ASKED, got) where !(v is NSNull) { if CFGetTypeID(v) == AXValueGetTypeID(), AXValueGetType(v as! AXValue) == .axError { continue }; a[k] = v }
    }
    func text(_ k: String) -> String { (a[k] as? String).map { line($0) } ?? "" }
    var role: String { a["AXRole"] as? String ?? "" }
    var sub: String { a["AXSubrole"] as? String ?? "" }
    var enabled: Bool { a["AXEnabled"] as? Bool ?? true }
    var children: [El] { (a["AXChildren"] as? [AnyObject] ?? []).compactMap { element($0) } }
    var number: Double? { (a["AXValue"] as? NSNumber)?.doubleValue }
    var frame: CGRect? {
        guard let p = a["AXPosition"], let s = a["AXSize"] else { return nil }; var o = CGPoint.zero, z = CGSize.zero
        guard AXValueGetValue(p as! AXValue, .cgPoint, &o), AXValueGetValue(s as! AXValue, .cgSize, &z) else { return nil }; return CGRect(origin: o, size: z)
    }
}

// An element keeps its number for as long as it exists, so a small model is not confused by numbers that move.
struct Key: Hashable { let e: El; static func == (a: Key, b: Key) -> Bool { CFEqual(a.e, b.e) }; func hash(into h: inout Hasher) { h.combine(CFHash(e)) } }
struct Item { var e: El, role: String, label: String, dialog: Bool, cancel: Bool }

final class Hand {
    let app: NSRunningApplication, root: El
    var numbers: [Key: Int] = [:], items: [Int: Item] = [:], next = 1
    init(_ a: NSRunningApplication) {
        app = a; root = AXUIElementCreateApplication(a.processIdentifier); AXUIElementSetMessagingTimeout(root, 2)
        _ = set(root, "AXManualAccessibility", kCFBooleanTrue) // apps built on Electron describe themselves only after this
    }

    // ---- Looking

    static let kinds: [String: String] = ["AXButton": "button", "AXMenuButton": "menu button", "AXPopUpButton": "choice", "AXCheckBox": "checkbox", "AXRadioButton": "option", "AXLink": "link", "AXDisclosureTriangle": "fold", "AXIncrementor": "stepper", "AXSlider": "slider", "AXColorWell": "colour", "AXTextField": "text field", "AXTextArea": "text area", "AXComboBox": "text field", "AXMenuItem": "menu item", "AXRow": "row", "AXCell": "cell"]
    static let hidden: Set<String> = ["AXScrollBar", "AXSplitter", "AXGrowArea", "AXMenuBar", "AXRuler", "AXValueIndicator", "AXMatte", "AXBusyIndicator"]
    var lines: [String] = [], left = 0, cancel: El?, until = Date()

    var window: El? { element(get(root, "AXFocusedWindow")) ?? element(get(root, "AXMainWindow")) ?? (get(root, "AXWindows") as? [AnyObject])?.compactMap { element($0) }.first }

    func look() -> [String: Any] {
        lines = []; left = 0; items = [:]; until = Date().addingTimeInterval(4); let w = window; var title = ""
        if let w {
            let i = Info(w); title = i.text("AXTitle"); cancel = element(get(w, "AXCancelButton"))
            walk(w, i, i.frame ?? .infinite, i.sub == "AXDialog" || i.sub == "AXSystemDialog" || i.role == "AXSheet", false, 0)
        }
        // A menu that was opened from a button belongs to the app, not always to its window.
        for m in Info(root).children { let i = Info(m); if i.role == "AXMenu" { walk(m, i, .infinite, false, false, 0) } }
        if left > 0 { lines.append("(\(left) more things are not listed)") }
        let menus = Info(element(get(root, "AXMenuBar")) ?? root).children.map { Info($0).text("AXTitle") }.filter { !$0.isEmpty && $0 != "Apple" }
        let known = Dictionary(uniqueKeysWithValues: items.map { (String($0.key), ["label": $0.value.label, "role": $0.value.role, "dialog": $0.value.dialog, "cancel": $0.value.cancel] as [String: Any]) })
        return ["window": w == nil ? NSNull() : title as Any, "lines": lines, "items": known, "menus": menus]
    }
    private func number(_ e: El, _ item: Item) -> Int { let k = Key(e: e), n = numbers[k] ?? next; if numbers[k] == nil { numbers[k] = n; next += 1 }; items[n] = item; return n }
    private func add(_ s: String) { if lines.count < 160 { lines.append(s) } else { left += 1 } }
    private func words(_ e: El, _ i: Info, _ depth: Int = 0) -> [String] {
        if i.sub == "AXSecureTextField" || (depth > 0 && Hand.kinds[i.role] != nil && i.role != "AXCell") { return [] }
        let own = [i.role == "AXStaticText" ? i.text("AXValue") : "", i.text("AXTitle"), i.text("AXDescription")].first { !$0.isEmpty }
        if let own { return [own] }; return depth > 4 ? [] : i.children.prefix(12).flatMap { words($0, Info($0), depth + 1) }
    }
    private func label(_ e: El, _ i: Info) -> String {
        for k in ["AXTitle", "AXDescription"] where !i.text(k).isEmpty { return i.text(k) }
        if let t = element(get(e, "AXTitleUIElement")) { let x = Info(t), s = [x.text("AXValue"), x.text("AXTitle")].first { !$0.isEmpty }; if let s { return s } }
        let inside = i.children.prefix(8).flatMap { words($0, Info($0)) }.joined(separator: " "); if !inside.isEmpty { return line(inside) }
        return [i.text("AXPlaceholderValue"), i.text("AXHelp")].first { !$0.isEmpty } ?? ""
    }
    private func walk(_ e: El, _ i: Info, _ clip: CGRect, _ dialog: Bool, _ row: Bool, _ depth: Int) {
        if depth > 60 || Date() > until { left += 1; return }
        if Hand.hidden.contains(i.role) || ["AXCloseButton", "AXMinimizeButton", "AXFullScreenButton", "AXZoomButton"].contains(i.sub) { return }
        var clip = clip; let menu = i.role == "AXMenu" || i.role == "AXMenuItem"
        if let f = i.frame, !menu { if f.width > 0, f.height > 0, !f.intersects(clip) { return }; if i.role == "AXScrollArea" { clip = clip.intersection(f) } }
        // What is typed into a password field is never read, and it gets no number, so nothing can be typed there.
        if i.sub == "AXSecureTextField" { add("password field \"\(label(e, i))\" (only the person may fill this in)"); return }
        if i.role == "AXSheet" || (depth > 0 && i.sub == "AXDialog") { add("dialog:"); for c in i.children { walk(c, Info(c), i.frame ?? clip, true, false, depth + 1) }; return }
        if i.role == "AXStaticText" || i.role == "AXHeading" { if !row { let t = [i.text("AXValue"), i.text("AXTitle"), i.text("AXDescription")].first { !$0.isEmpty } ?? words(e, i).joined(separator: " "); if !t.isEmpty { add("text \"\(t)\"") } }; return }
        if i.role == "AXScrollArea", let bar = element(get(e, "AXVerticalScrollBar")), Info(bar).enabled, let at = Info(bar).number {
            let n = number(e, Item(e: e, role: i.role, label: "", dialog: false, cancel: false)); add("\(n) part that scrolls, \(at <= 0.001 ? "at the top" : at >= 0.999 ? "at the end" : "\(Int(at * 100))% down")")
        }
        if i.role == "AXMenuItem" && i.text("AXTitle").isEmpty { return }
        var kind = Hand.kinds[i.role]; if ["AXImage", "AXGroup", "AXUnknown"].contains(i.role), !i.text("AXDescription").isEmpty || !i.text("AXTitle").isEmpty, actions(e).contains("AXPress") { kind = "button" }
        if i.role == "AXCell" && (row || !actions(e).contains("AXPress")) { kind = nil }
        guard let kind else {
            if i.role == "AXImage", !row, !i.text("AXDescription").isEmpty { add("picture \"\(i.text("AXDescription"))\"") }
            let list = ["AXTable", "AXOutline", "AXList"].contains(i.role) ? (get(e, "AXVisibleRows") as? [AnyObject])?.compactMap { element($0) } : nil
            for c in list?.isEmpty == false ? list! : i.children { walk(c, Info(c), clip, dialog, row, depth + 1) }; return
        }
        let isRow = i.role == "AXRow", name = isRow ? line(i.children.flatMap { words($0, Info($0), 1) }.joined(separator: " | "), 160) : label(e, i)
        var state = ""
        switch i.role {
        case "AXCheckBox", "AXRadioButton": state = i.number == 1 ? ", on" : ", off"
        case "AXTextField", "AXTextArea", "AXComboBox": let v = i.a["AXValue"] as? String ?? ""; state = v.isEmpty ? ", empty" : " = \"\(line(v, i.role == "AXTextArea" ? 600 : 200))\""
        case "AXPopUpButton": let v = i.text("AXValue"); state = v.isEmpty || v == name ? "" : " = \"\(v)\""
        case "AXSlider", "AXIncrementor": if let n = i.number { state = " = \(n.formatted())" }
        case "AXDisclosureTriangle": state = i.number == 1 ? ", open" : ", closed"
        default: break
        }
        if i.a["AXSelected"] as? Bool == true { state += ", selected" }; if !i.enabled { state += ", greyed out" }
        let n = number(e, Item(e: e, role: i.role, label: name, dialog: dialog, cancel: cancel.map { CFEqual($0, e) } ?? false)); add("\(n) \(kind) \"\(name)\"\(state)")
        if isRow { // its buttons go on the same line
            let at = lines.count; for c in i.children { walk(c, Info(c), clip, dialog, true, depth + 1) }
            if at > 0, lines.count > at { lines[at - 1] += " [" + lines[at...].joined(separator: "; ") + "]"; lines.removeSubrange(at...) }
        }
        else if ["AXPopUpButton", "AXMenuButton", "AXMenuItem", "AXButton"].contains(i.role) { for c in i.children { let x = Info(c); if x.role == "AXMenu" { walk(c, x, .infinite, dialog, false, depth + 1) } } }
    }

    // ---- Doing

    func item(_ n: Int?) throws -> Item {
        guard let n else { throw Problem("Give the number of what you mean.") }
        guard let i = items[n], get(i.e, "AXRole") != nil else { throw Problem("There is no \(n) any more. Use a number from the newest list.") }; return i
    }
    // `was` is the name the person or the engine agreed to. A button that says something else by now is not pressed.
    func click(_ n: Int?, _ was: String?) throws {
        let i = try item(n); if let was, i.role != "AXRow", label(i.e, Info(i.e)) != was { throw Problem("\(n!) says something else now. Look again.") }
        if !Info(i.e).enabled { throw Problem("\(n!) is greyed out, so it cannot be used now.") }
        if ["AXTextField", "AXTextArea", "AXComboBox"].contains(i.role) { _ = set(i.e, "AXFocused", kCFBooleanTrue); return }
        let can = actions(i.e)
        for a in ["AXPress", "AXPick", "AXConfirm", "AXOpen"] where can.contains(a) {
            let r = act(i.e, a); if r == .success { return }
            if r == .cannotComplete { return } // an app that opens a menu or a dialog answers only after it is closed
        }
        if set(i.e, "AXSelected", kCFBooleanTrue) { return }
        var up = element(get(i.e, "AXParent")); for _ in 0..<4 { guard let p = up else { break }; if set(p, "AXSelectedRows", [i.e] as CFArray) { return }; up = element(get(p, "AXParent")) }
        throw Problem("\(n!) cannot be clicked. Try a menu, or something else in the list.")
    }
    func type(_ n: Int?, _ text: String) throws {
        let i: Item
        if n == nil, let f = element(get(root, "AXFocusedUIElement")) { let x = Info(f); if x.sub == "AXSecureTextField" { throw Problem("Only the person may fill in a password.") }; i = Item(e: f, role: x.role, label: "", dialog: false, cancel: false) } else { i = try item(n) }
        guard ["AXTextField", "AXTextArea", "AXComboBox"].contains(i.role) else { throw Problem("Text can only be typed into a text field or text area.") }
        _ = set(i.e, "AXFocused", kCFBooleanTrue); let before = get(i.e, "AXValue") as? String ?? ""
        if i.role == "AXTextArea" { // what is there already stays: new text goes to the end
            var end = CFRange(location: (before as NSString).length, length: 0); if let r = AXValueCreate(.cfRange, &end) { _ = set(i.e, "AXSelectedTextRange", r) }
            _ = set(i.e, "AXSelectedText", text as CFString); if (get(i.e, "AXValue") as? String ?? "") != before { return }
        }
        let want = i.role == "AXTextArea" ? before + text : text; if settable(i.e, "AXValue"), set(i.e, "AXValue", want as CFString) { usleep(80_000); if get(i.e, "AXValue") as? String == want { return } }
        if i.role != "AXTextArea", !before.isEmpty { try front { self.post(0, .maskCommand); usleep(60_000); self.write(text) } } else { try front { self.write(text) } } // Command-A first, so it replaces
    }
    private func write(_ text: String) {
        let u = Array(text.utf16); for at in stride(from: 0, to: u.count, by: 16) { let part = Array(u[at..<min(at + 16, u.count)]); for down in [true, false] { let e = CGEvent(keyboardEventSource: nil, virtualKey: 0, keyDown: down); e?.flags = []; e?.keyboardSetUnicodeString(stringLength: part.count, unicodeString: part); e?.postToPid(app.processIdentifier) }; usleep(15_000) }
    }
    private func post(_ code: CGKeyCode, _ flags: CGEventFlags) { for down in [true, false] { let e = CGEvent(keyboardEventSource: nil, virtualKey: code, keyDown: down); e?.flags = flags; e?.postToPid(app.processIdentifier); usleep(10_000) } }
    // Keys only reach an app that is in front. So it comes to the front for a moment, and what was there comes back.
    private func front(_ work: () -> Void) throws {
        let was = NSWorkspace.shared.frontmostApplication, mine = was?.processIdentifier == app.processIdentifier
        if !mine { _ = set(root, "AXFrontmost", kCFBooleanTrue); for _ in 0..<20 { if get(root, "AXFrontmost") as? Bool == true { break }; usleep(50_000) }; if get(root, "AXFrontmost") as? Bool != true { throw Problem("The app could not be brought to the front, so no key was pressed.") } }
        work(); usleep(120_000); if !mine, let was { _ = set(AXUIElementCreateApplication(was.processIdentifier), "AXFrontmost", kCFBooleanTrue) }
    }
    static let codes: [String: CGKeyCode] = ["return": 36, "enter": 36, "tab": 48, "space": 49, "delete": 51, "backspace": 51, "escape": 53, "esc": 53, "left": 123, "right": 124, "down": 125, "up": 126, "home": 115, "end": 119, "pageup": 116, "pagedown": 121,
        "a": 0, "s": 1, "d": 2, "f": 3, "h": 4, "g": 5, "z": 6, "x": 7, "c": 8, "v": 9, "b": 11, "q": 12, "w": 13, "e": 14, "r": 15, "y": 16, "t": 17, "1": 18, "2": 19, "3": 20, "4": 21, "6": 22, "5": 23, "=": 24, "9": 25, "7": 26, "-": 27, "8": 28, "0": 29, "o": 31, "u": 32, "i": 34, "p": 35, "l": 37, "j": 38, "k": 40, ",": 43, "/": 44, "n": 45, "m": 46, ".": 47]
    func key(_ combo: String) throws {
        let parts = combo.lowercased().replacingOccurrences(of: " ", with: "").split(separator: "+").map(String.init); guard let last = parts.last, let code = Hand.codes[last] else { throw Problem("There is no key \"\(combo)\". Use one such as return, escape, tab, down or cmd+s.") }
        var f: CGEventFlags = []; for m in parts.dropLast() { switch m { case "cmd", "command": f.insert(.maskCommand); case "shift": f.insert(.maskShift); case "alt", "option", "opt": f.insert(.maskAlternate); case "ctrl", "control": f.insert(.maskControl); default: throw Problem("\"\(m)\" is not a key to hold. Use cmd, shift, option or ctrl.") } }
        if f.isEmpty, code == 36, let e = element(get(root, "AXFocusedUIElement")), actions(e).contains("AXConfirm"), act(e, "AXConfirm") == .success { return }
        if f.isEmpty, code == 53, let w = window, let c = element(get(w, "AXCancelButton")), act(c, "AXPress") == .success { return }
        try front { self.post(code, f) }
    }
    func menu(_ path: String) throws -> [String]? {
        func plain(_ s: String) -> String { s.lowercased().replacingOccurrences(of: "…", with: "").replacingOccurrences(of: "...", with: "").trimmingCharacters(in: .whitespaces) }
        let want = path.split(separator: ">").map { plain(String($0)) }.filter { !$0.isEmpty }; guard !want.isEmpty else { throw Problem("Give a menu, such as File or File > Save.") }
        guard let bar = element(get(root, "AXMenuBar")) else { throw Problem("This app has no menus.") }
        var here = Info(bar).children, at: El = bar
        for (n, w) in want.enumerated() {
            let all = here.map { ($0, Info($0)) }.filter { !$0.1.text("AXTitle").isEmpty }, names = all.map { $0.1.text("AXTitle") }.filter { $0 != "Apple" }
            guard w != "apple", w != "services", let hit = all.first(where: { plain($0.1.text("AXTitle")) == w }) ?? (all.filter { plain($0.1.text("AXTitle")).hasPrefix(w) }.count == 1 ? all.first { plain($0.1.text("AXTitle")).hasPrefix(w) } : nil) else { throw Problem("There is no \"\(w)\" there. There is: \(names.joined(separator: ", ")).") }
            at = hit.0; here = hit.1.children.flatMap { let x = Info($0); return x.role == "AXMenu" ? x.children : [$0] }
            if n == want.count - 1, !here.isEmpty { return here.map { Info($0) }.filter { !$0.text("AXTitle").isEmpty && $0.text("AXTitle") != "Services" }.map { $0.text("AXTitle") + ($0.enabled ? "" : " (greyed out)") } }
            if n == want.count - 1, !hit.1.enabled { throw Problem("\"\(hit.1.text("AXTitle"))\" is greyed out, so it cannot be used now.") }
        }
        let r = act(at, "AXPress"); if r != .success, r != .cannotComplete { throw Problem("That menu could not be used.") }; return nil
    }
    // What one part of the window shows now, without the numbers.
    private func shows(_ e: El) -> [String] {
        let keep = (lines, left, items); defer { (lines, left, items) = keep }; lines = []; left = 0; until = Date().addingTimeInterval(2); let i = Info(e); for c in i.children { walk(c, Info(c), i.frame ?? .infinite, false, false, 1) }
        return lines.map { $0.replacingOccurrences(of: "[0-9]+ (?=[a-z ]+ \"|part)", with: "", options: .regularExpression) }
    }
    // One page further, so that something of what was there stays in sight. Not every app says how long its content is,
    // so a step that went too far is taken back by half until the two views touch.
    private func page(_ x: El, _ bar: El, _ down: Bool) -> Bool {
        let at = Info(bar).number ?? 0, before = Set(shows(x)); var step = 0.5, best: Double?; if down ? at >= 0.999 : at <= 0.001 { return false }
        let rows = (get(x, "AXRows") ?? Info(x).children.lazy.compactMap { get($0, "AXRows") }.first) as? [AnyObject]; if let rows, rows.count > before.count, !before.isEmpty { step = min(0.5, Double(before.count) / Double(rows.count - before.count)) }
        for _ in 0..<9 {
            let to = max(0, min(1, at + (down ? step : -step))); guard set(bar, "AXValue", NSNumber(value: to)) else { return false }; usleep(90_000); let now = Set(shows(x)); best = to
            if before.isEmpty || !now.isDisjoint(with: before) { return now != before || to == 0 || to == 1 }; step /= 2
        }
        return best != nil
    }
    // `way` is up, down, top, end, or words to look for.
    func scroll(_ n: Int?, _ way: String) throws {
        let up = way.hasPrefix("up") || (n ?? 0) < 0, start = n.flatMap { items[$0]?.e } ?? items.values.first { $0.role == "AXScrollArea" }?.e; var part: (El, El)?, e = start
        for _ in 0..<12 { guard let x = e else { break }; if let bar = element(get(x, "AXVerticalScrollBar")), Info(bar).number != nil { part = (x, bar); break }; e = element(get(x, "AXParent")) }
        if part == nil, let x = items.values.first(where: { $0.role == "AXScrollArea" })?.e, let bar = element(get(x, "AXVerticalScrollBar")) { part = (x, bar) }
        guard let (x, bar) = part else { throw Problem("Nothing in this window scrolls.") }
        if way.hasPrefix("top") || way.hasPrefix("end") || way.hasPrefix("bottom") { _ = set(bar, "AXValue", NSNumber(value: way.hasPrefix("top") ? 0 : 1)); return }
        if way.isEmpty || up || way.hasPrefix("down") { if !page(x, bar, !up) { throw Problem("It is already at the \(up ? "top" : "end").") }; return }
        func there() -> Bool { shows(x).contains { $0.range(of: "\\b" + NSRegularExpression.escapedPattern(for: way) + "\\b", options: [.regularExpression, .caseInsensitive]) != nil } }
        // From here to the end, and then from the top. A very long list takes more than one go.
        if there() { return }; let was = Info(bar).number ?? 0, end = Date().addingTimeInterval(14); var again = was <= 0.001
        while Date() < end {
            if page(x, bar, true), !(again && was > 0.001 && (Info(bar).number ?? 0) > was) { if there() { return }; continue }
            if again { _ = set(bar, "AXValue", NSNumber(value: was)); throw Problem("\"\(way)\" is nowhere in that part.") }; again = true; _ = set(bar, "AXValue", NSNumber(value: 0)); usleep(90_000); if there() { return }
        }
        throw Problem("\"\(way)\" was not found so far. Scroll to it again to look further.")
    }
}

// ---- Apps

let places = ["/Applications", "/Applications/Utilities", "/System/Applications", "/System/Applications/Utilities", NSHomeDirectory() + "/Applications"]
@MainActor func running() -> [NSRunningApplication] { NSWorkspace.shared.runningApplications.filter { $0.activationPolicy == .regular && !$0.isTerminated } }
func about(_ url: URL?, _ name: String, _ id: String, _ on: Bool) -> [String: Any] { ["name": name, "id": id, "running": on, "path": url?.path ?? "", "kind": url.flatMap { Bundle(url: $0)?.infoDictionary?["LSApplicationCategoryType"] as? String } ?? ""] }
@MainActor func find(_ name: String) throws -> [String: Any] {
    let want = name.lowercased().replacingOccurrences(of: ".app", with: "").trimmingCharacters(in: .whitespaces), all = running()
    if let a = all.first(where: { $0.localizedName?.lowercased() == want || $0.bundleIdentifier?.lowercased() == want }) { return about(a.bundleURL, a.localizedName ?? name, a.bundleIdentifier ?? "", true) }
    // Only apps that were installed are started. One in a project folder may have been made by the model, and would run outside its sandbox.
    for d in places { for f in (try? FileManager.default.contentsOfDirectory(atPath: d)) ?? [] where f.lowercased() == want + ".app" { let u = URL(fileURLWithPath: d + "/" + f); if let b = Bundle(url: u), let id = b.bundleIdentifier { return about(u, String(f.dropLast(4)), id, false) } } }
    throw Problem("There is no app called \"\(name)\". Open now: \(all.compactMap(\.localizedName).sorted().joined(separator: ", ")).")
}
// A picture of the front window of one program, also when something lies over it.
@MainActor func see(_ pids: Set<pid_t>) async throws -> String {
    guard CGPreflightScreenCaptureAccess() else { throw Problem("macOS does not allow it yet.") }; _ = NSApplication.shared
    if (CGSessionCopyCurrentDictionary() as? [String: Any])?["CGSSessionScreenIsLocked"] as? Bool == true { throw Problem("The Mac is locked, so no window can be looked at now. That says nothing about the program. Go on without it and tell the person.") }
    func area(_ w: SCWindow) -> CGFloat { w.frame.width * w.frame.height }
    let mine = try await SCShareableContent.excludingDesktopWindows(true, onScreenWindowsOnly: false).windows.filter { w in w.windowLayer == 0 && w.frame.width > 40 && w.frame.height > 40 && w.owningApplication.map { pids.contains($0.processID) } == true }
    guard let w = mine.first(where: { $0.isActive }) ?? mine.filter(\.isOnScreen).max(by: { area($0) < area($1) }) ?? mine.max(by: { area($0) < area($1) }) else { throw Problem("It has no window open now.") }
    let c = SCStreamConfiguration(), scale = min(2, 1200 / max(w.frame.width, w.frame.height)); c.width = Int(w.frame.width * scale); c.height = Int(w.frame.height * scale); c.showsCursor = false; c.ignoreShadowsSingleWindow = true
    let i = try await SCScreenshotManager.captureImage(contentFilter: SCContentFilter(desktopIndependentWindow: w), configuration: c)
    guard let d = NSBitmapImageRep(cgImage: i).representation(using: .png, properties: [:]) else { throw Problem("The picture could not be made.") }; return d.base64EncodedString()
}
var hands: [String: Hand] = [:]
@MainActor func hand(_ id: String) async throws -> Hand {
    if let h = hands[id], !h.app.isTerminated { return h }
    if let a = running().first(where: { $0.bundleIdentifier == id }) { let h = Hand(a); hands[id] = h; return h }
    guard let u = NSWorkspace.shared.urlForApplication(withBundleIdentifier: id), places.contains(u.deletingLastPathComponent().path) else { throw Problem("That app is not installed.") }
    let c = NSWorkspace.OpenConfiguration(); c.activates = false; c.addsToRecentItems = false
    let a = try await NSWorkspace.shared.openApplication(at: u, configuration: c); for _ in 0..<40 { if a.isFinishedLaunching { break }; try? await Task.sleep(for: .milliseconds(100)) }
    let h = Hand(a); hands[id] = h; for _ in 0..<20 { if h.window != nil { break }; try? await Task.sleep(for: .milliseconds(100)) }; return h
}
@MainActor func answer(_ q: [String: Any]) async throws -> [String: Any] {
    let what = q["do"] as? String ?? "", n = (q["number"] as? NSNumber)?.intValue, text = q["text"] as? String ?? ""
    if what == "may" { return ["may": AXIsProcessTrustedWithOptions(["AXTrustedCheckOptionPrompt": q["ask"] as? Bool ?? false] as CFDictionary)] }
    if what == "find" { return try find(q["app"] as? String ?? "") }
    if what == "maysee" { return ["may": CGPreflightScreenCaptureAccess() || (q["ask"] as? Bool == true && CGRequestScreenCaptureAccess())] }
    if what == "see" {
        if let p = q["pids"] as? [NSNumber] { return ["png": try await see(Set(p.map(\.int32Value)))] }
        let id = q["id"] as? String ?? ""; guard let a = running().first(where: { $0.bundleIdentifier == id }) else { throw Problem("That app is not open. Look at it with the computer tool first.") }; return ["png": try await see([a.processIdentifier])]
    }
    guard AXIsProcessTrusted() else { throw Problem("macOS does not allow it yet.") }
    let h = try await hand(q["id"] as? String ?? ""); var more: [String]?
    switch what {
    case "look": break
    case "click": try h.click(n, q["was"] as? String)
    case "type": try h.type(n, text)
    case "key": try h.key(text)
    case "menu": more = try h.menu(text)
    case "scroll": try h.scroll(n, text.lowercased())
    default: throw Problem("There is no \"\(what)\".")
    }
    // Wait until the window stops changing, but not for one that always moves.
    if what != "look" { try? await Task.sleep(for: .milliseconds(150)) }; var r = h.look(); let end = Date().addingTimeInterval(1.5)
    while what != "look", Date() < end { try? await Task.sleep(for: .milliseconds(150)); let x = h.look(), same = x["lines"] as? [String] == r["lines"] as? [String]; r = x; if same { break } }
    if let more { r["menu"] = more }; return r
}

@main struct Main {
    static func main() async {
        // Never from inside the sandbox that model-written commands run in.
        guard sandboxed(getpid(), nil, 0) == 0 else { exit(77) }
        // macOS asks whoever started a program whether it may control apps. This makes it stand on its own instead.
        if getenv("PATCHLING_HANDS") == nil {
            setenv("PATCHLING_HANDS", "1", 1); var a: posix_spawnattr_t?; posix_spawnattr_init(&a); posix_spawnattr_setflags(&a, Int16(POSIX_SPAWN_SETEXEC)); _ = disclaim(&a, 1)
            var args = CommandLine.arguments.map { strdup($0) } + [nil]; posix_spawn(nil, Bundle.main.executablePath!, nil, &a, &args, environ); exit(78)
        }
        for await l in FileHandle.standardInput.bytes.lines.results() {
            guard let q = (try? JSONSerialization.jsonObject(with: Data(l.utf8))) as? [String: Any] else { continue }
            var r: [String: Any]; do { r = try await answer(q) } catch { r = ["error": (error as? Problem)?.text ?? error.localizedDescription] }
            r["n"] = q["n"] ?? 0; if let d = try? JSONSerialization.data(withJSONObject: r) { FileHandle.standardOutput.write(d + Data("\n".utf8)) }
        }
    }
}
extension AsyncSequence where Element == String { func results() -> AsyncStream<String> { AsyncStream { c in Task { do { for try await l in self { c.yield(l) } } catch {}; c.finish() } } } }
