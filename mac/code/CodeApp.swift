import SwiftUI

final class Delegate: NSObject, NSApplicationDelegate {
    func applicationDidFinishLaunching(_ n: Notification) { Store.shared.start() }
    func applicationWillTerminate(_ n: Notification) { Store.shared.shutdown() }
    // Closing the window leaves the work running; the menu bar item stays.
    func applicationShouldTerminateAfterLastWindowClosed(_ a: NSApplication) -> Bool { false }
    func application(_ a: NSApplication, open urls: [URL]) { if let u = urls.first(where: \.hasDirectoryPath) { Task { await Store.shared.newChat(in: u.path) } } }
}

@main struct PatchlingCodeApp: App {
    @NSApplicationDelegateAdaptor(Delegate.self) var delegate
    var store = Store.shared
    var body: some Scene {
        Window("Patchling Code", id: "main") { ContentView(store: store).frame(minWidth: 760, minHeight: 480) }
            .defaultSize(width: 1080, height: 720)
            .commands {
                CommandGroup(replacing: .newItem) {
                    Button("New Chat") { store.newChat() }.keyboardShortcut("n")
                    Button("New Project…") { store.starting = true }.keyboardShortcut("n", modifiers: [.command, .shift]).disabled(store.state == nil)
                    Button("Open Folder…") { store.openFolder() }.keyboardShortcut("o")
                    Button("Open from GitHub…") { store.cloning = true }.keyboardShortcut("o", modifiers: [.command, .shift]).disabled(store.state?.internet.blocked != false)
                }
            }
        Settings { SettingsView(store: store) }
        MenuBarExtra { MenuItems(store: store) } label: {
            Image(systemName: "terminal")
            if !store.asking.isEmpty { Text("\(store.asking.count)") }
        }
    }
}

struct MenuItems: View {
    var store: Store
    @Environment(\.openWindow) private var openWindow
    var body: some View {
        Text(store.statusText)
        ForEach(store.asking.prefix(5)) { c in Button("Answer: \(c.name)") { store.selection = .chat(c.id); show() } }
        Divider()
        Button("Open Patchling Code") { show() }
        Button("Free the Model’s Memory") { Task { await store.send("free", [:]) } }.disabled(store.state?.model.state == "unloaded")
        Divider()
        Button("Quit Patchling Code") { NSApp.terminate(nil) }
    }
    func show() { openWindow(id: "main"); NSApp.activate() }
}

struct SettingsView: View {
    var store: Store
    var body: some View {
        Form {
            if let s = store.state {
                LabeledContent("Model", value: s.model.name)
                MemoryLimit(store: store)
                Picker("New chats start with", selection: Binding(get: { s.settings.mode }, set: { v in Task { await store.send("settings", ["mode": v]) } })) {
                    ForEach(Mode.allCases) { Text($0.name).tag($0.rawValue) }
                }
                Toggle(isOn: Binding(get: { s.settings.think }, set: { v in Task { await store.send("settings", ["think": v]) } })) {
                    Text("Think before answering")
                    Text("Better answers, but slower.")
                }
                Picker("Answers", selection: Binding(get: { s.settings.style }, set: { v in Task { await store.send("settings", ["style": v]) } })) {
                    Text("Normal").tag("normal"); Text("As short as possible").tag("short"); Text("With explanations, to learn from").tag("explain")
                }
                Picker("Free the memory after", selection: Binding(get: { s.settings.idleSeconds }, set: { v in Task { await store.send("settings", ["idleSeconds": v]) } })) {
                    ForEach([60.0, 180, 600, 1800], id: \.self) { Text($0 == 60 ? "1 minute" : "\(Int($0 / 60)) minutes").tag($0) }
                    if ![60.0, 180, 600, 1800].contains(s.settings.idleSeconds) { Text("\(Int(s.settings.idleSeconds)) seconds").tag(s.settings.idleSeconds) }
                }
                HandsSection(store: store, settings: s.settings)
                Section {
                    ForEach(s.folders.filter { !$0.allowed.isEmpty }) { f in
                        LabeledContent(f.name) { HStack { Text(f.allowed.joined(separator: "\n")).font(.callout.monospaced()).lineLimit(6); Button("Forget") { Task { await store.send("forget-commands", ["folder": f.path]) } } } }
                    }
                } header: { Text("Commands it may always run") } footer: { Text(s.folders.allSatisfy(\.allowed.isEmpty) ? "None yet. Choose Always Allow when it asks to run a command." : "Commands can only change files in their project folder. \(s.internet.blocked ? "The internet is blocked." : "They have no internet unless you allow it that time or let it work alone.")") }
            }
        }.formStyle(.grouped).frame(width: 440).fixedSize(horizontal: false, vertical: true)
    }
}
