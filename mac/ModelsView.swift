import SwiftUI

struct Overview: Decodable {
    struct Pick: Decodable {
        struct Up: Decodable { var id: String, name: String, memoryGB: Double, minutes: Double }
        var id: String, name: String, memoryGB: Double, reason: String, now: String, up: Up?
    }
    struct Bench: Decodable { var bugs: Int?, of: Int?, peakGB: Double?, error: String? }
    struct Model: Decodable, Identifiable {
        var bench: Bench?
        var id: String, name: String, source: String, format: String, sizeGB: Double, fit: String, reason: String
        var speed: Double?, minutes: Double?, needsGB: Double?, comfortGB: Double?, measured: Bool?
    }
    struct Quick: Decodable { var id: String, name: String, memoryGB: Double, minutes: Double }
    struct Quicker: Decodable, Identifiable { var id: String, name: String, note: String, sizeGB: Double, memoryGB: Double, speed: Double, minutes: Double, times: Double?, page: String, blocked: String }
    struct Helper: Decodable, Identifiable { var id: String, name: String, note: String, sizeGB: Double, installed: Bool, page: String, blocked: String }
    var quick: Quick?, quicker: [Quicker], helpers: [Helper]
    var chip: String, memoryGB: Int, models: [Model], recommended: Pick?
}

struct ModelsView: View {
    var store: Store
    @State private var overview: Overview?
    @State private var error: String?
    @State private var closing = false
    @State private var tab = ModelsTab.mine
    private var cap: String { (store.state?.settings.memoryCapGB ?? 8).formatted() }

    // Anything here changing means the list needs loading again.
    private var changes: String {
        guard let s = store.state else { return "" }
        let parts: [String] = [cap, s.model.id, s.download.id ?? "", String(s.bench.index), String(s.bench.running)]
        return parts.joined(separator: "|")
    }

    var body: some View {
        Group {
            if tab == .shop {
                let d = store.state?.download
                ShopView(using: store.state?.model.id ?? "", limitGB: store.state?.settings.memoryCapGB ?? 8, downloading: d?.id, done: d?.done ?? 0, total: d?.total ?? 0, problem: d?.problem ?? "",
                         load: { try await store.call("shop", query: ["search": $0, "count": String($1)]) }, get: { await store.send("get-from-shop", ["id": $0, "file": $1, "token": HuggingFaceKey.read() ?? ""]) },
                         cancel: { await store.send("cancel-model", [:]) }, use: { await store.send("use", ["id": $0]) })
            } else if let o = overview {
                List {
                    Section { advice(o).padding(.vertical, 8) } header: { Text("\(o.chip), \(o.memoryGB) GB memory") }
                    benchmark(o)
                    helpers(o)
                    faster(o)
                    group("Works on this Mac", ["good", "slow"], o)
                    group("Over your memory limit", ["big"], o)
                    group("Cannot run in Patchling", ["no"], o)
                }.listStyle(.inset)
            } else if let error { ContentUnavailableView("Could not list models", systemImage: "cpu", description: Text(error)) }
            else { ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity) }
        }
        .navigationTitle("Models").navigationSubtitle(store.state.map { "Using \($0.model.name)" } ?? "")
        .toolbar {
            ToolbarItem(placement: .principal) { Picker("Models", selection: $tab) { ForEach(ModelsTab.allCases, id: \.self) { Text($0.rawValue).tag($0) } }.pickerStyle(.segmented).labelsHidden() }
            ToolbarItem { Button("Close Other Apps", systemImage: "xmark.app") { closing = true }.help("Quit other apps to free memory and speed up fixes") }
            ToolbarItem { Button("Reload", systemImage: "arrow.clockwise") { Task { await load() } } }
        }
        .sheet(isPresented: $closing) { CloseAppsView() }
        .task(id: changes) { await load() }
    }
    func load() async {
        do { overview = try await store.call("models"); error = nil } catch { self.error = error.localizedDescription }
    }

    @ViewBuilder func advice(_ o: Overview) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            if let r = o.recommended {
                let using = r.id == store.state?.model.id && r.memoryGB == store.state?.settings.memoryCapGB
                Text("Recommended for this Mac").font(.callout).foregroundStyle(.secondary)
                Text("\(r.name) with \(r.memoryGB.formatted()) GB").font(.title2.bold())
                Text(r.reason).foregroundStyle(.secondary)
                if !r.now.isEmpty { Label(r.now, systemImage: "exclamationmark.triangle").foregroundStyle(.secondary) }
                if using { Label("You are using this", systemImage: "checkmark").foregroundStyle(.green).padding(.top, 2) }
                else { Button("Use This Setup") { apply(r.id, r.memoryGB) }.padding(.top, 4) }
                if let up = r.up, up.id != store.state?.model.id {
                    HStack(alignment: .firstTextBaseline) {
                        Text("If you can spare \(up.memoryGB.formatted()) GB, \(up.name) is larger. A small fix would take about \(max(1, Int(up.minutes.rounded()))) min.").foregroundStyle(.secondary)
                        Button("Use It") { apply(up.id, up.memoryGB) }.accessibilityLabel("Use \(up.name) with \(up.memoryGB.formatted()) gigabytes")
                    }.padding(.top, 6)
                }
            } else {
                Text("No installed model suits this Mac").font(.title2.bold())
                Text("Install a smaller model that supports tools, then press Reload.").foregroundStyle(.secondary)
            }
        }.frame(maxWidth: 640, alignment: .leading)
    }
    @ViewBuilder func benchmark(_ o: Overview) -> some View {
        let b = store.state?.bench, fits = o.models.filter { ["good", "slow"].contains($0.fit) }.count
        if fits > 0 {
            Section("Benchmark") {
                HStack(spacing: 14) {
                    VStack(alignment: .leading, spacing: 3) {
                        if let b, b.running {
                            Text(b.name.isEmpty ? "Starting" : "Testing \(b.name)").fontWeight(.medium).lineLimit(1).truncationMode(.middle)
                            Text("Model \(max(1, b.index)) of \(b.total). Fixes wait until this is done.").font(.callout).foregroundStyle(.secondary)
                        } else {
                            Text("See how your models really do on this Mac").fontWeight(.medium)
                            Text(b?.note.isEmpty == false ? b!.note : "Runs \(fits == 1 ? "the 1 model" : "each of the \(fits) models") within your memory limit: speed, memory, and three small bugs to find. Takes a few minutes each.").font(.callout).foregroundStyle(.secondary)
                        }
                    }
                    Spacer()
                    if b?.running == true { Button("Stop") { Task { await store.send("cancel-benchmark", [:]) } } }
                    else { Button("Run Benchmark") { Task { await store.send("benchmark", [:]) } } }
                }.padding(.vertical, 5)
            }
        }
    }
    @ViewBuilder func helpers(_ o: Overview) -> some View {
        let d = store.state?.download
        if !o.helpers.isEmpty {
            Section {
                ForEach(o.helpers) { h in
                    HStack(spacing: 14) {
                        VStack(alignment: .leading, spacing: 3) {
                            Text(h.name).fontWeight(.medium)
                            Text(h.note).font(.callout).foregroundStyle(.secondary)
                            Text("\(h.sizeGB.formatted(.number.precision(.fractionLength(1)))) GB \(h.installed ? "of memory while a fix runs" : "download, and as much memory while a fix runs")").font(.callout).foregroundStyle(.secondary).monospacedDigit()
                            if !h.blocked.isEmpty { Text(h.blocked).font(.callout).foregroundStyle(.orange) }
                        }
                        Spacer()
                        if let u = URL(string: h.page) { Link("About", destination: u).accessibilityLabel("About \(h.name)") }
                        if d?.id == h.id, let d {
                            ProgressView(value: min(d.done, d.total), total: max(d.total, 1)).frame(width: 90).accessibilityLabel("Downloading \(h.name)")
                            Button("Cancel") { Task { await store.send("cancel-model", [:]) } }
                        } else if h.installed {
                            Label("On", systemImage: "checkmark").foregroundStyle(.secondary)
                            Button("Remove") { Task { await store.send("remove-helper", ["id": h.id]); await load() } }.accessibilityLabel("Remove \(h.name)")
                        } else { Button("Download") { Task { await store.send("get-model", ["id": h.id, "token": HuggingFaceKey.read() ?? ""]) } }.disabled(!h.blocked.isEmpty || d?.id != nil).accessibilityLabel("Download \(h.name)") }
                    }.padding(.vertical, 5)
                }
                if o.quicker.isEmpty, let e = d?.problem, !e.isEmpty { Label(e, systemImage: "exclamationmark.triangle").foregroundStyle(.secondary) }
            } header: { Text("Helper models") } footer: { Text("A helper guesses the next few words and your model checks them, so it writes faster with the same quality.") }
        }
    }
    @ViewBuilder func faster(_ o: Overview) -> some View {
        let d = store.state?.download
        if o.quick != nil || !o.quicker.isEmpty {
            Section {
                if let q = o.quick, q.id != store.state?.model.id {
                    HStack {
                        VStack(alignment: .leading, spacing: 3) {
                            Text(q.name).fontWeight(.medium).lineLimit(1).truncationMode(.middle)
                            Text("Already on this Mac. About \(max(1, Int(q.minutes.rounded()))) min for a small fix, with \(q.memoryGB.formatted()) GB").font(.callout).foregroundStyle(.secondary)
                        }
                        Spacer(); Button("Use It") { apply(q.id, q.memoryGB) }.accessibilityLabel("Use \(q.name)")
                    }.padding(.vertical, 5)
                }
                ForEach(o.quicker) { m in
                    HStack(spacing: 14) {
                        VStack(alignment: .leading, spacing: 3) {
                            Text(m.name).fontWeight(.medium)
                            Text(m.note + (m.times.map { " About \($0.formatted(.number.precision(.fractionLength(0...1)))) times as fast as your recommended model." } ?? "")).font(.callout).foregroundStyle(.secondary)
                            Text("\(m.sizeGB.formatted(.number.precision(.fractionLength(1)))) GB download, works best with \(m.memoryGB.formatted()) GB of memory. Estimated").font(.callout).foregroundStyle(.secondary).monospacedDigit()
                            if !m.blocked.isEmpty { Text(m.blocked).font(.callout).foregroundStyle(.orange) }
                        }
                        Spacer()
                        if let u = URL(string: m.page) { Link("About", destination: u).accessibilityLabel("About \(m.name)") }
                        if d?.id == m.id, let d {
                            ProgressView(value: min(d.done, d.total), total: max(d.total, 1)).frame(width: 90).accessibilityLabel("Downloading \(m.name)")
                            Button("Cancel") { Task { await store.send("cancel-model", [:]) } }
                        } else { Button("Download") { Task { await store.send("get-model", ["id": m.id, "token": HuggingFaceKey.read() ?? ""]) } }.disabled(!m.blocked.isEmpty || d?.id != nil).accessibilityLabel("Download \(m.name)") }
                    }.padding(.vertical, 5)
                }
                if let e = d?.problem, !e.isEmpty { Label(e, systemImage: "exclamationmark.triangle").foregroundStyle(.secondary) }
            } header: { Text("Faster models") }
        }
    }
    @ViewBuilder func group(_ title: String, _ fits: [String], _ o: Overview) -> some View {
        let list = o.models.filter { fits.contains($0.fit) }
        if !list.isEmpty { Section(title) { ForEach(list) { row($0, best: $0.id == o.recommended?.id) } } }
    }
    func row(_ m: Overview.Model, best: Bool) -> some View {
        HStack(spacing: 14) {
            VStack(alignment: .leading, spacing: 3) {
                HStack(spacing: 6) {
                    Text(m.name).fontWeight(.medium).lineLimit(1).truncationMode(.middle).textSelection(.enabled)
                    if best { Image(systemName: "star.fill").foregroundStyle(.green).accessibilityLabel("Recommended") }
                }
                Text(detail(m)).font(.callout).foregroundStyle(.secondary).monospacedDigit()
                if let e = m.bench?.error { Text("Benchmark: \(e)").font(.callout).foregroundStyle(.orange) }
                else if let b = m.bench, let n = b.bugs, let of = b.of { Text("Benchmark: found \(n) of \(of) bugs, used \((b.peakGB ?? 0).formatted(.number.precision(.fractionLength(1)))) GB").font(.callout).foregroundStyle(.secondary).monospacedDigit() }
            }
            Spacer()
            if m.id == store.state?.model.id { Label("In use", systemImage: "checkmark").foregroundStyle(.secondary) }
            else if m.fit == "good" || m.fit == "slow" { Button("Use") { use(m) }.help("Use for the next fix").accessibilityLabel("Use \(m.name)") }
        }.padding(.vertical, 5)
    }
    func detail(_ m: Overview.Model) -> String {
        guard let s = m.speed, let t = m.minutes else { return "\(m.source). \(m.reason)" }
        let memory = m.fit == "big" ? m.reason : "\(m.reason), works best with \((m.comfortGB ?? 0).formatted()) GB"
        return "\(m.source). \(memory). \(m.measured == true ? "Measured" : "Estimated"): \(Int(s.rounded())) tokens per second, \(max(1, Int(t.rounded()))) min for a small fix"
    }
    func apply(_ id: String, _ gb: Double) { Task { await store.send("use", ["id": id, "memoryCapGB": gb]) } }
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
