import SwiftUI

struct GitFile: Decodable, Identifiable, Equatable { var path: String, kind: String, secret: Bool; var id: String { path } }
struct GitCommit: Decodable, Identifiable, Equatable { var id: String, text: String, by: String, at: Double, here: Bool }
struct GitRemote: Decodable, Equatable { var name: String, url: String, host: String, repo: String }
struct GitState: Decodable, Equatable {
    var uses: Bool
    var branch: String?, first: Bool?, upstream: String?, ahead: Int?, behind: Int?, files: [GitFile]?, more: Int?, outside: Int?, busyWith: String?, aside: Int?, main: String?, isMain: Bool?, remote: GitRemote?, here: [String]?, online: [String]?, commits: [GitCommit]?
}
struct PullState: Decodable, Equatable {
    struct Pull: Decodable, Equatable { var number: Int, title: String, url: String, state: String, draft: Bool }
    struct Checks: Decodable, Equatable { var total: Int, failed: [String], waiting: Int }
    var hub: Bool, page: String?, main: String?, to: String?, canPush: Bool?, pr: Pull?, checks: Checks?
}
struct HubState: Decodable, Equatable {
    struct Login: Decodable, Equatable { var state: String, code: String?, url: String?, error: String? }
    struct Clone: Decodable, Equatable { var state: String, name: String?, problem: String?, folder: String?, chat: String? }
    var user: String, problem: String, login: Login, clone: Clone, place: String
}
struct HubRepo: Decodable, Identifiable, Equatable { var name: String, `private`: Bool, about: String; var id: String { name } }

// Git for the folder of this chat: what changed, committing, branches, and what is on GitHub.
struct GitPanel: View {
    var store: Store, folder: String, chat: String, busy: Bool
    var close: (() -> Void)? // when it covers the chat
    @State private var git: GitState?
    @State private var pull: PullState?
    @State private var left: Set<String> = [] // changes that do not go into the commit
    @State private var seen: Set<String> = [] // changes that were looked at before, so a secret is only left out once by itself
    @State private var message = ""
    @State private var working = ""
    @State private var said = ""
    @State private var link = ""
    @State private var problem = ""
    @State private var sheet: Sheet?
    @State private var asking: Ask?
    enum Sheet: Identifiable { case change(GitFile), commit(GitCommit), branch, pull, connect; var id: String { switch self { case .change(let f): "c" + f.path; case .commit(let c): "h" + c.id; case .branch: "branch"; case .pull: "pull"; case .connect: "connect" } } }
    enum Ask: Equatable { case discard([String]), merge, call, delete(String) }

    private var files: [GitFile] { git?.files ?? [] }
    private var picked: [String] { files.map(\.path).filter { !left.contains($0) } }
    private var merging: Bool { git?.busyWith == "merge" }
    private var blocked: Bool { store.state?.internet.blocked == true }

    var body: some View {
        Form {
            if let close { Button("Back to Chat", systemImage: "chevron.left", action: close).buttonStyle(.link) }
            if let g = git {
                if g.uses { top(g); if !working.isEmpty || !said.isEmpty || !problem.isEmpty { news }; changes(g); online(g); history(g) } else { none; if !working.isEmpty || !problem.isEmpty { news } }
            } else { ProgressView().frame(maxWidth: .infinity) }
        }
        .formStyle(.grouped)
        .task(id: folder) { while !Task.isCancelled { await load(); try? await Task.sleep(for: .seconds(3)) } }
        .task(id: "\(folder)\(git?.branch ?? "")\(git?.remote?.url ?? "")\(blocked)") { while !Task.isCancelled { await loadPull(); try? await Task.sleep(for: .seconds(60)) } }
        .task(id: folder) { guard !blocked else { return }; let _: Reply? = try? await store.call("git", body: ["folder": folder, "do": "fetch"]); await load() }
        .sheet(item: $sheet) { s in
            switch s {
            case .change(let f): ChangeSheet(store: store, folder: folder, title: f.path, file: f.path)
            case .commit(let c): ChangeSheet(store: store, folder: folder, title: c.text, commit: c.id)
            case .branch: BranchSheet { n in act("branch", ["text": n]) }
            case .pull: PullSheet(to: pull?.to ?? "", main: pull?.main ?? "main", title: git?.commits?.first?.text ?? "", uncommitted: !files.isEmpty) { t, b, d in act("open-pr", ["text": t, "body": b, "draft": d]) }
            case .connect: ConnectSheet(store: store, folder: folder, had: git?.remote != nil) { t, l in said = t; link = l; problem = ""; Task { await load(); await loadPull() } }
            }
        }
        .confirmationDialog(question, isPresented: Binding(get: { asking != nil }, set: { if !$0 { asking = nil } })) {
            switch asking {
            case .discard(let f): Button("Undo These Changes", role: .destructive) { act("discard", ["files": f]) }
            case .merge: Button("Merge") { act("merge-pr") }
            case .call: Button("Call Off the Merge", role: .destructive) { act("abort") }
            case .delete(let b): Button("Delete Branch", role: .destructive) { act("delete-branch", ["text": b]) }
            case nil: EmptyView()
            }
        } message: { Text(answer) }
    }
    private var question: String {
        switch asking { case .discard(let f): f.count == 1 ? "Undo the changes to \(f[0])?" : "Undo the changes to \(f.count) files?"; case .merge: "Merge this pull request on GitHub?"; case .call: "Call off the merge?"; case .delete(let b): "Delete the branch \(b) on this Mac?"; case nil: "" }
    }
    private var answer: String {
        switch asking { case .discard: "The files go back to the last commit. The changes are put aside, so you can still bring them back."; case .merge: "This changes the project for everyone, and cannot be undone here."; case .call: "What you changed to solve the conflicts is lost."; case .delete: "A branch with commits that are nowhere else is kept."; case nil: "" }
    }

    // MARK: Parts

    private var none: some View {
        Section {
            Text("This folder does not use git yet. With git, every version of your project is kept, and you can put it on GitHub.").foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
            Button("Start Using Git") { act("init") }.disabled(!working.isEmpty)
            Button("Put It on GitHub…") { sheet = .connect }.disabled(blocked || !working.isEmpty)
        }
    }
    @ViewBuilder private func top(_ g: GitState) -> some View {
        Section {
            HStack {
                Menu {
                    Button("New Branch…", systemImage: "plus") { sheet = .branch }
                    Section("On this Mac") { ForEach((g.here ?? []).prefix(30), id: \.self) { b in Button { if b != g.branch { act("branch", ["text": b]) } } label: { if b == g.branch { Label(b, systemImage: "checkmark") } else { Text(b) } } } }
                    if let o = g.online, !o.isEmpty { Menu("Only Online") { ForEach(o.prefix(50), id: \.self) { b in Button(b) { act("branch", ["text": b]) } } } }
                    let others = (g.here ?? []).filter { $0 != g.branch }
                    if !others.isEmpty {
                        Divider()
                        Menu("Merge into \(g.branch ?? "this branch")") { ForEach(others.prefix(30), id: \.self) { b in Button(b) { act("merge", ["text": b]) } } }.disabled(merging)
                        Menu("Delete a Branch") { ForEach(others.prefix(30), id: \.self) { b in Button(b) { asking = .delete(b) } } }
                    }
                } label: { Label(g.branch.flatMap { $0.isEmpty ? nil : $0 } ?? "No branch", systemImage: "arrow.triangle.branch").lineLimit(1).truncationMode(.middle) }
                    .disabled(busy || !working.isEmpty).help(busy ? "Wait until the chat is done" : "Switch, make or merge a branch")
            }
            if g.remote != nil {
                HStack {
                    Button((g.behind ?? 0) > 0 ? "Pull \(g.behind!)" : "Pull", systemImage: "arrow.down") { act("pull") }.disabled(busy || merging).help("Get the newest commits")
                    Button((g.ahead ?? 0) > 0 ? "Push \(g.ahead!)" : "Push", systemImage: "arrow.up") { act("push") }.disabled(g.first == true || merging || ((g.ahead ?? 0) == 0 && !(g.upstream ?? "").isEmpty)).help("Send your commits to \(g.remote!.repo.isEmpty ? g.remote!.name : g.remote!.repo)")
                }.disabled(blocked || !working.isEmpty)
                if blocked { Text("The internet is blocked, so nothing can be pushed or pulled.").font(.callout).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true) }
            }
        }
        if let b = g.busyWith, !b.isEmpty {
            Section {
                if merging {
                    let open = files.filter { $0.kind == "conflict" }
                    Label(open.isEmpty ? "All conflicts are solved. Commit to finish the merge." : "\(open.count) \(open.count == 1 ? "file was" : "files were") changed on both sides.", systemImage: "arrow.triangle.merge").fixedSize(horizontal: false, vertical: true)
                    if !open.isEmpty { Button("Ask It to Solve Them") { Task { await store.say("Solve the merge conflicts in \(open.map { "@" + $0.path }.joined(separator: " ")). Keep what both sides meant, remove the conflict marks, and test it. Do not commit.", in: chat) } }.disabled(busy) }
                    Button("Call Off the Merge…") { asking = .call }.disabled(busy)
                } else { Label("A \(b) is under way. Finish it in Terminal.", systemImage: "exclamationmark.triangle").foregroundStyle(.orange) }
            }
        }
    }
    private var news: some View {
        Section {
            if !working.isEmpty { HStack { ProgressView().controlSize(.small); Text(working).foregroundStyle(.secondary) } }
            else if !problem.isEmpty {
                Label { Text(problem).textSelection(.enabled).fixedSize(horizontal: false, vertical: true) } icon: { Image(systemName: "exclamationmark.triangle").foregroundStyle(.orange) }
                if problem.contains("own check before a commit") { Button("Commit Anyway") { commit(checks: false) } }
                if problem.contains("Sign in to GitHub") { SignIn(store: store) { problem = ""; Task { await loadPull() } } }
            } else { Text(said).textSelection(.enabled).fixedSize(horizontal: false, vertical: true); if let u = URL(string: link), u.scheme == "https" { Link("Open in Browser", destination: u) } }
        }
    }
    @ViewBuilder private func changes(_ g: GitState) -> some View {
        Section {
            if files.isEmpty { Text(merging ? "Commit to finish the merge." : "Everything is committed.").foregroundStyle(.secondary) }
            ForEach(files) { f in row(f) }
            if let m = g.more, m > 0 { Text("And \(m) more, which go along when all are picked.").font(.callout).foregroundStyle(.secondary) }
            if !files.isEmpty || merging {
                TextField("Message", text: $message, prompt: Text("What does this change?"), axis: .vertical).labelsHidden().lineLimit(1...6)
                HStack {
                    Button("Commit") { commit() }.buttonStyle(.borderedProminent).disabled(message.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || (picked.isEmpty && !merging))
                    Button("Let It Commit") { Task { await store.say("/commit", in: chat) } }.disabled(busy || merging).help("The model looks at the changes, writes the message and commits them")
                }.disabled(!working.isEmpty)
            }
            if let a = g.aside, a > 0 { HStack { Text(a == 1 ? "Some changes are put aside." : "Changes were put aside \(a) times.").foregroundStyle(.secondary); Spacer(); Button("Bring Back") { act("back") }.disabled(busy || merging || !working.isEmpty) } }
        } header: {
            HStack {
                Text(files.isEmpty ? "Changes" : "Changes (\(files.count + (g.more ?? 0)))"); Spacer()
                if files.count > 1 {
                    Menu { Button("Pick All") { left = [] }; Button("Pick None") { left = Set(files.map(\.path)) }; Divider(); Button("Put All Aside") { act("aside") }.disabled(busy || merging); Button("Undo the Picked Changes…") { asking = .discard(picked) }.disabled(busy || merging || picked.isEmpty) } label: { Image(systemName: "ellipsis.circle") }
                        .menuStyle(.button).buttonStyle(.borderless).menuIndicator(.hidden).fixedSize().accessibilityLabel("More for these changes")
                }
            }
        }
    }
    private func row(_ f: GitFile) -> some View {
        HStack(spacing: 8) {
            Toggle(isOn: Binding(get: { !left.contains(f.path) }, set: { if $0 { left.remove(f.path) } else { left.insert(f.path) } })) { Text(f.path) }.labelsHidden().toggleStyle(.checkbox).disabled(merging)
            Button { sheet = .change(f) } label: {
                HStack(spacing: 6) {
                    VStack(alignment: .leading, spacing: 1) {
                        Text((f.path as NSString).lastPathComponent).lineLimit(1).truncationMode(.middle).strikethrough(f.kind == "deleted")
                        let d = (f.path as NSString).deletingLastPathComponent; if !d.isEmpty { Text(d).font(.caption).foregroundStyle(.secondary).lineLimit(1).truncationMode(.head) }
                        if f.secret { Text("May hold secrets").font(.caption).foregroundStyle(.orange) }
                    }
                    Spacer(minLength: 4)
                    Text(["new": "New", "deleted": "Deleted", "conflict": "Conflict"][f.kind] ?? "Changed").font(.caption).foregroundStyle(f.kind == "conflict" ? AnyShapeStyle(.orange) : AnyShapeStyle(.secondary))
                }.contentShape(.rect)
            }.buttonStyle(.plain).help("Show what changed in \(f.path)")
        }
        .contextMenu {
            Button("Show Change") { sheet = .change(f) }
            Button("Undo This Change…") { asking = .discard([f.path]) }.disabled(busy || merging)
        }
    }
    @ViewBuilder private func online(_ g: GitState) -> some View {
        Section("Online") {
            if let r = g.remote {
                LabeledContent(r.host == "github.com" ? "GitHub" : r.host.isEmpty ? "Server" : r.host) { if let p = pull?.page, let u = URL(string: p) { Link(r.repo, destination: u) } else { Text(r.repo.isEmpty ? r.url : r.repo).lineLimit(1).truncationMode(.middle).textSelection(.enabled) } }
                if let p = pull?.pr { pullRow(p, pull?.checks) }
                if pull?.hub == true, pull?.pr?.state != "open", g.branch != pull?.main, g.first != true { Button("Open a Pull Request…") { sheet = .pull }.disabled(!working.isEmpty || merging) }
                if pull?.hub == false, r.host == "github.com", !blocked { SignIn(store: store) { Task { await loadPull() } } }
                Button("Change…") { sheet = .connect }.buttonStyle(.link).disabled(blocked)
            } else {
                Text("This project is only on this Mac.").foregroundStyle(.secondary)
                Button("Connect to GitHub…") { sheet = .connect }.disabled(blocked || !working.isEmpty)
            }
        }
    }
    @ViewBuilder private func pullRow(_ p: PullState.Pull, _ c: PullState.Checks?) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            if let u = URL(string: p.url) { Link("#\(p.number) \(p.title)", destination: u).lineLimit(2) }
            Text(p.state == "merged" ? "Merged" : p.state == "closed" ? "Closed" : p.draft ? "Draft pull request" : "Open pull request").font(.callout).foregroundStyle(.secondary)
            if let c, c.total > 0 {
                if !c.failed.isEmpty { Label("Failed: \(c.failed.prefix(3).joined(separator: ", "))", systemImage: "xmark.circle").font(.callout).foregroundStyle(.orange) }
                else if c.waiting > 0 { Label("\(c.waiting) of \(c.total) checks still running", systemImage: "clock").font(.callout).foregroundStyle(.secondary) }
                else { Label("All checks passed", systemImage: "checkmark.circle").font(.callout).foregroundStyle(.secondary) }
            }
        }
        if p.state == "open", !p.draft, pull?.canPush == true { Button("Merge…") { asking = .merge }.disabled(!working.isEmpty) }
    }
    @ViewBuilder private func history(_ g: GitState) -> some View {
        if let l = g.commits, !l.isEmpty {
            Section("History") {
                ForEach(l) { c in
                    Button { sheet = .commit(c) } label: {
                        VStack(alignment: .leading, spacing: 1) {
                            Text(c.text).lineLimit(1)
                            Text("\(c.by), \(Date(timeIntervalSince1970: c.at).formatted(.relative(presentation: .named)))\(c.here && g.remote != nil ? ", not pushed" : "")").font(.caption).foregroundStyle(.secondary).lineLimit(1)
                        }.frame(maxWidth: .infinity, alignment: .leading).contentShape(.rect)
                    }.buttonStyle(.plain).help("Show commit \(c.id)")
                }
            }
        }
    }

    // MARK: Doing

    private struct Reply: Decodable { var text: String, link: String, conflicts: [String] }
    private func commit(checks: Bool = true) {
        // Without names, everything goes in. Names are sent when something was left out, or a secret was picked.
        var b: [String: Any] = ["text": message, "checks": checks]; if !merging, (git?.more ?? 0) == 0 || !left.isEmpty { b["files"] = picked }
        act("commit", b) { message = ""; left = [] }
    }
    private func act(_ what: String, _ more: [String: Any] = [:], then: @escaping () -> Void = {}) {
        guard working.isEmpty else { return }
        working = ["push": "Pushing", "pull": "Pulling", "commit": "Committing", "open-pr": "Pushing, and opening the pull request", "merge-pr": "Merging"][what] ?? "Working"; problem = ""; said = ""; link = ""
        Task {
            do { let r: Reply = try await store.call("git", body: more.merging(["folder": folder, "do": what]) { a, _ in a }); if r.conflicts.isEmpty { said = r.text; link = r.link } else { problem = r.text }; then() } catch { problem = error.localizedDescription }
            working = ""; await load(); if ["push", "open-pr", "merge-pr"].contains(what) { await loadPull() }
        }
    }
    private func load() async {
        guard let g: GitState = try? await store.call("git", query: ["folder": folder]), g != git else { return }
        let all = g.files ?? []; for f in all where f.secret && !seen.contains(f.path) { left.insert(f.path) }
        seen = Set(all.map(\.path)); left.formIntersection(seen); git = g
    }
    private func loadPull() async { if blocked { pull = nil; return }; if let p: PullState = try? await store.call("git-pull", query: ["folder": folder]) { pull = p } }
}

// MARK: - Sheets

// One changed file, or one commit.
struct ChangeSheet: View {
    var store: Store, folder: String, title: String, file = "", commit = ""
    @Environment(\.dismiss) private var dismiss
    @State private var text: String?
    @State private var note = ""
    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            Text(title).font(.headline).lineLimit(2).truncationMode(.middle)
            ScrollView {
                if let t = text { if !note.isEmpty { Text(note).foregroundStyle(.secondary).frame(maxWidth: .infinity, alignment: .leading) }; if !t.isEmpty { if commit.isEmpty, let c = CodeView(t) { c } else { Plain(text: t) } } } else { ProgressView().frame(maxWidth: .infinity) }
            }
            HStack { Spacer(); Button("Done") { dismiss() }.keyboardShortcut(.defaultAction) }
        }
        .padding(20).frame(minWidth: 560, idealWidth: 760, minHeight: 360, idealHeight: 560)
        .task {
            struct Change: Decodable { var text: String; var note: String? }
            do { let r: Change = try await (commit.isEmpty ? store.call("git-change", query: ["folder": folder, "file": file]) : store.call("git-commit", query: ["folder": folder, "id": commit])); note = r.note ?? ""; text = r.text } catch { note = error.localizedDescription; text = "" }
        }
    }
    // What git prints, with added and removed lines in colour.
    struct Plain: View {
        var text: String
        var body: some View {
            ScrollView(.horizontal) {
                LazyVStack(alignment: .leading, spacing: 1) {
                    ForEach(Array(text.split(separator: "\n", omittingEmptySubsequences: false).enumerated()), id: \.offset) { _, l in
                        let mark = l.hasPrefix("+++") || l.hasPrefix("---")
                        Text(l.isEmpty ? " " : String(l)).lineLimit(1).fixedSize().foregroundStyle(!mark && l.hasPrefix("+") ? AnyShapeStyle(.green) : !mark && l.hasPrefix("-") ? AnyShapeStyle(.red) : AnyShapeStyle(.primary))
                    }
                }.font(.callout.monospaced()).textSelection(.enabled)
            }
        }
    }
}
struct BranchSheet: View {
    var make: (String) -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var name = ""
    private var clean: String { name.trimmingCharacters(in: .whitespaces).replacingOccurrences(of: " ", with: "-") }
    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            Text("New Branch").font(.headline)
            TextField("Name", text: $name, prompt: Text("fix-login")).onSubmit(done)
            Text("Your changes that are not committed yet come along.").font(.callout).foregroundStyle(.secondary)
            HStack { Spacer(); Button("Cancel", role: .cancel) { dismiss() }.keyboardShortcut(.cancelAction); Button("Make Branch", action: done).keyboardShortcut(.defaultAction).disabled(clean.isEmpty) }
        }.padding(20).frame(width: 380)
    }
    private func done() { guard !clean.isEmpty else { return }; make(clean); dismiss() }
}
struct PullSheet: View {
    var to: String, main: String
    @State var title: String
    var uncommitted: Bool
    var open: (String, String, Bool) -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var text = ""
    @State private var draft = true
    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            Text("Open a Pull Request").font(.headline)
            Text("Pushes this branch, and proposes it for \(main) in \(to). Everyone who can open that repository can see it.").font(.callout).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
            TextField("Title", text: $title)
            TextField("What changed, and why", text: $text, axis: .vertical).lineLimit(5...12)
            Toggle("Open as a draft", isOn: $draft)
            if uncommitted { Label("Changes that are not committed yet do not go along.", systemImage: "exclamationmark.triangle").font(.callout).foregroundStyle(.orange) }
            HStack { Spacer(); Button("Cancel", role: .cancel) { dismiss() }.keyboardShortcut(.cancelAction); Button("Open Pull Request") { open(title, text, draft); dismiss() }.keyboardShortcut(.defaultAction).disabled(title.trimmingCharacters(in: .whitespaces).isEmpty) }
        }.textFieldStyle(.roundedBorder).padding(20).frame(width: 480)
    }
}

// Signing in happens on GitHub's own page with a code. The sign-in is kept in the keychain, by GitHub's own tool.
struct SignIn: View {
    var store: Store
    var done: () -> Void = {}
    @State private var hub: HubState?
    @State private var waiting = false
    @State private var problem = ""
    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            if let l = hub?.login, waiting, l.state == "waiting", let c = l.code {
                Text("Type this code on GitHub:").foregroundStyle(.secondary)
                Text(c).font(.title2.monospaced()).textSelection(.enabled)
                HStack { Button("Copy Code and Open GitHub") { NSPasteboard.general.clearContents(); NSPasteboard.general.setString(c, forType: .string); if let u = URL(string: l.url ?? "") { NSWorkspace.shared.open(u) } }; Button("Cancel") { waiting = false; Task { await store.send("github-cancel", [:]) } } }
            } else { Button("Sign In to GitHub") { start() }.disabled(waiting) }
            if !problem.isEmpty { Text(problem).font(.callout).foregroundStyle(.orange).fixedSize(horizontal: false, vertical: true) }
        }
        .task(id: waiting) {
            while waiting, !Task.isCancelled {
                if let h: HubState = try? await store.call("github") { hub = h; if h.login.state == "done" { waiting = false; done(); return }; if h.login.state == "failed" { waiting = false; problem = h.login.error ?? "That did not work."; return } }
                try? await Task.sleep(for: .seconds(2))
            }
        }
    }
    private func start() { problem = ""; Task { do { let _: HubState.Login = try await store.call("github-login", body: [:]); waiting = true } catch { problem = error.localizedDescription } } }
}

// The repositories of the person, to pick one from. An address of any other site can be typed.
struct RepoList: View {
    var store: Store
    @Binding var pick: String
    @State private var all: [HubRepo]?
    @State private var hub: HubState?
    @State private var problem = ""
    private var shown: [HubRepo] { let q = pick.trimmingCharacters(in: .whitespaces); return (all ?? []).filter { q.isEmpty || q == $0.name || $0.name.localizedCaseInsensitiveContains(q) } }
    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            TextField("Repository", text: $pick, prompt: Text("Search, or type owner/name or an address")).autocorrectionDisabled()
            if hub?.user.isEmpty == true { SignIn(store: store) { Task { await load() } } }
            else if let all, !all.isEmpty {
                List(shown, selection: Binding(get: { Optional(pick) }, set: { if let p = $0 { pick = p } })) { r in
                    HStack { VStack(alignment: .leading) { Text(r.name).lineLimit(1); if !r.about.isEmpty { Text(r.about).font(.caption).foregroundStyle(.secondary).lineLimit(1) } }; Spacer(); if r.private { Image(systemName: "lock").foregroundStyle(.secondary).accessibilityLabel("Private") } }.tag(r.name)
                }.frame(height: 220).clipShape(.rect(cornerRadius: 8))
            } else if problem.isEmpty { ProgressView().controlSize(.small) }
            if !problem.isEmpty { Text(problem).font(.callout).foregroundStyle(.orange).fixedSize(horizontal: false, vertical: true) }
        }.task { await load() }
    }
    private func load() async {
        do { let h: HubState = try await store.call("github", query: ["now": "1"]); hub = h; problem = h.problem; if !h.user.isEmpty { all = try await store.call("github-repos") } } catch { problem = error.localizedDescription }
    }
}
struct ConnectSheet: View {
    var store: Store, folder: String, had: Bool
    var done: (String, String) -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var push = true
    @State private var new = true
    @State private var name = ""
    @State private var pick = ""
    @State private var hidden = true
    @State private var busy = false
    @State private var problem = ""
    @State private var user: String?
    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            Text("Connect to a Repository").font(.headline)
            Picker("Repository", selection: $new) { Text("New on GitHub").tag(true); Text("One That Exists").tag(false) }.pickerStyle(.segmented).labelsHidden()
            if new {
                if user == "" { SignIn(store: store) { Task { await who() } } }
                TextField("Name", text: $name, prompt: Text("Name, or company/name"))
                Toggle("Private, so only people you invite can see it", isOn: $hidden)
                if !hidden { Label("Anyone on the internet can read a public repository.", systemImage: "globe").font(.callout).foregroundStyle(.orange) }
            } else { RepoList(store: store, pick: $pick) }
            Toggle("Put this project there now", isOn: $push)
            Text(push ? "Makes a first commit if there is none, and pushes this branch." : "Only connects them. You commit and push when you want.").font(.callout).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
            if had { Label("This folder is connected already. The new repository takes its place. Nothing online is deleted.", systemImage: "info.circle").font(.callout).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true) }
            if !problem.isEmpty { Text(problem).font(.callout).foregroundStyle(.orange).textSelection(.enabled).fixedSize(horizontal: false, vertical: true) }
            HStack { if busy { ProgressView().controlSize(.small) }; Spacer(); Button("Cancel", role: .cancel) { dismiss() }.keyboardShortcut(.cancelAction); if problem.contains("may hold passwords or keys") { Button("Put It There Anyway") { go(sure: true) }.disabled(busy || (new ? name : pick).trimmingCharacters(in: .whitespaces).isEmpty) }; Button(new ? "Create Repository" : "Connect") { go() }.keyboardShortcut(.defaultAction).disabled(busy || (new ? name : pick).trimmingCharacters(in: .whitespaces).isEmpty) }
        }
        .textFieldStyle(.roundedBorder).padding(20).frame(width: 480)
        .onAppear { name = (folder as NSString).lastPathComponent.replacingOccurrences(of: " ", with: "-") }.task { await who() }
    }
    private func who() async { let h: HubState? = try? await store.call("github", query: ["now": "1"]); user = h?.user }
    private func go(sure: Bool = false) {
        struct Reply: Decodable { var text: String; var link: String? }
        busy = true; problem = ""
        Task { defer { busy = false }; do { let r: Reply = try await store.call("git-link", body: (new ? ["create": name, "private": hidden] : ["url": pick]).merging(["folder": folder, "replace": had, "push": push, "sure": sure]) { a, _ in a }); done(r.text, r.link ?? ""); dismiss() } catch { problem = error.localizedDescription } }
    }
}
// A project from nothing: a new folder that uses git, and a repository for it on GitHub if wanted.
struct NewProjectSheet: View {
    var store: Store
    @Environment(\.dismiss) private var dismiss
    @State private var name = ""
    @State private var into = ""
    @State private var online = false
    @State private var hidden = true
    @State private var busy = false
    @State private var problem = ""
    @State private var user: String?
    private var blocked: Bool { store.state?.internet.blocked != false }
    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            Text("New Project").font(.headline)
            TextField("Name", text: $name, prompt: Text("Name of the project"))
            LabeledContent("Put it in") { HStack { Text((into as NSString).abbreviatingWithTildeInPath).lineLimit(1).truncationMode(.middle); Button("Change…") { choose() } } }
            Toggle("Make a repository for it on GitHub", isOn: $online).disabled(blocked)
            if online {
                if user == "" { SignIn(store: store) { Task { await who() } } }
                Toggle("Private, so only people you invite can see it", isOn: $hidden)
                if !hidden { Label("Anyone on the internet can read a public repository.", systemImage: "globe").font(.callout).foregroundStyle(.orange) }
            }
            if !problem.isEmpty { Text(problem).font(.callout).foregroundStyle(.orange).textSelection(.enabled).fixedSize(horizontal: false, vertical: true) }
            HStack { if busy { ProgressView().controlSize(.small) }; Spacer(); Button("Cancel", role: .cancel) { dismiss() }.keyboardShortcut(.cancelAction).disabled(busy); Button("Create Project", action: go).keyboardShortcut(.defaultAction).disabled(busy || into.isEmpty || name.trimmingCharacters(in: .whitespaces).isEmpty) }
        }
        .textFieldStyle(.roundedBorder).padding(20).frame(width: 480)
        .task { await who(); online = !blocked && user?.isEmpty == false }
    }
    private func who() async { if let h: HubState = try? await store.call("github", query: ["now": "1"]) { user = h.user; if into.isEmpty { into = h.place } } }
    private func go() {
        struct Made: Decodable { var chat: String, problem: String }
        busy = true; problem = ""
        Task { defer { busy = false }; do { let m: Made = try await store.call("new-project", body: ["name": name, "into": into, "hub": online && !blocked, "private": hidden]); await store.refresh(); store.selection = .chat(m.chat); dismiss(); if !m.problem.isEmpty { store.alert = m.problem } } catch { problem = error.localizedDescription } }
    }
    private func choose() { let p = NSOpenPanel(); p.canChooseDirectories = true; p.canChooseFiles = false; p.canCreateDirectories = true; p.prompt = "Choose"; if p.runModal() == .OK, let u = p.url { into = u.path } }
}
// Gets a repository onto this Mac, and opens a chat in it.
struct CloneSheet: View {
    var store: Store
    @Environment(\.dismiss) private var dismiss
    @State private var pick = ""
    @State private var into = ""
    @State private var hub: HubState?
    @State private var started = false
    @State private var problem = ""
    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            Text("Open from GitHub").font(.headline)
            RepoList(store: store, pick: $pick).disabled(started)
            LabeledContent("Put it in") { HStack { Text((into as NSString).abbreviatingWithTildeInPath).lineLimit(1).truncationMode(.middle); Button("Change…") { choose() } } }.disabled(started)
            if !problem.isEmpty { Text(problem).font(.callout).foregroundStyle(.orange).textSelection(.enabled).fixedSize(horizontal: false, vertical: true) }
            HStack {
                if started { ProgressView().controlSize(.small); Text("Downloading").foregroundStyle(.secondary) }; Spacer()
                Button("Cancel", role: .cancel) { if started { Task { await store.send("stop-clone", [:]) } }; dismiss() }.keyboardShortcut(.cancelAction)
                Button("Download and Open") { go() }.keyboardShortcut(.defaultAction).disabled(started || into.isEmpty || !pick.contains("/"))
            }
        }
        .textFieldStyle(.roundedBorder).padding(20).frame(width: 500)
        .task { if let h: HubState = try? await store.call("github") { into = h.place } }
        .task(id: started) {
            while started, !Task.isCancelled {
                try? await Task.sleep(for: .seconds(1)); guard let h: HubState = try? await store.call("github") else { continue }
                if h.clone.state == "done", let c = h.clone.chat { await store.refresh(); store.selection = .chat(c); dismiss(); return }
                if h.clone.state != "running" { started = false; problem = h.clone.problem ?? "" }
            }
        }
    }
    private func go() { problem = ""; Task { do { let _: Empty = try await store.call("clone", body: ["url": pick, "into": into]); started = true } catch { problem = error.localizedDescription } } }
    private func choose() { let p = NSOpenPanel(); p.canChooseDirectories = true; p.canChooseFiles = false; p.canCreateDirectories = true; p.prompt = "Choose"; if p.runModal() == .OK, let u = p.url { into = u.path } }
}
