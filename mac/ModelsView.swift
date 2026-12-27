import SwiftUI

struct Overview: Decodable {
    struct Model: Decodable, Identifiable {
        var id: String, name: String, source: String, format: String, sizeGB: Double, needsGB: Double, fit: String, reason: String
        var speed: Double?, minutes: Double?
    }
    var chip: String, memoryGB: Int, models: [Model], best: String?
}

struct ModelsView: View {
    var store: Store
    @State private var overview: Overview?
    @State private var error: String?
    private var cap: Int { Int(store.state?.settings.memoryCapGB ?? 8) }

    var body: some View {
        Group {
            if let o = overview {
                List {
                    Section { advice(o).padding(.vertical, 8) } header: { Text("\(o.chip), \(o.memoryGB) GB memory") }
                    group("Works on this Mac", ["good", "slow"], o)
                    group("Over your memory limit", ["big"], o)
                    group("Cannot run in Patchling", ["no"], o)
                }.listStyle(.inset)
            } else if let error { ContentUnavailableView("Could not list models", systemImage: "cpu", description: Text(error)) }
            else { ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity) }
        }
        .navigationTitle("Models").navigationSubtitle(store.state.map { "Using \($0.model.name)" } ?? "")
        .toolbar { ToolbarItem { Button("Reload", systemImage: "arrow.clockwise") { Task { await load() } } } }
        .task(id: "\(cap)\(store.state?.model.id ?? "")") { await load() }
    }
    func load() async {
        do { overview = try await store.call("models"); error = nil } catch { self.error = error.localizedDescription }
    }

    @ViewBuilder func advice(_ o: Overview) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            if let best = o.models.first(where: { $0.id == o.best }) {
                Text("Best match: \(best.name)").font(.title2.bold())
                Text("The largest model that fits your \(cap) GB limit at a usable speed. Speeds and times are estimates from the model files; nothing was run.").foregroundStyle(.secondary)
                if best.id != store.state?.model.id { Button("Use This Model") { use(best) }.padding(.top, 4) }
            } else {
                Text("No installed model fits").font(.title2.bold())
                Text("Raise the memory limit in Settings, or install a smaller model that supports tools.").foregroundStyle(.secondary)
            }
        }.frame(maxWidth: 640, alignment: .leading)
    }
    @ViewBuilder func group(_ title: String, _ fits: [String], _ o: Overview) -> some View {
        let list = o.models.filter { fits.contains($0.fit) }
        if !list.isEmpty { Section(title) { ForEach(list) { row($0, best: $0.id == o.best) } } }
    }
    func row(_ m: Overview.Model, best: Bool) -> some View {
        HStack(spacing: 14) {
            VStack(alignment: .leading, spacing: 3) {
                HStack(spacing: 6) {
                    Text(m.name).fontWeight(.medium).lineLimit(1).truncationMode(.middle).textSelection(.enabled)
                    if best { Image(systemName: "star.fill").foregroundStyle(.green).accessibilityLabel("Best match") }
                }
                Text(detail(m)).font(.callout).foregroundStyle(.secondary).monospacedDigit()
            }
            Spacer()
            if m.id == store.state?.model.id { Label("In use", systemImage: "checkmark").foregroundStyle(.secondary) }
            else if m.fit == "good" || m.fit == "slow" { Button("Use") { use(m) }.help("Use for the next fix").accessibilityLabel("Use \(m.name)") }
        }.padding(.vertical, 5)
    }
    func detail(_ m: Overview.Model) -> String {
        guard let s = m.speed, let t = m.minutes else { return "\(m.source). \(m.reason)" }
        let memory = m.fit == "big" ? m.reason : "\(m.reason), about \(Int(m.needsGB.rounded(.up))) GB"
        return "\(m.source). \(memory). About \(Int(s.rounded())) tokens per second, \(max(1, Int(t.rounded()))) min for a small fix"
    }
    func use(_ m: Overview.Model) { Task { await store.send("use", ["id": m.id]) } }
}

struct SignInView: View {
    struct Login: Decodable { var state: String; var code: String?; var url: String?; var error: String? }
    var store: Store
    @Environment(\.dismiss) private var dismiss
    @State private var login = Login(state: "starting")
    @State private var copied = false
    @State private var attempt = 0

    var body: some View {
        VStack(spacing: 18) {
            Image(systemName: login.state == "done" ? "checkmark.circle.fill" : "person.crop.circle.badge.checkmark").font(.system(size: 40)).foregroundStyle(.green)
            switch login.state {
            case "waiting":
                Text("Enter this code on GitHub").font(.title2.bold())
                Text(login.code ?? "").font(.system(size: 34, weight: .semibold, design: .monospaced)).textSelection(.enabled).padding(.horizontal, 24).padding(.vertical, 12)
                    .background(.background.secondary, in: .rect(cornerRadius: 14))
                Text("GitHub opens in your browser. Paste the code there and approve. This window updates by itself.").foregroundStyle(.secondary).multilineTextAlignment(.center)
                Button(copied ? "Copied. Open GitHub Again" : "Copy Code and Open GitHub") {
                    NSPasteboard.general.clearContents(); NSPasteboard.general.setString(login.code ?? "", forType: .string); copied = true
                    if let u = login.url.flatMap(URL.init) { NSWorkspace.shared.open(u) }
                }.buttonStyle(.glassProminent).controlSize(.large)
            case "done": Text("You are signed in").font(.title2.bold())
            case "failed":
                Text("Sign-in did not finish").font(.title2.bold())
                Text(login.error ?? "").foregroundStyle(.secondary)
                Button("Try Again") { attempt += 1 }.buttonStyle(.glassProminent).controlSize(.large)
            default: Text("Getting a code from GitHub").font(.title2.bold()); ProgressView()
            }
            Button(login.state == "done" ? "Done" : "Cancel") { dismiss() }.buttonStyle(.glass)
        }
        .padding(32).frame(width: 420)
        .background(AllowsQuit())
        .task(id: attempt) {
            copied = false; login = Login(state: "starting")
            do {
                login = try await store.call("login", body: [:])
                while login.state == "waiting" { try await Task.sleep(for: .seconds(2)); login = try await store.call("login") }
                if login.state == "done" { await store.loadAccount(); await store.loadRepos(); try await Task.sleep(for: .seconds(1)); dismiss() }
            } catch is CancellationError {} catch { if !Task.isCancelled { login = Login(state: "failed", error: error.localizedDescription) } }
        }
        .onDisappear { if login.state != "done" { Task { await store.send("cancel-login", [:]) } } }
    }
}

// Sheets normally block Quit. Leaving a sign-in halfway is harmless, so let the app close.
private struct AllowsQuit: NSViewRepresentable {
    final class Probe: NSView { override func viewDidMoveToWindow() { window?.preventsApplicationTerminationWhenModal = false } }
    func makeNSView(context: Context) -> NSView { Probe() }
    func updateNSView(_ v: NSView, context: Context) {}
}
