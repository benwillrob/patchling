import SwiftUI

struct ContentView: View {
    @Bindable var store: Store
    var body: some View {
        NavigationSplitView {
            Sidebar(store: store).navigationSplitViewColumnWidth(min: 230, ideal: 270)
        } detail: {
            Group {
                switch store.selection {
                case .job(let id): JobView(store: store, id: id).id(id)
                case .repo(let name): RepoView(store: store, repo: name).id(name)
                case .models: ModelsView(store: store)
                case .history: HistoryView(store: store)
                case nil: Welcome(store: store)
                }
            }
            .toolbar {
                ToolbarItem { MemoryGauge(store: store) }
                ToolbarSpacer(.fixed)
                ToolbarItem {
                    Button(store.paused ? "Resume" : "Pause", systemImage: store.paused ? "play.fill" : "pause.fill") {
                        Task { await store.send("pause", ["paused": !store.paused]) }
                    }.help(store.paused ? "Resume work" : "Pause and free the memory now").disabled(store.state == nil)
                }
            }
        }
        .sheet(isPresented: $store.signingIn) { SignInView(store: store) }
        .alert("That did not work", isPresented: Binding(get: { store.alert != nil }, set: { if !$0 { store.alert = nil } })) {} message: { Text(store.alert ?? "") }
    }
}

struct MemoryGauge: View {
    var store: Store
    var body: some View {
        let used = store.state?.model.memoryGB ?? 0, cap = store.state?.settings.memoryCapGB ?? 8
        HStack(spacing: 8) {
            Gauge(value: min(used, cap), in: 0...cap) {}.gaugeStyle(.accessoryLinearCapacity).tint(used > cap * 0.9 ? .orange : .green).frame(width: 64)
            Text("\(used, specifier: "%.1f") GB").monospacedDigit().foregroundStyle(.secondary)
        }
        .padding(.horizontal, 10)
        .help("Memory used by the model. Limit: \(Int(cap)) GB")
        .accessibilityElement(children: .ignore).accessibilityLabel("Model memory").accessibilityValue(String(format: "%.1f of %.0f gigabytes", used, cap))
    }
}

struct Sidebar: View {
    @Bindable var store: Store
    var body: some View {
        List(selection: $store.selection) {
            Label("Models", systemImage: "cpu").tag(Selection.models)
            Label("History", systemImage: "clock.arrow.circlepath").badge(store.history.count).tag(Selection.history)
            if !store.openJobs.isEmpty {
                Section("Fixes") {
                    ForEach(store.openJobs) { job in
                        Label {
                            VStack(alignment: .leading, spacing: 1) {
                                Text(job.name).lineLimit(2)
                                Text("\(job.label), \(job.repo.split(separator: "/").last ?? "") #\(job.number)").font(.caption).foregroundStyle(.secondary).lineLimit(1)
                            }
                        } icon: { Image(systemName: job.symbol).foregroundStyle(job.tint).symbolEffect(.pulse, isActive: job.status == "running") }
                        .tag(Selection.job(job.id))
                        .contextMenu {
                            if job.active { Button("Stop") { Task { await store.send("stop", ["id": job.id]) } } }
                            else { Button("Discard", role: .destructive) { Task { await store.discard(job.id) } } }
                        }
                    }
                }
            }
            Section("Repositories") {
                if let a = store.account, a.user == nil, a.error == nil {
                    VStack(alignment: .leading, spacing: 8) {
                        Text("Sign in to see your repositories.").foregroundStyle(.secondary)
                        Button("Sign In to GitHub") { store.signingIn = true }
                    }.padding(.vertical, 4).selectionDisabled()
                } else if let e = store.account?.error ?? store.repoError {
                    VStack(alignment: .leading, spacing: 8) {
                        Text(e).foregroundStyle(.secondary).textSelection(.enabled)
                        Button("Try Again") { Task { await store.loadAccount(); await store.loadRepos() } }
                    }.padding(.vertical, 4).selectionDisabled()
                }
                ForEach(store.repos) { r in
                    Label(r.name, systemImage: store.state?.settings.repos[r.name]?.watch == true ? "eye.circle" : "folder").badge(r.issues).tag(Selection.repo(r.name))
                }
            }
        }
        .safeAreaBar(edge: .bottom) {
            VStack(alignment: .leading, spacing: 3) {
                Text(store.statusText).lineLimit(2)
                if let e = store.state?.worker.watchError, !e.isEmpty { Text("Watching failed: \(e)").foregroundStyle(.orange) }
            }
            .font(.callout).foregroundStyle(.secondary).frame(maxWidth: .infinity, alignment: .leading).padding(.horizontal, 18).padding(.vertical, 12)
        }
    }
}

struct Welcome: View {
    var store: Store
    var body: some View {
        if let f = store.fatal { ContentUnavailableView("Patchling had to stop", systemImage: "exclamationmark.triangle", description: Text(f)) }
        else { ContentUnavailableView("Pick an issue to fix", systemImage: "bandage", description: Text("Choose a repository, then an issue. Patchling works in the background, even with this window closed. Nothing goes to GitHub until you approve it.")) }
    }
}

struct RepoView: View {
    var store: Store, repo: String
    @State private var issues: [Issue]?
    @State private var error: String?
    @State private var options = false
    var body: some View {
        Group {
            if let error { ContentUnavailableView { Label("Could not load issues", systemImage: "wifi.exclamationmark") } description: { Text(error) } actions: { Button("Try Again") { Task { await load() } }.buttonStyle(.glass) } }
            else if let issues, issues.isEmpty { ContentUnavailableView("No open issues", systemImage: "checkmark.circle") }
            else if let issues {
                List(issues) { i in
                    HStack(alignment: .firstTextBaseline, spacing: 12) {
                        Text("#\(String(i.number))").foregroundStyle(.secondary).monospacedDigit()
                        Text(i.title)
                        Spacer()
                        if let job = store.jobs.first(where: { $0.repo == repo && $0.number == i.number && ($0.active || $0.status == "review") }) {
                            Button(job.label) { store.selection = .job(job.id) }.buttonStyle(.link)
                        } else { Button("Fix") { Task { await store.fix(repo, i.number, i.title) } }.accessibilityLabel("Fix issue \(i.number)") }
                    }.padding(.vertical, 6)
                }
            } else { ProgressView() }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .navigationTitle(repo.split(separator: "/").last.map(String.init) ?? repo)
        .navigationSubtitle(issues.map { "\($0.count) open" } ?? "")
        .toolbar {
            ToolbarItemGroup {
                Button("Reload", systemImage: "arrow.clockwise") { Task { await load() } }
                Button("Repository Options", systemImage: "slider.horizontal.3") { options = true }
                    .popover(isPresented: $options) { RepoOptionsView(store: store, repo: repo) }
            }
        }
        .task { await load() }
    }
    func load() async {
        do { issues = try await store.call("issues", query: ["repo": repo]); error = nil } catch { self.error = error.localizedDescription }
    }
}

struct RepoOptionsView: View {
    var store: Store, repo: String
    @State private var watch: Bool
    @State private var setup: String
    @State private var test: String
    init(store: Store, repo: String) {
        self.store = store; self.repo = repo
        let o = store.state?.settings.repos[repo]
        _watch = State(initialValue: o?.watch ?? false); _setup = State(initialValue: o?.setup ?? ""); _test = State(initialValue: o?.test ?? "")
    }
    var body: some View {
        Form {
            Toggle("Fix issues labelled “\(store.state?.settings.label ?? "patchling")” automatically", isOn: $watch)
            TextField("Setup command", text: $setup, prompt: Text("Detected automatically"))
            TextField("Test command", text: $test, prompt: Text("Detected automatically"))
        }
        .formStyle(.grouped).scrollContentBackground(.hidden).frame(width: 420, height: 190)
        .onDisappear {
            Task { await store.send("settings", ["repo": repo, "watch": watch, "setup": setup.isEmpty ? NSNull() : setup as Any, "test": test.isEmpty ? NSNull() : test as Any]) }
        }
    }
}

struct JobView: View {
    var store: Store, id: String
    @State private var job: Job?
    @State private var title = ""
    @State private var sending = false
    // Reload when the summary the app already polls says something moved.
    private var live: Job? { store.jobs.first { $0.id == id } }

    var body: some View {
        ScrollView {
            if let job {
                VStack(alignment: .leading, spacing: 22) {
                    header(job)
                    if let s = job.summary, !s.isEmpty { section("Summary") { Text(s).textSelection(.enabled).frame(maxWidth: 680, alignment: .leading) } }
                    if let d = job.diff, !d.isEmpty { section("Changes") { DiffView(diff: d) } }
                    if let log = job.log, !log.isEmpty { section("What it did") { LogView(log: log) } }
                }
                .padding(28).frame(maxWidth: 940, alignment: .leading).frame(maxWidth: .infinity)
            }
        }
        .safeAreaBar(edge: .bottom) { if let job { actions(job) } }
        .navigationTitle(live.map { "\($0.repo) #\($0.number)" } ?? "").navigationSubtitle(live?.label ?? "")
        .task(id: "\(live?.status ?? "")\(live?.last ?? "")") { await load() }
        .task { while !Task.isCancelled { try? await Task.sleep(for: .seconds(4)); if live?.active == true { await load() } } }
    }
    func load() async {
        guard let j: Job = try? await store.call("job", query: ["id": id]) else { return }
        if title.isEmpty { title = j.prTitle ?? "" }
        if j != job { job = j }
    }
    func section(_ name: String, @ViewBuilder _ content: () -> some View) -> some View {
        VStack(alignment: .leading, spacing: 8) { Text(name).font(.headline); content() }
    }
    @ViewBuilder func header(_ job: Job) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            Text(job.name).font(.largeTitle.bold()).textSelection(.enabled)
            HStack(spacing: 16) {
                if let u = job.url.flatMap(URL.init) { Link("View issue", destination: u) }
                if let u = job.pr.flatMap(URL.init) { Link("View draft pull request", destination: u) }
                if let ms = job.workedMs { Text("Took \(max(1, Int((ms / 60000).rounded()))) min").foregroundStyle(.secondary) }
            }
            if job.status == "review" { tests(job) }
            if let e = job.error, !e.isEmpty { Label(e, systemImage: "exclamationmark.triangle").foregroundStyle(.orange).textSelection(.enabled) }
            if let w = job.warning, !w.isEmpty { Label(w, systemImage: "exclamationmark.shield").foregroundStyle(.orange).textSelection(.enabled) }
            let ci = (job.files ?? []).filter { $0.hasPrefix(".github/") }
            if !ci.isEmpty { Label("This changes GitHub automation, which can run with access to your secrets. Check it closely: \(ci.joined(separator: ", "))", systemImage: "exclamationmark.shield").foregroundStyle(.orange) }
        }
    }
    @ViewBuilder func tests(_ job: Job) -> some View {
        switch job.tests {
        case "passed": Label("Tests pass", systemImage: "checkmark.circle.fill").foregroundStyle(.green)
        case "failed": Label(job.baseline == "failed" ? "Tests fail, as they did before this change" : "Tests fail", systemImage: "xmark.circle.fill").foregroundStyle(.orange)
        default: Label("No tests were run", systemImage: "questionmark.circle.fill").foregroundStyle(.orange)
        }
    }
    @ViewBuilder func actions(_ job: Job) -> some View {
        GlassEffectContainer(spacing: 12) {
            HStack(spacing: 12) {
                switch job.status {
                case "queued", "running":
                    Button("Stop") { Task { await store.send("stop", ["id": id]) } }.buttonStyle(.glass)
                case "review":
                    TextField("Pull request title", text: $title).textFieldStyle(.plain).padding(.horizontal, 16).padding(.vertical, 9).glassEffect(.regular.interactive(), in: .capsule)
                    Button("Discard", role: .destructive) { Task { await store.discard(id) } }.buttonStyle(.glass)
                    Button(sending ? "Opening" : "Open Draft PR") { sending = true; Task { await store.send("publish", ["id": id, "title": title]); await load(); sending = false } }
                        .buttonStyle(.glassProminent).disabled(sending || title.isEmpty)
                case "failed", "gave_up", "stopped":
                    Button("Discard", role: .destructive) { Task { await store.discard(id) } }.buttonStyle(.glass)
                    Button("Try Again") { Task { await store.fix(job.repo, job.number, job.name, replacing: id) } }.buttonStyle(.glassProminent)
                case "done", "discarded":
                    Button("Back to History") { store.selection = .history }.buttonStyle(.glass)
                    Button("Delete", role: .destructive) { Task { await store.delete(id) } }.buttonStyle(.glass)
                default: EmptyView()
                }
            }.controlSize(.large)
        }.padding(.horizontal, 28).padding(.vertical, 14).frame(maxWidth: 940)
    }
}

struct DiffView: View {
    struct File: Identifiable { var id: Int, name: String, lines: [String] }
    let files: [File], clipped: Bool
    init(diff: String) {
        clipped = diff.utf8.count > 400_000
        var out: [File] = [], inHunk = false
        for l in diff.prefix(400_000).split(separator: "\n", omittingEmptySubsequences: false) {
            if l.hasPrefix("diff --git ") { out.append(File(id: out.count, name: l.components(separatedBy: " b/").last ?? String(l), lines: [])); inHunk = false; continue }
            if l.hasPrefix("@@") { inHunk = true }
            if !inHunk, l.hasPrefix("index ") || l.hasPrefix("--- ") || l.hasPrefix("+++ ") { continue }
            if !out.isEmpty { out[out.count - 1].lines.append(String(l)) }
        }
        files = out
    }
    var body: some View {
        if clipped { Label("This change is too long to show in full. Check the rest before publishing.", systemImage: "exclamationmark.triangle").foregroundStyle(.orange) }
        ForEach(files) { f in
            VStack(alignment: .leading, spacing: 0) {
                Text(f.name).font(.callout.monospaced().weight(.semibold)).padding(.horizontal, 14).padding(.vertical, 9)
                Divider()
                LazyVStack(alignment: .leading, spacing: 0) {
                    ForEach(Array(f.lines.enumerated()), id: \.offset) { _, l in
                        Text(l.isEmpty ? " " : l).font(.callout.monospaced()).foregroundStyle(l.hasPrefix("@@") ? .secondary : .primary)
                            .padding(.horizontal, 14).padding(.vertical, 1.5).frame(maxWidth: .infinity, alignment: .leading)
                            .background(l.hasPrefix("+") ? Color.green.opacity(0.14) : l.hasPrefix("-") ? Color.red.opacity(0.13) : .clear)
                    }
                }.textSelection(.enabled).padding(.vertical, 6)
            }
            .background(.background.secondary, in: .rect(cornerRadius: 14)).clipShape(.rect(cornerRadius: 14))
        }
    }
}

struct LogView: View {
    var log: [Job.Entry]
    var body: some View {
        LazyVStack(alignment: .leading, spacing: 9) {
            ForEach(Array(log.enumerated()).filter { $0.element.kind != "usage" }, id: \.offset) { _, e in
                switch e.kind {
                case "thought", "result", "error":
                    DisclosureGroup {
                        Text(e.text).font(e.kind == "thought" ? .callout : .callout.monospaced()).textSelection(.enabled).frame(maxWidth: .infinity, alignment: .leading).padding(.vertical, 4)
                    } label: {
                        Text(e.kind == "thought" ? "Thinking" : String(e.text.prefix(while: { $0 != "\n" }).prefix(110))).lineLimit(1).foregroundStyle(e.kind == "error" ? AnyShapeStyle(.orange) : AnyShapeStyle(.secondary))
                    }
                case "tool": Text(e.text).font(.callout.monospaced().weight(.medium)).textSelection(.enabled)
                default: Text(e.text).textSelection(.enabled)
                }
            }
        }
    }
}

struct SettingsView: View {
    var store: Store
    @State private var signingIn = false
    var body: some View {
        Form {
            if let s = store.state {
                LabeledContent("GitHub") {
                    HStack {
                        Text(store.account?.user ?? "Not signed in")
                        Button(store.account?.user == nil ? "Sign In" : "Switch Account") { signingIn = true }
                    }
                }
                Picker("Memory limit", selection: Binding(get: { Int(s.settings.memoryCapGB) }, set: { v in Task { await store.send("settings", ["memoryCapGB": v]) } })) {
                    ForEach(Array(Set([7, 8, 10, 12, 16, Int(s.settings.memoryCapGB)])).sorted(), id: \.self) { Text("\($0) GB").tag($0) }
                }
                Toggle("Only work while plugged in", isOn: Binding(get: { s.settings.pluggedInOnly }, set: { v in Task { await store.send("settings", ["pluggedInOnly": v]) } }))
                LabeledContent("Model", value: s.model.name)
            }
        }.formStyle(.grouped).sheet(isPresented: $signingIn) { SignInView(store: store) }.frame(width: 440).fixedSize(horizontal: false, vertical: true)
    }
}
