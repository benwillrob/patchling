import SwiftUI

struct Overview: Decodable {
    struct Pick: Decodable { var id: String, name: String, memoryGB: Double, reason: String, now: String }
    struct Model: Decodable, Identifiable { var id: String, name: String, source: String, fit: String, reason: String, speed: Double?, comfortGB: Double?, measured: Bool?, bench: Test? }
    struct Test: Decodable {
        var done: Int?, of: Int?, missed: [String]?, seconds: Double?, peakGB: Double?, problem: String?
        func text(_ what: String, each: String) -> String {
            guard let done, let of else { return problem ?? "The test did not finish" }
            return "\(done) of \(of) \(what), \(Int((seconds ?? 0).rounded(.up))) seconds for each \(each)" + (peakGB.map { ", \($0.formatted(.number.precision(.fractionLength(1)))) GB" } ?? "")
        }
    }
    struct Quicker: Decodable, Identifiable { var id: String, name: String, note: String, sizeGB: Double, memoryGB: Double, page: String, blocked: String }
    struct Vision: Decodable {
        struct Model: Decodable, Identifiable { var id: String, name: String, source: String, needsGB: Double, fits: Bool, bench: Test?; var key: String { "eyes:" + id } } // the same model can also be in the list of coding models, and two rows with one id show the same thing
        struct Offer: Decodable, Identifiable { var id: String, name: String, note: String, sizeGB: Double, page: String, blocked: String }
        var picked: String, models: [Model], offers: [Offer]
    }
    var vision: Vision, helpers: [HelperHere]
    var quicker: [Quicker], chip: String, memoryGB: Int, models: [Model], recommended: Pick?
}

struct ModelsView: View {
    var store: Store
    @State private var overview: Overview?
    @State private var error: String?
    @State private var closing = false
    @State private var tab = ModelsTab.mine
    // Anything here changing means the list needs loading again.
    private var changes: String { store.state.map { "\($0.settings.memoryCapGB)|\($0.model.id)|\($0.internet.blocked)|\($0.download.id ?? "")|\($0.trials.id)|\($0.trials.running)" } ?? "" }

    var body: some View {
        Group {
            if tab == .shop {
                let d = store.state?.download
                ShopView(using: store.state?.model.id ?? "", limitGB: store.state?.settings.memoryCapGB ?? 8, downloading: d?.id, done: d?.done ?? 0, total: d?.total ?? 0, problem: d?.problem ?? "",
                         load: { try await store.call("shop", query: ["search": $0, "count": String($1)]) }, get: { await store.send("get-from-shop", ["id": $0, "file": $1]) },
                         cancel: { await store.send("cancel-model", [:]) }, use: { await store.send("use", ["id": $0]) })
            } else if let o = overview {
                List {
                    Section { advice(o).padding(.vertical, 8) } header: { Text("\(o.chip), \(o.memoryGB) GB memory") }
                    TeamServer(store: store)
                    InternetSection(store: store)
                    tests(o)
                    group("Works on this Mac", ["good", "slow"], o)
                    vision(o.vision, alone: o.quicker.isEmpty)
                    HelpersSection(here: o.helpers, live: store.state?.model.helping, blocked: store.state?.internet.blocked ?? false, busy: store.state?.trials.running ?? false, downloading: store.state?.download.id,
                                   find: { let r: HelperOffers = try await store.call("find-helpers"); return r.helpers }, send: { await store.send($0, $1); await load() })
                    downloads(o)
                    group("Over your memory limit", ["big"], o)
                    group("Cannot run in Patchling Code", ["no"], o)
                }.listStyle(.inset)
            } else if let error { ContentUnavailableView("Could not list models", systemImage: "cpu", description: Text(error)) }
            else { ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity) }
        }
        .navigationTitle("Models").navigationSubtitle(store.state.map { "Using \($0.model.name)" } ?? "")
        .toolbar {
            ToolbarItem(placement: .principal) { Picker("Models", selection: $tab) { ForEach(ModelsTab.allCases, id: \.self) { Text($0.rawValue).tag($0) } }.pickerStyle(.segmented).labelsHidden() }
            ToolbarItem { Button("Close Other Apps", systemImage: "xmark.app") { closing = true }.help("Quit other apps to free memory and speed up answers") }
            ToolbarItem { Button("Reload", systemImage: "arrow.clockwise") { Task { await load() } } }
        }
        .sheet(isPresented: $closing) { CloseAppsView() }
        .task(id: changes) { await load() }
    }
    func load() async { do { overview = try await store.call("models"); error = nil } catch { self.error = error.localizedDescription } }

    @ViewBuilder func advice(_ o: Overview) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            if let r = o.recommended {
                Text("Recommended for this Mac").font(.callout).foregroundStyle(.secondary)
                Text("\(r.name) with \(r.memoryGB.formatted()) GB").font(.title2.bold())
                Text(r.reason).foregroundStyle(.secondary)
                if !r.now.isEmpty { Label(r.now, systemImage: "exclamationmark.triangle").foregroundStyle(.secondary) }
                if r.id == store.state?.model.id, r.memoryGB == store.state?.settings.memoryCapGB { Label("You are using this", systemImage: "checkmark").foregroundStyle(.green).padding(.top, 2) }
                else { Button("Use This Setup") { Task { await store.send("use", ["id": r.id, "memoryCapGB": r.memoryGB]) } }.padding(.top, 4) }
            } else {
                Text("No installed model suits this Mac").font(.title2.bold())
                Text("Install a smaller model that supports tools, then press Reload.").foregroundStyle(.secondary)
            }
        }.frame(maxWidth: 640, alignment: .leading)
    }
    // Tests that run each model on this very Mac.
    @ViewBuilder func tests(_ o: Overview) -> some View {
        Section {
            if let t = store.state?.trials, t.running {
                HStack(spacing: 14) {
                    VStack(alignment: .leading, spacing: 5) {
                        Text("Testing \(t.name)" + (t.total > 1 ? ", model \(t.index) of \(t.total)" : "")).fontWeight(.medium).lineLimit(1).truncationMode(.middle)
                        ProgressView(value: Double(max(0, t.at - 1)), total: Double(max(1, t.of))).accessibilityLabel("Progress of the test")
                        Text(t.of > 0 ? "\(t.task), \(t.at) of \(t.of)" : t.task).font(.callout).foregroundStyle(.secondary).monospacedDigit()
                    }
                    Button("Stop") { Task { await store.send("stop-test", [:]) } }
                }.padding(.vertical, 5)
            } else {
                HStack(spacing: 10) {
                    VStack(alignment: .leading, spacing: 3) {
                        Text("Find out which model works best on this Mac").fontWeight(.medium)
                        Text("Coding models work on 6 small projects. Vision models answer 12 questions about pictures. Allow up to 15 minutes for each model. Chats wait until it is done.").font(.callout).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
                    }
                    Spacer()
                    Button("Test Coding Models") { test("code") }.disabled(!o.models.contains { ["good", "slow"].contains($0.fit) })
                    Button("Test Vision Models") { test("vision") }.disabled(!o.vision.models.contains { $0.fits })
                }.padding(.vertical, 5)
                if let n = store.state?.trials.note, !n.isEmpty { Label(n, systemImage: "info.circle").foregroundStyle(.secondary) }
            }
        } header: { Text("Test") }
    }
    func test(_ kind: String, _ id: String = "") { Task { await store.send("test-models", id.isEmpty ? ["kind": kind] : ["kind": kind, "id": id]) } }
    @ViewBuilder func score(_ t: Overview.Test?, _ what: String, each: String) -> some View {
        if let t {
            Label(t.text(what, each: each), systemImage: t.done == nil ? "exclamationmark.triangle" : "checklist").font(.callout).monospacedDigit()
            if let m = t.missed, !m.isEmpty { Text("Missed: \(m.joined(separator: ", "))").font(.callout).foregroundStyle(.secondary) }
        }
    }
    @ViewBuilder func testButton(_ kind: String, _ id: String, _ name: String) -> some View { Button("Test") { test(kind, id) }.disabled(store.state?.trials.running ?? true).help("Test this model on this Mac").accessibilityLabel("Test \(name)") }
    // The model that looks at pictures. It is only ever used when the person picked it here.
    @ViewBuilder func vision(_ v: Overview.Vision, alone: Bool) -> some View {
        let d = store.state?.download
        Section {
            if v.picked.isEmpty { Label(v.models.isEmpty ? "None yet, so it cannot see pictures. Download one, then pick it." : "None picked, so it cannot see pictures. Pick one.", systemImage: "eye.slash").foregroundStyle(.orange).padding(.vertical, 5) }
            ForEach(v.models, id: \.key) { m in
                HStack(spacing: 14) {
                    VStack(alignment: .leading, spacing: 3) {
                        Text(m.name).fontWeight(.medium).lineLimit(1).truncationMode(.middle)
                        Text("\(m.source). " + (m.fits ? "Needs about \(m.needsGB.formatted()) GB while it looks" : "Needs \(m.needsGB.formatted()) GB, over your memory limit")).font(.callout).foregroundStyle(.secondary).monospacedDigit()
                        score(m.bench, "questions right", each: "look")
                    }
                    Spacer()
                    if m.fits { testButton("vision", m.id, m.name) }
                    if m.id == v.picked { Label("Picked", systemImage: "checkmark").foregroundStyle(.secondary); Button("Turn Off") { pick("") }.accessibilityLabel("Stop using \(m.name) for pictures") }
                    else { Button("Pick") { pick(m.id) }.disabled(!m.fits).accessibilityLabel("Pick \(m.name) for pictures") }
                }.padding(.vertical, 5)
            }
            ForEach(v.offers) { m in
                HStack(spacing: 14) {
                    VStack(alignment: .leading, spacing: 3) {
                        Text(m.name).fontWeight(.medium)
                        Text(m.note).font(.callout).foregroundStyle(.secondary)
                        Text("\(m.sizeGB.formatted(.number.precision(.fractionLength(1)))) GB download").font(.callout).foregroundStyle(.secondary).monospacedDigit()
                        if !m.blocked.isEmpty { Text(m.blocked).font(.callout).foregroundStyle(.orange) }
                    }
                    Spacer()
                    if let u = URL(string: m.page) { Link("About", destination: u).accessibilityLabel("About \(m.name)") }
                    if d?.id == m.id, let d {
                        ProgressView(value: min(d.done, d.total), total: max(d.total, 1)).frame(width: 90).accessibilityLabel("Downloading \(m.name)")
                        Button("Cancel") { Task { await store.send("cancel-model", [:]) } }
                    } else { Button("Download") { Task { await store.send("get-eyes", ["id": m.id]) } }.disabled(!m.blocked.isEmpty || d?.id != nil).accessibilityLabel("Download \(m.name)") }
                }.padding(.vertical, 5)
            }
            if alone, d?.id == nil, let e = d?.problem, !e.isEmpty { Label(e, systemImage: "exclamationmark.triangle").foregroundStyle(.secondary) }
        } header: { Text("Vision model") } footer: { Text("For looking at pictures and windows. It takes the place of your model for a moment, says what it sees, and your model carries on.").fixedSize(horizontal: false, vertical: true) }
    }
    func pick(_ id: String) { Task { await store.send("use-eyes", ["id": id]); await load() } }
    @ViewBuilder func downloads(_ o: Overview) -> some View {
        let d = store.state?.download
        if !o.quicker.isEmpty || d?.id != nil {
            Section("Models to download") {
                ForEach(o.quicker) { m in
                    HStack(spacing: 14) {
                        VStack(alignment: .leading, spacing: 3) {
                            Text(m.name).fontWeight(.medium)
                            Text(m.note).font(.callout).foregroundStyle(.secondary)
                            Text("\(m.sizeGB.formatted(.number.precision(.fractionLength(1)))) GB download, works best with \(m.memoryGB.formatted()) GB of memory. Estimated").font(.callout).foregroundStyle(.secondary).monospacedDigit()
                            if !m.blocked.isEmpty { Text(m.blocked).font(.callout).foregroundStyle(.orange) }
                        }
                        Spacer()
                        if let u = URL(string: m.page) { Link("About", destination: u).accessibilityLabel("About \(m.name)") }
                        if d?.id == m.id, let d {
                            ProgressView(value: min(d.done, d.total), total: max(d.total, 1)).frame(width: 90).accessibilityLabel("Downloading \(m.name)")
                            Button("Cancel") { Task { await store.send("cancel-model", [:]) } }
                        } else { Button("Download") { Task { await store.send("get-model", ["id": m.id]) } }.disabled(!m.blocked.isEmpty || d?.id != nil).accessibilityLabel("Download \(m.name)") }
                    }.padding(.vertical, 5)
                }
                if let e = d?.problem, !e.isEmpty { Label(e, systemImage: "exclamationmark.triangle").foregroundStyle(.secondary) }
            }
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
                Text("\(m.source). \(m.reason)" + (m.speed.map { ". \(m.measured == true ? "Measured" : "Estimated"): \(Int($0.rounded())) tokens per second" } ?? "")).font(.callout).foregroundStyle(.secondary).monospacedDigit()
                score(m.bench, "tasks solved", each: "task")
            }
            Spacer()
            if m.fit == "good" || m.fit == "slow" { testButton("code", m.id, m.name) }
            if m.id == store.state?.model.id { Label("In use", systemImage: "checkmark").foregroundStyle(.secondary) }
            else if m.fit == "good" || m.fit == "slow" { Button("Use") { Task { await store.send("use", ["id": m.id]) } }.help("Use for the next answer").accessibilityLabel("Use \(m.name)") }
        }.padding(.vertical, 5)
    }
}
