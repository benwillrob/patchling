import SwiftUI

struct ContentView: View {
    @Bindable var store: Store
    var body: some View {
        NavigationSplitView {
            Sidebar(store: store).navigationSplitViewColumnWidth(min: 230, ideal: 270)
        } detail: {
            Group {
                switch store.selection {
                case .chat(let id): ChatView(store: store, id: id).id(id)
                case .models: ModelsView(store: store)
                case nil: Welcome(store: store)
                }
            }
            // Without this, a question with several lines of text asks for more height than the window has, and its buttons end up below the edge.
            .frame(minWidth: 0, maxWidth: .infinity, minHeight: 0, maxHeight: .infinity)
            .toolbar {
                ToolbarItem { Button("New Chat", systemImage: "square.and.pencil") { store.newChat() }.help("Start a new chat in this folder").disabled(store.state == nil) }
                ToolbarItem { MemoryGauge(store: store) }
                ToolbarSpacer(.fixed)
                ToolbarItem {
                    let on = store.state?.caffeine == true
                    Button(on ? "Let Mac Sleep" : "Keep Mac Awake", systemImage: on ? "mug.fill" : "mug") { Task { await store.send("caffeine", ["on": !on]) } }
                        .tint(on ? .brown : nil)
                        .help(on ? "Your Mac is being kept awake. Click to let it sleep" : "Keep your Mac awake while Patchling Code is open")
                        .accessibilityAddTraits(on ? .isSelected : [])
                        .disabled(store.state == nil)
                }
            }
        }
        .dropDestination(for: URL.self) { urls, _ in
            guard let u = urls.first(where: \.hasDirectoryPath) else { return false }
            Task { await store.newChat(in: u.path) }; return true
        }
        .sheet(isPresented: $store.cloning) { CloneSheet(store: store) }
        .sheet(isPresented: $store.starting) { NewProjectSheet(store: store) }
        .alert("That did not work", isPresented: Binding(get: { store.alert != nil }, set: { if !$0 { store.alert = nil } })) {} message: { Text(store.alert ?? "") }
    }
}

struct Sidebar: View {
    @Bindable var store: Store
    @State private var find = ""
    @State private var renaming: Chat?
    @State private var name = ""
    var body: some View {
        List(selection: $store.selection) {
            Label("Models", systemImage: "cpu").tag(Selection.models)
            ForEach(store.state?.folders ?? []) { f in
                Section {
                    let chats = store.chats.filter { $0.folder == f.path && (find.isEmpty || $0.name.localizedCaseInsensitiveContains(find)) }
                    ForEach(chats) { row($0) }
                    if !f.there { Text("This folder is gone or not connected.").foregroundStyle(.secondary).selectionDisabled() }
                    else if chats.isEmpty, find.isEmpty { Button("Start a chat") { Task { await store.newChat(in: f.path) } }.buttonStyle(.link).selectionDisabled() }
                } header: {
                    HStack {
                        Text(f.name).lineLimit(1).truncationMode(.middle).help(f.path)
                        Spacer()
                        Button("New chat in \(f.name)", systemImage: "plus") { Task { await store.newChat(in: f.path) } }.labelStyle(.iconOnly).buttonStyle(.borderless).disabled(!f.there)
                    }
                    .contextMenu {
                        Button("Show in Finder") { NSWorkspace.shared.activateFileViewerSelecting([URL(fileURLWithPath: f.path)]) }
                        Button("Remove from List and Delete Its Chats", role: .destructive) { Task { let mine = store.current?.folder == f.path; if await store.send("forget-folder", ["folder": f.path]), mine { store.selection = nil } } }
                    }
                }
            }
        }
        .searchable(text: $find, placement: .sidebar, prompt: "Search chats")
        .alert("Rename Chat", isPresented: Binding(get: { renaming != nil }, set: { if !$0 { renaming = nil } })) {
            TextField("Name", text: $name)
            Button("Rename") { if let c = renaming { Task { await store.send("rename", ["id": c.id, "title": name]) } } }
            Button("Cancel", role: .cancel) {}
        }
        .safeAreaBar(edge: .bottom) {
            VStack(alignment: .leading, spacing: 10) {
                Menu("Open") {
                    Button("New Project…") { store.starting = true }
                    Button("Folder on This Mac…") { store.openFolder() }
                    Button("From GitHub…") { store.cloning = true }.disabled(store.state?.internet.blocked != false)
                }.menuStyle(.button).buttonStyle(.glass).fixedSize().disabled(store.state == nil)
                Text(store.statusText).lineLimit(2).font(.callout).foregroundStyle(.secondary)
            }.frame(maxWidth: .infinity, alignment: .leading).padding(.horizontal, 18).padding(.vertical, 12)
        }
    }
    func row(_ c: Chat) -> some View {
        Label {
            VStack(alignment: .leading, spacing: 1) {
                Text(c.name).lineLimit(2)
                Text(c.status == "asking" ? "Waiting for you" : c.status == "working" ? c.doing.isEmpty ? "Working" : c.doing : Date(timeIntervalSince1970: c.updated / 1000).formatted(.relative(presentation: .named))).font(.caption).foregroundStyle(.secondary).lineLimit(1)
            }
        } icon: { Image(systemName: c.symbol).foregroundStyle(c.status == "asking" ? .orange : c.status == "working" ? .brown : .secondary) }
        .tag(Selection.chat(c.id))
        .contextMenu {
            Button("Rename…") { name = c.name; renaming = c }
            Button("Copy as Text") { Task { await store.copyText(c.id) } }
            Button("Make a Copy") { Task { await store.fork(c.id) } }.disabled(c.status != "idle")
            Divider()
            if c.status == "idle" { Button("Delete Chat", role: .destructive) { Task { await store.delete(c) } } } else { Button("Stop") { Task { await store.send("stop", ["id": c.id]) } } }
        }
    }
}

struct Welcome: View {
    var store: Store
    var body: some View {
        if let f = store.fatal { ContentUnavailableView("Patchling Code had to stop", systemImage: "exclamationmark.triangle", description: Text(f)) }
        else {
            ContentUnavailableView { Label("Open a project folder", systemImage: "terminal") } description: {
                Text("Then say what you want. A model on this Mac reads the code, changes it and tests it. Your code never leaves your Mac.")
            } actions: {
                VStack(spacing: 12) {
                    Button("Open Folder") { store.openFolder() }.buttonStyle(.glassProminent).controlSize(.large).disabled(store.state == nil)
                    Button("New Project") { store.starting = true }.buttonStyle(.glass).controlSize(.large).disabled(store.state == nil)
                    Button("Open from GitHub") { store.cloning = true }.buttonStyle(.glass).controlSize(.large).disabled(store.state?.internet.blocked != false)
                }
            }
        }
    }
}

// MARK: - Chat

struct ChatView: View {
    var store: Store, id: String
    @State private var items: [Item] = []
    @State private var now: ChatState?
    @State private var shown = 150
    @AppStorage("gitPanel") private var gitPanel = false
    @State private var narrow = false
    private var chat: Chat? { now?.chat ?? store.chats.first { $0.id == id } }

    // The panel is a plain column and not an inspector. That one is a split view inside a split view, and the two could keep
    // changing each other's size until macOS ended the app. In a narrow window it takes the place of the chat.
    var body: some View {
        HStack(spacing: 0) {
            if !(gitPanel && narrow) { talk }
            if gitPanel, let f = chat?.folder {
                if !narrow { Divider() }
                GitPanel(store: store, folder: f, chat: id, busy: store.chats.contains { $0.folder == f && $0.status != "idle" }, close: narrow ? { gitPanel = false } : nil).frame(width: narrow ? nil : 320)
            }
        }
        .frame(minWidth: 0, maxWidth: .infinity, minHeight: 0, maxHeight: .infinity)
        .onGeometryChange(for: Bool.self) { $0.size.width < 680 } action: { narrow = $0 }
        .navigationTitle(chat?.name ?? "").navigationSubtitle(chat?.folderName ?? "")
        .toolbar {
            ToolbarSpacer(.fixed)
            ToolbarItem {
                Button("Undo Changes", systemImage: "arrow.uturn.backward") { Task { await store.send("undo", ["id": id]) } }
                    .help("Put back the files it changed for your last question").disabled(chat?.canUndo != true)
            }
            ToolbarItem {
                Button("Git", systemImage: "arrow.triangle.branch") { gitPanel.toggle() }.help(gitPanel ? "Hide the Git panel" : "Commits, branches and GitHub").accessibilityAddTraits(gitPanel ? .isSelected : [])
            }
        }
        .task {
            var after = 0
            while !Task.isCancelled {
                do {
                    let r: ChatState = try await store.call("watch", query: ["id": id, "after": String(after)])
                    var all = items
                    if r.count < all.count { all.removeLast(all.count - r.count) }
                    for i in r.items { if i.i < all.count { all[i.i] = i } else { all.append(i) } }
                    after = r.v; items = all; now = r
                } catch is CancellationError { return } catch { try? await Task.sleep(for: .seconds(1)) }
            }
        }
    }
    private var talk: some View {
        Group {
            if now == nil { ProgressView() }
            else if items.isEmpty { start }
            else {
                ScrollView {
                    // Not a lazy stack: one that starts at the bottom can stay blank. Long chats fold away their start instead.
                    VStack(alignment: .leading, spacing: 16) {
                        if items.count > shown { Button("Show Earlier Messages") { shown += 150 }.buttonStyle(.link).frame(maxWidth: .infinity) }
                        ForEach(items.suffix(shown)) { i in
                            if i.kind == "user" { UserRow(store: store, chat: id, item: i, busy: chat?.status != "idle") } else { ItemView(item: i).equatable() }
                        }
                        if chat?.status == "working" { working }
                    }
                    .padding(28).frame(maxWidth: 940, alignment: .leading).frame(maxWidth: .infinity)
                }
                .defaultScrollAnchor(.bottom)
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .safeAreaBar(edge: .bottom) {
            VStack(spacing: 12) {
                if let n = now { Progress(store: store, chat: id, todos: n.todos, tasks: n.tasks, loop: n.chat.loop) }
                if let q = now?.pending { QuestionView(store: store, chat: id, question: q) }
                Composer(store: store, id: id, chat: chat, used: now?.used ?? 0, limit: now?.limit ?? 0, question: now?.pending?.kind == "question", said: items.filter { $0.kind == "user" }.map(\.text))
            }.padding(.horizontal, 28).padding(.vertical, 14).frame(maxWidth: 940)
        }
    }
    // Asked again by the list of chats, which also hears about a model that is loading or waiting for its turn.
    private var doing: String { store.chats.first { $0.id == id }.map(\.doing).flatMap { $0.isEmpty ? nil : $0 } ?? chat?.doing ?? "" }
    @ViewBuilder private var working: some View {
        HStack(spacing: 10) {
            ProgressView().controlSize(.small)
            Text(now?.chat.doing.isEmpty == false ? now!.chat.doing : doing).foregroundStyle(.secondary).lineLimit(1)
            if store.state?.model.waitingFor == "Patchling" { Button("Pause Patchling") { Task { await store.send("pause-patchling", [:]) } }.help("Pauses Patchling’s fix, so this chat can use the model now") }
        }.padding(.top, 2)
    }
    private var start: some View {
        ContentUnavailableView {
            Label("What should it do?", systemImage: "terminal")
        } description: { Text("It works in \(chat?.folderName ?? "this folder") and can only change files there.") } actions: {
            GlassEffectContainer(spacing: 10) {
                HStack(spacing: 10) {
                    ForEach(["Explain this project", "Find a bug and fix it", "Add tests for the most important code"], id: \.self) { s in Button(s) { store.drafts[id] = s }.buttonStyle(.glass) }
                }
            }
        }
    }
}

// One of the person's own messages, with a way back to it.
struct UserRow: View {
    var store: Store, chat: String, item: Item, busy: Bool
    @State private var over = false
    var body: some View {
        HStack(alignment: .center, spacing: 8) {
            Spacer(minLength: 0)
            Menu {
                Button("Go Back to Here, Chat and Files") { Task { await store.goBack(chat, to: item.i, "both") } }
                Button("Go Back, Chat Only") { Task { await store.goBack(chat, to: item.i, "chat") } }
                Button("Go Back, Files Only") { Task { await store.goBack(chat, to: item.i, "files") } }
                Divider()
                Button("Copy the Chat up to Here") { Task { await store.fork(chat, at: item.i) } }
            } label: { Label("Go back to this message", systemImage: "clock.arrow.circlepath").labelStyle(.iconOnly) }
                .menuStyle(.button).buttonStyle(.borderless).menuIndicator(.hidden).fixedSize().foregroundStyle(.secondary).disabled(busy).opacity(over && !busy ? 1 : 0).help("Go back to before this message")
            ItemView(item: item).equatable().fixedSize(horizontal: false, vertical: true)
        }.contentShape(.rect).onHover { over = $0 }
    }
}
// What it still has to do, and what keeps running meanwhile.
struct Progress: View {
    var store: Store, chat: String, todos: [Todo], tasks: [BackTask], loop: String
    @State private var open = true
    private var left: Int { todos.filter { $0.status != "done" }.count }
    private var running: [BackTask] { tasks.filter { $0.state == "running" } }
    var body: some View {
        if left > 0 || !running.isEmpty || !loop.isEmpty {
            VStack(alignment: .leading, spacing: 8) {
                if left > 0 {
                    DisclosureGroup(isExpanded: $open) {
                        VStack(alignment: .leading, spacing: 5) {
                            ForEach(Array(todos.enumerated()), id: \.offset) { _, t in
                                Label { Text(t.text).strikethrough(t.status == "done").foregroundStyle(t.status == "doing" ? .primary : .secondary) } icon: { Image(systemName: t.status == "done" ? "checkmark.circle.fill" : t.status == "doing" ? "circle.dotted" : "circle").foregroundStyle(t.status == "done" ? .green : .secondary) }
                                    .accessibilityValue(t.status == "done" ? "Done" : t.status == "doing" ? "Working on it" : "To do")
                            }
                        }.frame(maxWidth: .infinity, alignment: .leading).padding(.top, 6)
                    } label: { Text("\(todos.count - left) of \(todos.count) steps done").monospacedDigit() }
                }
                ForEach(running) { t in
                    HStack(spacing: 8) {
                        Image(systemName: "terminal").foregroundStyle(.secondary).accessibilityHidden(true)
                        Text(t.command).font(.callout.monospaced()).lineLimit(1).truncationMode(.middle); Text("runs in the background").foregroundStyle(.secondary).lineLimit(1)
                        Spacer(); Button("Stop") { Task { await store.send("stop-task", ["id": chat, "task": t.id]) } }.accessibilityLabel("Stop \(t.command)")
                    }
                }
                if !loop.isEmpty { HStack(spacing: 8) { Image(systemName: "repeat").foregroundStyle(.secondary).accessibilityHidden(true); Text("Repeats: \(loop)").lineLimit(1); Spacer(); Button("Stop") { Task { await store.say("/loop stop", in: chat) } }.accessibilityLabel("Stop repeating") } }
            }.font(.callout).padding(.horizontal, 18).padding(.vertical, 12).glassEffect(.regular, in: .rect(cornerRadius: 18))
        }
    }
}

struct ItemView: View, Equatable {
    var item: Item
    nonisolated static func == (a: ItemView, b: ItemView) -> Bool { a.item == b.item }
    var body: some View {
        switch item.kind {
        case "user":
            VStack(alignment: .trailing, spacing: 4) {
                if let p = item.pictures, !p.isEmpty {
                    HStack(spacing: 8) { ForEach(Array(p.enumerated()), id: \.offset) { _, f in if let i = NSImage(contentsOfFile: f) {
                        Button { NSWorkspace.shared.open(URL(fileURLWithPath: f)) } label: { Image(nsImage: i).resizable().scaledToFit().frame(maxWidth: 260, maxHeight: 180).clipShape(.rect(cornerRadius: 12)) }.buttonStyle(.plain).help("Open the picture").accessibilityLabel("Attached picture")
                    } } }
                }
                Text(item.text).textSelection(.enabled).padding(.horizontal, 16).padding(.vertical, 10).background(.fill.tertiary, in: .rect(cornerRadius: 18))
                if item.waiting == true { Text("It reads this at the next step").font(.callout).foregroundStyle(.secondary) }
            }.frame(maxWidth: 620, alignment: .trailing).frame(maxWidth: .infinity, alignment: .trailing).accessibilityLabel("You: \(item.text)")
        case "say": if !item.text.isEmpty { Markdown(item.text) }
        case "thought": Fold(title: "Thinking") { Text(item.text).font(.callout).foregroundStyle(.secondary).textSelection(.enabled).frame(maxWidth: 720, alignment: .leading) }
        case "change":
            VStack(alignment: .leading, spacing: 6) {
                if let s = changeNote { Label(s.0, systemImage: s.1).font(.callout).foregroundStyle(item.state == "asking" ? AnyShapeStyle(.orange) : AnyShapeStyle(.secondary)) }
                if let code = CodeView(item.text) { code.opacity(item.undone == true || item.state == "refused" ? 0.5 : 1) }
            }
        case "tool": tool
        case "error": Label(item.text, systemImage: "exclamationmark.triangle").foregroundStyle(.orange).textSelection(.enabled)
        default: Text(item.text).foregroundStyle(.secondary).textSelection(.enabled).frame(maxWidth: 720, alignment: .leading)
        }
    }
    private var changeNote: (String, String)? {
        if item.undone == true { return ("Undone", "arrow.uturn.backward") }
        switch item.state { case "asking": return ("Waiting for you", "hand.raised"); case "refused", "stopped": return ("Not done", "xmark"); default: return item.added == true ? ("New file", "doc.badge.plus") : nil }
    }
    @ViewBuilder private var tool: some View {
        let failed = item.state == "failed"
        Fold(title: item.text, mono: item.name == "run", symbol: symbol, warn: failed || item.state == "asking", busy: item.state == "running") {
            if let r = item.result, !r.isEmpty {
                if let code = CodeView(r) { code } else { Text(r).font(.callout.monospaced()).textSelection(.enabled).frame(maxWidth: .infinity, alignment: .leading) }
            } else { Text(["asking": "Waiting for you.", "refused": "You did not allow this.", "stopped": "Stopped."][item.state ?? ""] ?? "Nothing to show yet.").font(.callout).foregroundStyle(.secondary) }
        }
    }
    private var symbol: String {
        switch item.state { case "failed": return "exclamationmark.triangle"; case "refused": return "hand.raised.slash"; case "asking": return "hand.raised"; case "stopped": return "stop.circle"; default: break }
        if item.internet == true { return "globe" }
        return ["read_file": "doc.text", "show_code": "curlybraces", "search": "magnifyingglass", "list_files": "folder", "run": "terminal", "agent": "person.2", "ask_person": "questionmark.bubble", "todo": "checklist", "skill": "book", "see": "eye", "mcp": "powerplug", "background": "terminal", "hook": "link", "git": "arrow.triangle.branch", "computer": "cursorarrow.click.2"][item.name ?? ""] ?? "wrench"
    }
}

// One quiet line that opens to show the rest.
struct Fold<Content: View>: View {
    var title: String, mono = false, symbol = "", warn = false, busy = false
    @ViewBuilder var content: Content
    var body: some View {
        DisclosureGroup { content.padding(.vertical, 6) } label: {
            HStack(spacing: 7) {
                if busy { ProgressView().controlSize(.mini) } else if !symbol.isEmpty { Image(systemName: symbol).frame(width: 16).accessibilityHidden(true) }
                Text(title.split(separator: "\n").first.map(String.init) ?? title).font(mono ? .callout.monospaced() : .body).lineLimit(1).truncationMode(.middle)
            }.foregroundStyle(warn ? AnyShapeStyle(.orange) : AnyShapeStyle(.secondary))
        }
    }
}

struct QuestionView: View {
    var store: Store, chat: String, question: Question
    private var symbol: String { ["internet": "globe", "question": "questionmark.bubble", "plan": "list.bullet.clipboard", "trust": "exclamationmark.shield", "mcp": "powerplug", "window": "macwindow", "git": "arrow.triangle.branch", "computer": "cursorarrow.click.2"][question.kind] ?? "hand.raised" }
    private var options: [String] { question.options ?? [] }
    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Label(question.title, systemImage: symbol).font(.headline).fixedSize(horizontal: false, vertical: true)
            if let c = question.command { ScrollView { Text(c).font(.callout.monospaced()).textSelection(.enabled).frame(maxWidth: .infinity, alignment: .leading) }.frame(maxHeight: 120).fixedSize(horizontal: false, vertical: true) }
            if let n = question.note, !n.isEmpty { Text(n).font(.callout).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true) }
            if question.kind == "question" {
                VStack(alignment: .leading, spacing: 8) { ForEach(options, id: \.self) { o in Button { answer("yes", o) } label: { Text(o).frame(maxWidth: .infinity, alignment: .leading) }.buttonStyle(.glass) } }.controlSize(.large)
                Button("Skip This Question") { answer("no") }.buttonStyle(.link)
            } else {
                HStack(spacing: 10) {
                    Button(question.kind == "plan" ? "Not Yet" : "Don’t Allow") { answer("no") }.buttonStyle(.glass)
                    if let f = question.reveal { Button("Show in Finder") { NSWorkspace.shared.activateFileViewerSelecting([URL(fileURLWithPath: f)]) }.buttonStyle(.glass) }
                    Spacer()
                    ForEach(options.dropFirst().reversed(), id: \.self) { o in Button(o) { answer("yes", o) }.buttonStyle(.glass) }
                    if let a = question.always, !a.isEmpty { Button(a) { answer("always") }.buttonStyle(.glass) }
                    Button(options.first ?? "Allow") { answer("yes", options.first ?? "") }.buttonStyle(.glassProminent).keyboardShortcut(.return, modifiers: .command).help("Command-Return")
                }.controlSize(.large)
            }
        }.padding(18).glassEffect(.regular, in: .rect(cornerRadius: 22))
    }
    func answer(_ a: String, _ text: String = "") { Task { await store.send("answer", ["id": chat, "asked": question.id, "allow": a, "text": text]) } }
}

struct Composer: View {
    @Bindable var store: Store
    var id: String, chat: Chat?, used: Int, limit: Int, question = false, said: [String] = []
    @State private var commands: [Command] = []
    @State private var back = 0
    @FocusState private var focused: Bool
    @State private var files: [String] = []
    private var draft: Binding<String> { Binding(get: { store.drafts[id] ?? "" }, set: { store.drafts[id] = $0 }) }
    private var busy: Bool { chat?.status == "working" || chat?.status == "asking" }
    private var mode: Mode { Mode(rawValue: chat?.mode ?? "") ?? .ask }
    private var text: String { store.drafts[id] ?? "" }
    private var pictures: [Data] { store.pictures[id] ?? [] }
    private var empty: Bool { text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && pictures.isEmpty }
    // The word being typed, when it points at a file.
    private var pointing: String? { text.split(separator: " ", omittingEmptySubsequences: false).last.map(String.init)?.split(separator: "\n", omittingEmptySubsequences: false).last.flatMap { $0.hasPrefix("@") ? String($0.dropFirst()) : nil } }
    private var choices: [(String, String)] {
        if text.hasPrefix("/"), !text.contains(where: \.isWhitespace) { return commands.filter { $0.name.hasPrefix(text.lowercased()) && $0.name != text }.prefix(8).map { ($0.name, $0.hint.isEmpty ? $0.note : "\($0.note)  \($0.hint)") } }
        return pointing == nil ? [] : files.filter { $0 != pointing }.map { ("@" + $0, "") }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            if !choices.isEmpty {
                VStack(alignment: .leading, spacing: 2) {
                    ForEach(choices, id: \.0) { c in
                        Button { pick(c.0) } label: { HStack(spacing: 10) { Text(c.0).monospaced().lineLimit(1).truncationMode(.middle); Text(c.1).foregroundStyle(.secondary); Spacer() }.contentShape(.rect).padding(.vertical, 3) }.buttonStyle(.plain)
                    }
                }.font(.callout)
                Divider()
            }
            if !pictures.isEmpty {
                HStack(spacing: 10) {
                    ForEach(Array(pictures.enumerated()), id: \.offset) { n, d in
                        if let i = NSImage(data: d) {
                            Image(nsImage: i).resizable().scaledToFill().frame(width: 64, height: 64).clipShape(.rect(cornerRadius: 10)).accessibilityLabel("Picture \(n + 1)")
                                .overlay(alignment: .topTrailing) {
                                    Button { store.pictures[id]?.remove(at: n) } label: { Image(systemName: "xmark.circle.fill").symbolRenderingMode(.palette).foregroundStyle(.white, .black.opacity(0.65)) }.buttonStyle(.plain).padding(3).help("Remove").accessibilityLabel("Remove picture \(n + 1)")
                                }
                        }
                    }
                }
            }
            TextField(question ? "Write your answer" : busy ? "Add something, or say what to do instead" : "Say what you want. Type @ for a file, / for a command", text: draft, axis: .vertical)
                .textFieldStyle(.plain).lineLimit(1...10).focused($focused).onSubmit(send)
                .onKeyPress(keys: [.return], phases: .down) { p in
                    guard p.modifiers.contains(.shift) else { return .ignored }
                    NSApp.sendAction(#selector(NSTextView.insertNewlineIgnoringFieldEditor(_:)), to: nil, from: nil); return .handled
                }
                .onKeyPress(keys: [.tab, KeyEquivalent("\u{19}")], phases: .down) { p in
                    // Shift-Tab goes to the next mode, Tab takes the first suggestion.
                    if p.modifiers.contains(.shift) || p.key == KeyEquivalent("\u{19}") { let all = Mode.allCases; set(all[(all.firstIndex(of: mode)! + 1) % all.count]); return .handled }
                    guard let c = choices.first else { return .ignored }; pick(c.0); return .handled
                }
                .onKeyPress(.upArrow) { recall(1) }
                .onKeyPress(.downArrow) { recall(-1) }
            HStack(spacing: 14) {
                Menu {
                    Picker("Mode", selection: Binding(get: { mode }, set: set)) {
                        ForEach(Mode.allCases) { m in Label { Text(m.name); Text(m.note) } icon: { Image(systemName: m.symbol) }.tag(m) }
                    }.pickerStyle(.inline).labelsHidden()
                } label: { Label(mode.name, systemImage: mode.symbol) }.menuStyle(.button).buttonStyle(.borderless).fixedSize().help("\(mode.note). Shift-Tab switches")
                Spacer()
                if limit > 0, used > 0 {
                    let share = Double(used) / Double(limit)
                    Text("\(Int((share * 100).rounded()))% full").font(.callout).monospacedDigit().foregroundStyle(share > 0.85 ? AnyShapeStyle(.orange) : AnyShapeStyle(.secondary))
                        .help("\(used.formatted()) of \(limit.formatted()) tokens. When it is full, the chat is shortened to its main points")
                }
                if busy { Button("Stop", systemImage: "stop.fill") { Task { await store.send("stop", ["id": id]) } }.buttonStyle(.glass).keyboardShortcut(.cancelAction).help("Stop (Esc)") }
                if !busy || !empty { Button(busy ? "Add" : "Send", systemImage: "arrow.up", action: send).buttonStyle(.glassProminent).disabled(empty) }
            }
        }
        .padding(.horizontal, 18).padding(.vertical, 14)
        .glassEffect(.regular.interactive(), in: .rect(cornerRadius: 24))
        .onAppear { focused = true }
        .onChange(of: focused, initial: true) { store.composing = focused }
        .task(id: text.hasPrefix("/")) { if text.hasPrefix("/") { commands = (try? await store.call("commands", query: ["id": id])) ?? commands } }
        .task(id: pointing) {
            guard let p = pointing else { files = []; return }
            try? await Task.sleep(for: .milliseconds(120)); if Task.isCancelled { return }
            files = (try? await store.call("files", query: ["id": id, "like": p])) ?? []
        }
    }
    func set(_ m: Mode) { Task { await store.send("mode", ["id": id, "mode": m.rawValue]) } }
    // Up and down go through what was said before, as in a terminal.
    func recall(_ step: Int) -> KeyPress.Result {
        let old = Array(said.reversed()), now = back > 0 && back <= old.count ? old[back - 1] : ""
        guard text == now, back + step >= 0, back + step <= old.count else { return .ignored }
        back += step; store.drafts[id] = back == 0 ? "" : old[back - 1]; return .handled
    }
    func pick(_ c: String) {
        if c.hasPrefix("/") { store.drafts[id] = c + (commands.first { $0.name == c }?.hint.isEmpty == false ? " " : "") } else if let p = pointing { store.drafts[id] = String(text.dropLast(p.count + 1)) + c + " " }
        focused = true
    }
    func send() {
        let t = text.trimmingCharacters(in: .whitespacesAndNewlines), p = pictures; guard !empty else { return }
        store.drafts[id] = ""; store.pictures[id] = nil; back = 0
        Task { if await !store.say(t, p, in: id) { store.drafts[id] = t; store.pictures[id] = p } }
    }
}

// MARK: - Memory

struct MemoryGauge: View {
    var store: Store
    @State private var editing = false
    var body: some View {
        Button { editing = true } label: { gauge }
            .disabled(store.state == nil)
            .popover(isPresented: $editing, arrowEdge: .bottom) {
                VStack(alignment: .leading, spacing: 16) {
                    MemoryLimit(store: store); Divider(); ComputeSplit(store: store)
                    if store.state?.model.state != "unloaded" { Divider(); Button("Free This Memory Now") { Task { await store.send("free", [:]) } } }
                }.padding(18).frame(width: 320)
            }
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
        return v < best ? "Works, but a chat fills up sooner and is shortened more often." : "Enough for the model in use. More leaves room for longer chats."
    }
    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack { Text("Memory limit").font(.headline); Spacer(); Text("\((value ?? saved).formatted()) GB").monospacedDigit() }
            Slider(value: Binding(get: { value ?? saved }, set: { value = $0 }), in: 4...max(8, store.state?.maxMemoryGB ?? 16), step: 0.5) { Text("Memory limit") } onEditingChanged: { dragging in
                if !dragging, let v = value { Task { await store.send("settings", ["memoryCapGB": v]); value = nil } }
            }.labelsHidden()
            if let r = store.state?.room, value == nil, saved >= least { Text("Room for about \(r.tokens(at: saved).formatted()) tokens of chat").font(.callout).monospacedDigit() }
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
                if let s = m.speed, s > 0 { Text("Last answer: \(s.formatted()) tokens per second").font(.callout).monospacedDigit() }
                if let o = m.otherGPU, o >= 20 { Text("Other apps are using \(Int(o))% of the GPU, which slows answers.").font(.callout).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true) }
            } else {
                Text("Processor").font(.headline)
                Text("Shows whether the model is on the GPU or CPU once it is loaded.").font(.callout).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
            }
        }
    }
}
