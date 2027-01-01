import SwiftUI

struct Chat: Decodable, Identifiable, Equatable {
    var id: String, folder: String, title: String, updated: Double, mode: String, status: String, doing: String, canUndo: Bool, loop: String, using: String
    var name: String { title.isEmpty ? "New chat" : title }
    var folderName: String { (folder as NSString).lastPathComponent }
    var symbol: String { ["working": "hammer", "asking": "hand.raised"][status] ?? "bubble.left" }
}
struct Item: Decodable, Identifiable, Equatable {
    var i: Int, v: Int, kind: String, text: String, name: String?, state: String?, result: String?, file: String?, added: Bool?, undone: Bool?, waiting: Bool?, internet: Bool?, pictures: [String]?
    var id: Int { i }
}
struct Question: Decodable, Equatable { var id: String, kind: String, title: String, always: String?, command: String?, options: [String]?, note: String? }
struct Todo: Decodable, Equatable { var text: String, status: String }
struct BackTask: Decodable, Equatable, Identifiable { var id: String, command: String, state: String }
struct Command: Decodable, Equatable { var name: String, note: String, hint: String }
struct ChatState: Decodable { var v: Int, chat: Chat, pending: Question?, used: Int, limit: Int, count: Int, items: [Item], todos: [Todo], tasks: [BackTask] }

// What it may do by itself. Icon and name say the same thing, so nothing depends on colour.
enum Mode: String, CaseIterable, Identifiable {
    case ask, edits, plan, auto
    var id: String { rawValue }
    var name: String { switch self { case .ask: "Ask First"; case .edits: "Allow Changes"; case .plan: "Plan Only"; case .auto: "Work Alone" } }
    var symbol: String { switch self { case .ask: "hand.raised"; case .edits: "pencil"; case .plan: "list.bullet.clipboard"; case .auto: "figure.walk.motion" } }
    var note: String {
        switch self {
        case .ask: "Asks before it changes a file or runs a command"
        case .edits: "Changes files by itself, and asks before it runs a command"
        case .plan: "Only looks around and makes a plan"
        case .auto: "Does everything by itself and never stops to ask"
        }
    }
}

struct EngineState: Decodable {
    struct Model: Decodable { var state: String, memoryGB: Double, name: String, id: String, otherGPU: Double?, onGPU: Double?, speed: Double?, waitingFor: String
        // Same wording as `ollama ps`.
        var processor: String? {
            guard let g = onGPU else { return nil }
            return g >= 100 ? "100% GPU" : g <= 0 ? "100% CPU" : "\(Int(100 - g))%/\(Int(g))% CPU/GPU"
        }
    }
    // How long a chat fits at a given limit. Same sum as contextFor in memory.js, or the real figure once it is known.
    struct Room: Decodable {
        var baseGB: Double
        var perToken: Double
        var most: Double
        func tokens(at limit: Double) -> Int { Int(((perToken > 0 ? min(most, max(4000, (limit * 0.97 - baseGB) / perToken)) : most) / 1000).rounded()) * 1000 }
    }
    struct Download: Decodable {
        var id: String?
        var name: String
        var done: Double
        var total: Double
        var problem: String
    }
    struct Trials: Decodable { var running: Bool, kind: String, id: String, name: String, index: Int, total: Int, task: String, at: Int, of: Int, note: String }
    struct Settings: Decodable { var memoryCapGB: Double, mode: String, think: Bool, idleSeconds: Double, style: String, custom: String, computer: Bool, apps: [App]; struct App: Decodable, Identifiable, Equatable { var id: String, name: String } }
    struct Folder: Decodable, Identifiable, Equatable { var path: String, name: String, there: Bool, allowed: [String]; var id: String { path } }
    // The model on the team's own server, and whether this app may go online.
    struct Server: Decodable, Equatable { var url: String, name: String, context: Int, sees: Bool, inUse: Bool }
    struct Internet: Decodable, Equatable { var blocked: Bool, locked: Bool, server: String, problem: String }
    var server: Server?, internet: Internet, accessories: [Accessory]
    var model: Model, caffeine: Bool, room: Room, download: Download, trials: Trials, maxMemoryGB: Double, comfortGB: Double, leastGB: Double, settings: Settings, folders: [Folder], chats: [Chat]
}
struct Failure: LocalizedError { var errorDescription: String? }
private struct ErrorBody: Decodable { var error: String }
struct Empty: Decodable {}
enum Selection: Hashable { case chat(String), models, accessories }

@MainActor @Observable final class Store {
    static let shared = Store()
    var state: EngineState?
    var selection: Selection?
    var alert: String?
    var fatal: String?
    var drafts: [String: String] = [:]
    var pictures: [String: [Data]] = [:] // pasted, and not sent yet
    var composing = false
    var starting = false // the window to start a new project
    var cloning = false // the window to get a repository from GitHub

    @ObservationIgnored private var base: URL?
    @ObservationIgnored private var token = ""
    @ObservationIgnored private var output = ""
    @ObservationIgnored private let server = Process()
    @ObservationIgnored private let hold = Pipe()
    @ObservationIgnored private let out = Pipe()

    var chats: [Chat] { state?.chats ?? [] }
    var asking: [Chat] { chats.filter { $0.status == "asking" } }
    var current: Chat? { if case .chat(let id) = selection { chats.first { $0.id == id } } else { nil } }
    var statusText: String {
        guard let s = state else { return fatal ?? "Starting" }
        if let c = asking.first { return "“\(c.name)” is waiting for you" }
        if let c = chats.first(where: { $0.status == "working" }) { return c.doing.isEmpty ? "Working" : c.doing }
        return s.model.state == "unloaded" ? "Idle, using no model memory" : "Idle, the model stays ready for a while"
    }

    func start() {
        watchPaste()
        guard let node = ["/opt/homebrew/bin/node", "/usr/local/bin/node"].first(where: FileManager.default.isExecutableFile) else {
            fatal = "Node.js was not found. Install it with: brew install node"; return
        }
        server.executableURL = URL(fileURLWithPath: node)
        server.arguments = [Bundle.main.resourcePath! + "/app/src/code/start.js"]
        server.environment = ProcessInfo.processInfo.environment.merging(["PATCHLING_PARENT": "1"]) { $1 }
        // The server quits when this pipe closes, so it can never outlive the app.
        server.standardInput = hold; server.standardOutput = out; server.standardError = out
        out.fileHandleForReading.readabilityHandler = { h in
            let s = String(decoding: h.availableData, as: UTF8.self)
            if s.isEmpty { h.readabilityHandler = nil; return }
            Task { @MainActor in self.read(s) }
        }
        server.terminationHandler = { _ in Task { @MainActor in self.fatal = self.output.isEmpty ? "The engine stopped." : String(self.output.suffix(300)); self.state = nil } }
        do { try server.run() } catch { fatal = error.localizedDescription }
    }
    func shutdown() {
        server.terminationHandler = nil
        if server.isRunning { server.terminate(); server.waitUntilExit() }
    }
    private func read(_ s: String) {
        output = String((output + s).suffix(4000))
        guard base == nil, let r = output.range(of: "http://\\S+#[0-9a-f]{48}", options: .regularExpression), let u = URL(string: String(output[r])) else { return }
        base = URL(string: "/api/", relativeTo: u); token = u.fragment ?? ""
        output = ""
        Task { await refresh(); if selection == nil, let c = chats.first { selection = .chat(c.id) } }
        Task { while !Task.isCancelled { try? await Task.sleep(for: .seconds(1.5)); await refresh() } }
    }

    func call<T: Decodable>(_ path: String, query: [String: String] = [:], body: [String: Any]? = nil) async throws -> T {
        guard let base, var c = URLComponents(url: base.appending(path: path), resolvingAgainstBaseURL: true) else { throw Failure(errorDescription: "The engine is not running.") }
        if !query.isEmpty { c.queryItems = query.map { URLQueryItem(name: $0, value: $1) } }
        var r = URLRequest(url: c.url!, timeoutInterval: 300)
        r.setValue(token, forHTTPHeaderField: "x-token")
        if let body { r.httpMethod = "POST"; r.httpBody = try JSONSerialization.data(withJSONObject: body) }
        let (data, res) = try await URLSession.shared.data(for: r)
        guard (res as? HTTPURLResponse)?.statusCode == 200 else { throw Failure(errorDescription: (try? JSONDecoder().decode(ErrorBody.self, from: data))?.error ?? "Something went wrong.") }
        return try JSONDecoder().decode(T.self, from: data)
    }
    func refresh() async {
        let before = Set(asking.map(\.id))
        if let s: EngineState = try? await call("state") { state = s }
        // Someone who is doing something else sees in the Dock that a chat needs an answer.
        HandsBar.shared.show(chats.first { !$0.using.isEmpty })
        NSApp.dockTile.badgeLabel = asking.isEmpty ? nil : String(asking.count)
        if !NSApp.isActive, asking.contains(where: { !before.contains($0.id) }) { NSApp.requestUserAttention(.informationalRequest) }
    }
    // What a person typed. A command may lead to another chat, or put an earlier message back in the box.
    func say(_ text: String, _ pictures: [Data] = [], in chat: String) async -> Bool {
        struct Reply: Decodable { var id: String?; var draft: String? }
        do {
            let r: Reply = try await call("send", body: ["id": chat, "text": text, "pictures": pictures.map { $0.base64EncodedString() }]); await refresh()
            if let d = r.draft { drafts[chat] = d }
            if let i = r.id { selection = .chat(i) }
            return true
        } catch { alert = error.localizedDescription; await refresh(); return false }
    }
    func goBack(_ chat: String, to item: Int, _ what: String) async {
        struct Reply: Decodable { var text: String; var pictures: [String]? }
        do { let r: Reply = try await call("rewind", body: ["id": chat, "at": item, "what": what]); if what != "files" { drafts[chat] = r.text; pictures[chat] = (r.pictures ?? []).compactMap { FileManager.default.contents(atPath: $0) } }; await refresh() } catch { alert = error.localizedDescription }
    }
    // A text field takes no pictures, so Command-V is caught before it gets there. Text is pasted as always.
    func watchPaste() {
        NSEvent.addLocalMonitorForEvents(matching: .keyDown) { e in
            guard e.modifierFlags.intersection([.command, .shift, .option, .control]) == .command, e.charactersIgnoringModifiers == "v" else { return e }
            return MainActor.assumeIsolated { self.pastePictures() } ? nil : e
        }
    }
    private func pastePictures() -> Bool {
        guard composing, case .chat(let id) = selection else { return false }
        let new = Self.picturesIn(.general); if new.isEmpty { return false }
        if (pictures[id] ?? []).count + new.count > 5 { alert = "Send at most 5 pictures at once."; return true }
        pictures[id, default: []] += new; return true
    }
    static func picturesIn(_ b: NSPasteboard) -> [Data] {
        let files = (b.readObjects(forClasses: [NSURL.self], options: [.urlReadingFileURLsOnly: true]) as? [URL]) ?? []
        if !files.isEmpty { return files.compactMap { CGImageSourceCreateWithURL($0 as CFURL, nil).flatMap(small) } }
        // Copied text can come with a picture of itself. A picture from a web page can come with its address.
        if let s = b.string(forType: .string), !s.isEmpty, s.contains(where: \.isWhitespace) || !s.hasPrefix("http") { return [] }
        return [.png, .tiff].lazy.compactMap { b.data(forType: $0) }.first.flatMap { CGImageSourceCreateWithData($0 as CFData, nil) }.flatMap(small).map { [$0] } ?? []
    }
    // The size a vision model can use, the right way up.
    private static func small(_ s: CGImageSource) -> Data? {
        let o: [CFString: Any] = [kCGImageSourceCreateThumbnailFromImageAlways: true, kCGImageSourceCreateThumbnailWithTransform: true, kCGImageSourceThumbnailMaxPixelSize: 1200]
        return CGImageSourceCreateThumbnailAtIndex(s, 0, o as CFDictionary).flatMap { NSBitmapImageRep(cgImage: $0).representation(using: .png, properties: [:]) }
    }
    func fork(_ chat: String, at item: Int? = nil) async {
        struct New: Decodable { var id: String }
        do { let n: New = try await call("fork", body: item.map { ["id": chat, "at": $0] } ?? ["id": chat]); await refresh(); selection = .chat(n.id) } catch { alert = error.localizedDescription }
    }
    func copyText(_ chat: String) async {
        struct Whole: Decodable { var text: String }
        do { let w: Whole = try await call("text", query: ["id": chat]); NSPasteboard.general.clearContents(); NSPasteboard.general.setString(w.text, forType: .string) } catch { alert = error.localizedDescription }
    }
    @discardableResult func send(_ path: String, _ body: [String: Any]) async -> Bool {
        do { let _: Empty = try await call(path, body: body); await refresh(); return true } catch { alert = error.localizedDescription; await refresh(); return false }
    }

    func newChat(in folder: String) async {
        struct New: Decodable { var id: String }
        // An empty chat in this folder is as good as a new one.
        if let c = chats.first(where: { $0.folder == folder && $0.title.isEmpty }) { selection = .chat(c.id); return }
        do { let n: New = try await call("chat", body: ["folder": folder]); await refresh(); selection = .chat(n.id) } catch { alert = error.localizedDescription }
    }
    func newChat() { if let f = current?.folder ?? state?.folders.first(where: \.there)?.path { Task { await newChat(in: f) } } else { openFolder() } }
    func openFolder() {
        let p = NSOpenPanel()
        p.canChooseDirectories = true; p.canChooseFiles = false; p.canCreateDirectories = true; p.prompt = "Open"
        p.message = "Pick the folder of one project. That folder is all it can change."
        if p.runModal() == .OK, let u = p.url { Task { await newChat(in: u.path) } }
    }
    func delete(_ c: Chat) async { if await send("delete", ["id": c.id]), selection == .chat(c.id) { selection = nil } }
}
