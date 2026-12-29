import SwiftUI

final class Delegate: NSObject, NSApplicationDelegate {
    func applicationDidFinishLaunching(_ n: Notification) { Store.shared.start() }
    func applicationWillTerminate(_ n: Notification) { Store.shared.shutdown() }
    // Closing the window leaves the work running; the menu bar item stays.
    func applicationShouldTerminateAfterLastWindowClosed(_ a: NSApplication) -> Bool { false }
}

@main struct PatchlingApp: App {
    @NSApplicationDelegateAdaptor(Delegate.self) var delegate
    var store = Store.shared
    var body: some Scene {
        Window("Patchling Fixit", id: "main") { ContentView(store: store).frame(minWidth: 760, minHeight: 480) }
            .defaultSize(width: 1080, height: 720)
        Settings { SettingsView(store: store) }
        MenuBarExtra { MenuItems(store: store) } label: {
            Image(systemName: store.paused ? "pause.circle" : "bandage")
            if store.reviewCount > 0 { Text("\(store.reviewCount)") }
        }
    }
}

struct MenuItems: View {
    var store: Store
    @Environment(\.openWindow) private var openWindow
    var body: some View {
        Text(store.statusText)
        ForEach(store.jobs.filter { $0.status == "review" }.prefix(5)) { j in Button("Review: \(j.name)") { store.selection = .job(j.id); show() } }
        Divider()
        Button("Open Patchling Fixit") { show() }
        Button(store.paused ? "Resume" : "Pause") { Task { await store.send("pause", ["paused": !store.paused]) } }
        Divider()
        Button("Quit Patchling Fixit") { NSApp.terminate(nil) }
    }
    func show() { openWindow(id: "main"); NSApp.activate() }
}
