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
                ToolbarItem {
                    Menu {
                        Button("From My Repositories") { Task { await store.random() } }
                        Button("From a Public Project") { Task { await store.random(anywhere: true) } }
                    } label: { Label(store.finding ? "Finding an Issue" : "Fix a Random Issue", systemImage: store.finding ? "hourglass" : "dice") }
                    .help("Find a random open issue and try to fix it").disabled(store.state == nil || store.finding)
                }
                ToolbarItem { MemoryGauge(store: store) }
                ToolbarSpacer(.fixed)
                ToolbarItem {
                    let on = store.state?.caffeine == true
                    Button(on ? "Let Mac Sleep" : "Keep Mac Awake", systemImage: on ? "mug.fill" : "mug") {
                        Task { await store.send("caffeine", ["on": !on]) }
                    }
                    .tint(on ? .brown : nil)
                    .help(on ? "Your Mac is being kept awake. Click to let it sleep" : "Keep your Mac awake while Patchling Fixit is open")
                    .accessibilityAddTraits(on ? .isSelected : [])
                    .disabled(store.state == nil)
                }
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
    @State private var editing = false
    var body: some View {
        Button { editing = true } label: { gauge }
            .disabled(store.state == nil)
            .popover(isPresented: $editing, arrowEdge: .bottom) { VStack(alignment: .leading, spacing: 16) { MemoryLimit(store: store); Divider(); ComputeSplit(store: store) }.padding(18).frame(width: 320) }
    }
    private var gauge: some View {
        let used = store.state?.model.memoryGB ?? 0, cap = store.state?.settings.memoryCapGB ?? 8
        return HStack(spacing: 8) {
            Gauge(value: min(used, cap), in: 0...cap) {}.gaugeStyle(.accessoryLinearCapacity).tint(used > cap * 0.9 ? .orange : .green).frame(width: 64)
            Text("\(used, specifier: "%.1f") GB").monospacedDigit().foregroundStyle(.secondary)
            if let p = store.state?.model.processor { Text(p).monospacedDigit().foregroundStyle((store.state?.model.onGPU ?? 100) < 100 ? AnyShapeStyle(.orange) : AnyShapeStyle(.secondary)) }
        }
        .padding(.horizontal, 10)
        .help("Memory the model uses, and whether it is on the GPU or CPU. Click for details and the \(cap.formatted()) GB limit")
        .accessibilityElement(children: .ignore).accessibilityLabel("Model usage").accessibilityValue(String(format: "%.1f of %.1f gigabytes", used, cap))
    }
}

struct MemoryLimit: View {
    var store: Store
    @State private var value: Double?
    private var saved: Double { store.state?.settings.memoryCapGB ?? 8 }
    private var best: Double { store.state?.comfortGB ?? 8 }
    private var least: Double { store.state?.leastGB ?? 7 }
    private var note: String {
        let v = value ?? saved
        if v < least { return "Too small for the model in use, which needs at least \(least.formatted()) GB." }
        if v < best { return "Works, but it has to reread files more often, so fixes take longer." }
        return v == best ? "Recommended for the model in use." : "More than the model in use needs. Useful for a larger model."
    }
    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack { Text("Memory limit").font(.headline); Spacer(); Text("\((value ?? saved).formatted()) GB").monospacedDigit() }
            Slider(value: Binding(get: { value ?? saved }, set: { value = $0 }), in: 4...max(8, store.state?.maxMemoryGB ?? 16), step: 0.5) { Text("Memory limit") } onEditingChanged: { dragging in
                if !dragging, let v = value { Task { await store.send("settings", ["memoryCapGB": v]); value = nil } }
            }.labelsHidden()
            if saved != best, value == nil { Button("Use Recommended (\(best.formatted()) GB)") { Task { await store.send("settings", ["memoryCapGB": best]) } } }
            if let r = store.state?.room, (value ?? saved) >= least { Text("Room for about \(r.tokens(at: value ?? saved).formatted()) tokens of conversation").font(.callout).monospacedDigit() }
            Text(note).font(.callout).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
        }
    }
}

struct ComputeSplit: View {
    var store: Store
    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            if let m = store.state?.model, let p = m.processor {
                HStack { Text("Processor").font(.headline); Spacer(); Text(p).monospacedDigit() }
                Gauge(value: m.onGPU ?? 0, in: 0...100) {}.gaugeStyle(.accessoryLinearCapacity).tint((m.onGPU ?? 0) >= 100 ? .green : .orange).accessibilityHidden(true)
                Text((m.onGPU ?? 0) >= 100 ? "The whole model is on the GPU, which is the fastest setup." : "Part of the model is on the CPU, which is much slower. A smaller model would fit on the GPU.").font(.callout).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
                if let o = m.otherGPU, o >= 20 { Text("Other apps are using \(Int(o))% of the GPU, which slows fixes.").font(.callout).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true) }
            } else {
                Text("Processor").font(.headline)
                Text("Shows whether the model is on the GPU or CPU once it is loaded.").font(.callout).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
            }
        }
    }
}

struct Sidebar: View {
    @Bindable var store: Store
    @ViewBuilder func fixes(_ title: String, _ jobs: [Job]) -> some View {
            if !jobs.isEmpty {
                Section(title) {
                    ForEach(jobs) { job in
                        Label {
                            VStack(alignment: .leading, spacing: 1) {
                                Text(job.name).lineLimit(2)
                                Text("\(job.status == "running" ? job.stage.flatMap(Stage.init)?.name ?? job.label : job.label), \(job.repo.split(separator: "/").last ?? "") #\(job.number)").font(.caption).foregroundStyle(.secondary).lineLimit(1)
                            }
                        } icon: {
                            if job.status == "running", let s = job.stage.flatMap(Stage.init) { Image(systemName: s.symbol).foregroundStyle(s.color) }
                            else { Image(systemName: job.symbol).foregroundStyle(job.tint) }
                        }
                        .tag(Selection.job(job.id))
                        .contextMenu {
                            if job.active { Button("Stop") { Task { await store.send("stop", ["id": job.id]) } } }
                            else { Button("Discard", role: .destructive) { Task { await store.discard(job.id) } } }
                        }
                    }
                }
            }
    }
    var body: some View {
        List(selection: $store.selection) {
            Label("Models", systemImage: "cpu").tag(Selection.models)
            Label("History", systemImage: "clock.arrow.circlepath").badge(store.history.count).tag(Selection.history)
            fixes("Fixes", store.openJobs.filter { !$0.fromOnline })
            fixes("Random Fixes from Online", store.openJobs.filter(\.fromOnline))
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
        if let f = store.fatal { ContentUnavailableView("Patchling Fixit had to stop", systemImage: "exclamationmark.triangle", description: Text(f)) }
        else { ContentUnavailableView("Pick an issue to fix", systemImage: "bandage", description: Text("Choose a repository, then an issue. Patchling Fixit works in the background, even with this window closed. \(store.state?.settings.autoPR == true ? "It opens a draft pull request when tests pass, and never merges." : "Nothing goes to GitHub until you approve it.")")) }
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
                Button("Fix a Random Issue", systemImage: "dice") { Task { await store.random(repo: repo) } }.disabled(store.finding || issues?.isEmpty != false)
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
    @State private var sharing = false
    // Reload when the summary the app already polls says something moved.
    private var live: Job? { store.jobs.first { $0.id == id } }

    var body: some View {
        ScrollView {
            if let job {
                VStack(alignment: .leading, spacing: 22) {
                    header(job)
                    if let p = job.problem, !p.isEmpty { section("What was wrong") { Text(p).textSelection(.enabled).frame(maxWidth: 680, alignment: .leading) } }
                    if let c = job.changes, !c.isEmpty { section("What changed") { Text(c).textSelection(.enabled).frame(maxWidth: 680, alignment: .leading) } }
                    if let s = job.summary, !s.isEmpty { section("Summary") { Text(s).textSelection(.enabled).frame(maxWidth: 680, alignment: .leading) } }
                    if let d = job.diff, !d.isEmpty { section("Code") { DiffView(diff: d) } }
                    if let log = job.log, !log.isEmpty { section("What it did") { LogView(log: log) } }
                }
                .padding(28).frame(maxWidth: 940, alignment: .leading).frame(maxWidth: .infinity)
            }
        }
        .safeAreaBar(edge: .bottom) { if let job { actions(job) } }
        .sheet(isPresented: $sharing) { ShareView(store: store, id: id) { await load() } }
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
            if !job.isClosed, let s = job.stage.flatMap(Stage.init) { StageStrip(current: s, active: job.active) }
            if job.status == "review" { tests(job); confirmed(job) }
            if !job.isClosed, let n = job.needs, !n.isEmpty { Label(n, systemImage: "wrench.and.screwdriver.fill").foregroundStyle(.orange).textSelection(.enabled) }
            if let e = job.error, !e.isEmpty { Label(e, systemImage: "exclamationmark.triangle").foregroundStyle(.orange).textSelection(.enabled) }
            if job.status == "review", let b = job.blocked, !b.isEmpty { Label("Patchling Fixit will not open this pull request because \(b).", systemImage: "hand.raised.fill").foregroundStyle(.orange) }
            else if job.status == "review", let h = job.held, !h.isEmpty { Label("Not opened automatically because \(h).", systemImage: "hand.raised").foregroundStyle(.secondary) }
            if job.status == "review", job.foreign == true { Label("This is someone else's project. Opening a pull request makes a public copy of it on your account and posts under your name. Check the fix and the project's contribution rules first.", systemImage: "person.2").foregroundStyle(.secondary) }
            if let w = job.warning, !w.isEmpty { Label(w, systemImage: "exclamationmark.shield").foregroundStyle(.orange).textSelection(.enabled) }
            let ci = (job.files ?? []).filter { $0.hasPrefix(".github/") }
            if !ci.isEmpty { Label("This changes GitHub automation, which can run with access to your secrets. Check it closely: \(ci.joined(separator: ", "))", systemImage: "exclamationmark.shield").foregroundStyle(.orange) }
        }
    }
    @ViewBuilder func confirmed(_ job: Job) -> some View {
        switch job.confirmed {
        case "test": Label("Confirmed: a new test fails without this fix", systemImage: "checkmark.seal.fill").foregroundStyle(.green)
        case "bug": Label("Confirmed: the bug happened before this fix and no longer does", systemImage: "checkmark.seal.fill").foregroundStyle(.green)
        case "review": Label("The model judged that this resolves the issue. No test proves it", systemImage: "checkmark.seal").foregroundStyle(.secondary)
        case "doubt": Label("A second look doubts that this resolves the issue", systemImage: "exclamationmark.triangle.fill").foregroundStyle(.orange)
        case "against": Label("The model's own test fails with this fix. Check it before you use it", systemImage: "exclamationmark.triangle.fill").foregroundStyle(.orange)
        case "unsure": Label("Not confirmed that this resolves the issue", systemImage: "questionmark.circle.fill").foregroundStyle(.orange)
        default: EmptyView()
        }
    }
    @ViewBuilder func tests(_ job: Job) -> some View {
        switch job.tests {
        case "passed": Label(job.check == "build" ? "It still builds. There are no tests to prove the fix" : "Tests pass", systemImage: "checkmark.circle.fill").foregroundStyle(.green)
        case "failed": Label((job.check == "build" ? "It does not build" : "Tests fail") + (job.baseline == "failed" ? ", as before this change" : ""), systemImage: "xmark.circle.fill").foregroundStyle(.orange)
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
                        .buttonStyle(.glassProminent).disabled(sending || title.isEmpty || job.blocked?.isEmpty == false)
                case "failed", "gave_up", "stopped":
                    Button("Discard", role: .destructive) { Task { await store.discard(id) } }.buttonStyle(.glass)
                    Button(job.outOfScope == true ? "Fix It Anyway" : "Try Again") { Task { await store.fix(job.repo, job.number, job.name, replacing: job, anyway: job.outOfScope == true) } }.buttonStyle(.glassProminent)
                case "done", "discarded":
                    if let u = job.shared.flatMap(URL.init) { Link("Shared", destination: u) }
                    else if job.prState == "merged", store.state?.settings.library == "shared" { Button("Share Solution") { sharing = true }.buttonStyle(.glass) }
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
                        Text(l.isEmpty ? " " : l.hasPrefix("@@") ? AttributedString(l) : AttributedString(String(l.prefix(1))) + Code.color(String(l.dropFirst()), hash: Code.usesHash(f.name))).font(.callout.monospaced()).foregroundStyle(l.hasPrefix("@@") ? .secondary : .primary)
                            .padding(.horizontal, 14).padding(.vertical, 1.5).frame(maxWidth: .infinity, alignment: .leading)
                            .background(l.hasPrefix("+") ? Color.green.opacity(0.14) : l.hasPrefix("-") ? Color.red.opacity(0.13) : .clear)
                    }
                }.textSelection(.enabled).padding(.vertical, 6)
            }
            .background(.background.secondary, in: .rect(cornerRadius: 14)).clipShape(.rect(cornerRadius: 14))
        }
    }
}

struct ShareView: View {
    struct Entry: Decodable { var type: String, lang: String, signs: String, cause: String, fix: String }
    struct Preview: Decodable { var entry: Entry, repo: String }
    var store: Store, id: String, done: () async -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var preview: Preview?
    @State private var error: String?
    @State private var sending = false
    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            Text("Share this solution").font(.title2.bold())
            if let p = preview {
                Text("This is everything that will be posted. It will be public, under your GitHub name, at \(p.repo).").foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
                line("Problem", p.entry.signs); line("Cause", p.entry.cause); line("Fix", p.entry.fix); line("Type", [p.entry.type, p.entry.lang].filter { !$0.isEmpty }.joined(separator: ", "))
            } else if let error { Text(error).foregroundStyle(.secondary) } else { ProgressView() }
            HStack {
                Spacer()
                Button(preview == nil ? "Close" : "Cancel") { dismiss() }.keyboardShortcut(.cancelAction)
                if preview != nil { Button(sending ? "Sharing" : "Share Publicly") { sending = true; Task { if await store.send("share", ["id": id]) { await done(); dismiss() }; sending = false } }.buttonStyle(.borderedProminent).disabled(sending) }
            }
        }.padding(22).frame(width: 460)
        .task { do { preview = try await store.call("share", query: ["id": id]) } catch { self.error = error.localizedDescription } }
    }
    private func line(_ name: String, _ text: String) -> some View {
        VStack(alignment: .leading, spacing: 2) { Text(name).font(.callout).foregroundStyle(.secondary); Text(text).textSelection(.enabled).fixedSize(horizontal: false, vertical: true) }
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
                MemoryLimit(store: store)
                Toggle(isOn: Binding(get: { s.settings.autoPR }, set: { v in Task { await store.send("settings", ["autoPR": v]) } })) {
                    Text("Open draft pull requests automatically")
                    Text("Only when tests pass. Patchling Fixit waits for you if a fix touches GitHub automation or looks suspicious. It never merges.")
                }
                Toggle(isOn: Binding(get: { s.settings.autoRandom == true }, set: { v in Task { await store.send("settings", ["autoRandom": v]) } })) {
                    Text("Open them for random issues too")
                    Text("Includes other people's public projects. Each one makes a public copy of the project on your account and posts a draft under your name. The same checks apply, and projects that refuse AI-written changes are skipped.")
                }
                Toggle("Only work while plugged in", isOn: Binding(get: { s.settings.pluggedInOnly }, set: { v in Task { await store.send("settings", ["pluggedInOnly": v]) } }))
                LabeledContent("Model", value: s.model.name)
                Section {
                    Picker("Solutions library", selection: Binding(get: { s.settings.library }, set: { v in Task { await store.send("settings", ["library": v]) } })) {
                        Text("Shared, or local when offline").tag("shared"); Text("Local only").tag("local"); Text("Off").tag("off")
                    }
                    if s.settings.library != "off" {
                        LabeledContent("Learned on this Mac") {
                            HStack { Text("\(s.library.local)"); Button("Forget") { Task { await store.send("forget-library", [:]) } }.disabled(s.library.local == 0) }
                        }
                    }
                    if s.settings.library == "shared" { LabeledContent("Shared", value: "\(s.library.shared)") }
                } footer: {
                    Text(s.library.status.isEmpty ? "Fixes you merge are saved as hints for similar issues. Your issues are never sent anywhere, and nothing is shared unless you choose Share Solution on a merged fix." : s.library.status)
                }
                ClaudeSection(store: store)
                HuggingFaceSection(store: store)
            }
        }.formStyle(.grouped).sheet(isPresented: $signingIn) { SignInView(store: store) }.frame(width: 440).fixedSize(horizontal: false, vertical: true)
    }
}
