import SwiftUI

struct Job: Decodable, Identifiable, Equatable {
    struct Entry: Decodable, Equatable { var t: Double, kind: String, text: String, stage: String? }
    var id: String, repo: String, number: Int, status: String, title: String?
    var url: String?, error: String?, summary: String?, prTitle: String?, pr: String?
    var confirmed: String?, stage: String?
    var tests: String?, baseline: String?, check: String?, needs: String?, files: [String]?, diff: String?, last: String?
    var problem: String?, changes: String?, held: String?, auto: Bool?, foreign: Bool?, random: Bool?, online: Bool?, outOfScope: Bool?, blocked: String?, shared: String?, prState: String?, outcome: String?, created: Double?, closed: Double?, warning: String?, workedMs: Double?, log: [Entry]?

    var name: String { title.flatMap { $0.isEmpty ? nil : $0 } ?? "Issue \(number)" }
    // Picked at random from someone else's public project, so it is kept apart from the person's own.
    var fromOnline: Bool { online == true || (random == true && foreign == true) }
    var isClosed: Bool { status == "done" || status == "discarded" }
    var active: Bool { ["queued", "running", "publishing"].contains(status) }
    var label: String {
        if status == "gave_up", outOfScope == true { return "Out of scope" }
        if status == "done" { return ["merged": "Merged", "closed": "Pull request closed"][prState ?? ""] ?? "Draft PR open" }
        return ["queued": "Waiting", "running": "Working", "review": "Ready to review", "publishing": "Opening pull request",
         "discarded": "Discarded", "gave_up": "Could not fix", "failed": "Failed", "stopped": "Stopped"][status] ?? status
    }
    var symbol: String {
        if status == "done" { return ["merged": "checkmark.circle.fill", "closed": "xmark.circle"][prState ?? ""] ?? "arrow.triangle.branch" }
        return ["queued": "clock", "running": "hammer", "review": "eye", "publishing": "arrow.up", "discarded": "trash",
         "gave_up": "questionmark", "failed": "exclamationmark.triangle", "stopped": "stop.circle.fill"][status] ?? "circle"
    }
    var tint: Color { status == "review" || (status == "done" && prState != "closed") ? .green : ["failed", "gave_up"].contains(status) ? .orange : .secondary }
}
struct Repo: Decodable, Identifiable, Hashable { var name: String, issues: Int, pushed: String; var id: String { name } }
struct Issue: Decodable, Identifiable { var number: Int, title: String; var id: Int { number } }
struct RepoOptions: Decodable { var watch: Bool?, setup: String?, test: String? }
struct ServerState: Decodable {
    struct Model: Decodable { var state: String, memoryGB: Double, peakGB: Double, name: String, id: String, gpu: Double?, cpu: Double?, otherGPU: Double?, onGPU: Double?, helping: HelperLive?
        // Same wording as `ollama ps`.
        var processor: String? {
            guard let g = onGPU else { return nil }
            return g >= 100 ? "100% GPU" : g <= 0 ? "100% CPU" : "\(Int(100 - g))%/\(Int(g))% CPU/GPU"
        }
    }
    // How long a conversation fits at a given limit. Same sum as contextFor in memory.js.
    struct Room: Decodable {
        var baseGB: Double
        var perToken: Double
        var most: Double
        func tokens(at limit: Double) -> Int { Int((min(most, max(4000, (limit * 0.97 - baseGB) / perToken)) / 1000).rounded()) * 1000 }
    }
    struct Bench: Decodable { var running: Bool, name: String, index: Int, total: Int, note: String }
    struct Download: Decodable {
        var id: String?
        var name: String
        var done: Double
        var total: Double
        var problem: String
    }
    struct Library: Decodable { var local: Int, shared: Int, status: String }
    struct Worker: Decodable { var paused: Bool, waiting: String, current: String?, watchError: String? }
    struct Settings: Decodable { var memoryCapGB: Double, pluggedInOnly: Bool, autoPR: Bool, autoRandom: Bool?, library: String, label: String, repos: [String: RepoOptions] }
    var model: Model, worker: Worker, caffeine: Bool, room: Room, bench: Bench, download: Download, library: Library, maxMemoryGB: Double, comfortGB: Double, leastGB: Double, settings: Settings, jobs: [Job]
}
struct Failure: LocalizedError { var errorDescription: String? }
private struct ErrorBody: Decodable { var error: String }
struct Empty: Decodable {}
enum Selection: Hashable { case job(String), repo(String), models, history }
struct Account: Decodable { var user: String?, error: String? }

@MainActor @Observable final class Store {
    static let shared = Store()
    var state: ServerState?
    var repos: [Repo] = []
    var repoError: String?
    var selection: Selection?
    var alert: String?
    var account: Account?
    var signingIn = false
    var fatal: String?

    @ObservationIgnored private var base: URL?
    @ObservationIgnored private var token = ""
    @ObservationIgnored private var output = ""
    @ObservationIgnored private let server = Process()
    @ObservationIgnored private let hold = Pipe()
    @ObservationIgnored private let out = Pipe()

    var jobs: [Job] { state?.jobs ?? [] }
    var openJobs: [Job] { jobs.filter { !$0.isClosed } }
    var history: [Job] { jobs.filter(\.isClosed).sorted { ($0.closed ?? $0.created ?? 0) > ($1.closed ?? $1.created ?? 0) } }
    var reviewCount: Int { jobs.filter { $0.status == "review" }.count }
    var paused: Bool { state?.worker.paused ?? false }
    var statusText: String {
        guard let s = state else { return fatal ?? "Starting" }
        if !s.worker.waiting.isEmpty { return s.worker.waiting }
        if s.model.state == "loading" { return "Loading the model" }
        if let j = jobs.first(where: { $0.id == s.worker.current }) { return "Working on \(j.repo) #\(j.number)" }
        return s.model.state == "unloaded" ? "Idle, using no model memory" : "Idle, unloading soon"
    }

    func start() {
        guard let node = ["/opt/homebrew/bin/node", "/usr/local/bin/node"].first(where: FileManager.default.isExecutableFile) else {
            fatal = "Node.js was not found. Install it with: brew install node"; return
        }
        server.executableURL = URL(fileURLWithPath: node)
        server.arguments = [Bundle.main.resourcePath! + "/app/src/server.js"]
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
        if UserDefaults.standard.bool(forKey: "claudeCheck"), let k = ClaudeKey.read() { Task { await send("use-claude", ["key": k]) } }
        Task { await loadAccount(); await loadRepos() }
        Task { while !Task.isCancelled { await refresh(); try? await Task.sleep(for: .seconds(2)) } }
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
    func refresh() async { if let s: ServerState = try? await call("state") { state = s } }
    func loadAccount() async { account = try? await call("account") }
    func loadRepos() async {
        do {
            let r: [Repo] = try await call("repos")
            repos = r.sorted { ($0.issues > 0 ? 1 : 0, $0.pushed) > ($1.issues > 0 ? 1 : 0, $1.pushed) }
            repoError = nil
        } catch { repoError = error.localizedDescription }
    }
    @discardableResult func send(_ path: String, _ body: [String: Any]) async -> Bool {
        do { let _: Empty = try await call(path, body: body); await refresh(); return true } catch { alert = error.localizedDescription; await refresh(); return false }
    }
    // Finding one can take a few seconds, so the button shows it is busy.
    var finding = false
    func random(repo: String? = nil, anywhere: Bool = false) async {
        struct New: Decodable { var id: String }
        guard !finding else { return }
        finding = true; defer { finding = false }
        var body: [String: Any] = ["where": anywhere ? "public" : "mine"]
        if let repo { body["repo"] = repo }
        do { let n: New = try await call("random", body: body); await refresh(); selection = .job(n.id) } catch { alert = error.localizedDescription }
    }
    func fix(_ repo: String, _ number: Int, _ title: String, replacing old: Job? = nil, anyway: Bool = false) async {
        struct New: Decodable { var id: String }
        do {
            let n: New = try await call("fix", body: ["repo": repo, "number": number, "title": title, "anyway": anyway, "random": old?.random == true, "online": old?.fromOnline == true])
            if let old { let _: Empty = try await call("delete", body: ["id": old.id]) }
            await refresh(); selection = .job(n.id)
        } catch { alert = error.localizedDescription }
    }
    func delete(_ id: String) async { if await send("delete", ["id": id]), selection == .job(id) { selection = .history } }
    func discard(_ id: String) async { if await send("discard", ["id": id]), selection == .job(id) { selection = nil } }
}
