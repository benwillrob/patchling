import SwiftUI

// Using other apps: the switch and the right for it in the settings, and the bar that shows when it happens.
struct HandsSection: View {
    var store: Store, settings: EngineState.Settings
    private struct Right: Decodable { var there: Bool, may: Bool, app: String? }
    @State private var right: Right?
    var body: some View {
        Section {
            Toggle(isOn: Binding(get: { settings.computer }, set: { v in Task { await store.send("settings", ["computer": v]); if v, right?.may == false { await store.send("ask-hands", [:]) } } })) {
                Text("Let it use apps on this Mac")
                Text("Clicks and types in an app you allow, while you keep working.")
            }
            if settings.computer, let r = right {
                if !r.there { Label("This works only in the app from the Patchling project.", systemImage: "exclamationmark.triangle") }
                else if r.may { Label("macOS allows it", systemImage: "checkmark.circle") }
                else { LabeledContent { HStack { if let f = r.app { Button("Show in Finder") { NSWorkspace.shared.activateFileViewerSelecting([URL(fileURLWithPath: f)]) } }; Button("Open the Setting") { Task { await store.send("ask-hands", [:]) } } } } label: { Text("macOS has to allow it once"); Text("Switch on Patchling Hands under Accessibility. If it is not in the list, drag it there from Finder.") } }
            }
            ForEach(settings.apps) { a in LabeledContent("Always allowed: \(a.name)") { Button("Forget") { Task { await store.send("forget-app", ["id": a.id]) } } } }
        } header: { Text("Other apps") } footer: { Text("It asks before it uses an app, unless it works alone, and always before it sends, buys or deletes something. It never uses Terminal, System Settings or password apps.") }
        .task(id: settings.computer) { while !Task.isCancelled { right = try? await store.call("hands"); try? await Task.sleep(for: .seconds(2)) } }
    }
}

// A bar above all windows, so it is always clear that an app is being used, and one click ends it.
@MainActor final class HandsBar {
    static let shared = HandsBar()
    private var panel: NSPanel?
    func show(_ chat: Chat?) {
        guard let chat, !chat.using.isEmpty else { panel?.orderOut(nil); return }
        let p = panel ?? make(); panel = p
        let v = NSHostingView(rootView: Bar(app: chat.using, waiting: chat.status == "asking") { Task { await Store.shared.send("stop", ["id": chat.id]) } } open: { Store.shared.selection = .chat(chat.id); NSApp.activate(); NSApp.windows.first { $0.identifier?.rawValue == "main" }?.makeKeyAndOrderFront(nil) })
        p.contentView = v; let s = v.fittingSize, on = NSScreen.main?.visibleFrame ?? .zero
        p.setFrame(NSRect(x: on.midX - s.width / 2, y: on.maxY - s.height - 10, width: s.width, height: s.height), display: true); if !p.isVisible { p.orderFrontRegardless() }
    }
    private func make() -> NSPanel {
        let p = NSPanel(contentRect: .zero, styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: true)
        p.level = .statusBar; p.isOpaque = false; p.backgroundColor = .clear; p.hasShadow = false; p.hidesOnDeactivate = false; p.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .stationary]; return p
    }
    private struct Bar: View {
        var app: String, waiting: Bool, stop: () -> Void, open: () -> Void
        var body: some View {
            HStack(spacing: 12) {
                Label(waiting ? "Waiting for you: \(app)" : "Patchling Code is using \(app)", systemImage: waiting ? "hand.raised" : "cursorarrow.click.2").lineLimit(1)
                if waiting { Button("Answer", action: open).buttonStyle(.glassProminent) }
                Button("Stop", systemImage: "stop.fill", action: stop).buttonStyle(.glass)
            }.padding(.leading, 18).padding(.trailing, 8).padding(.vertical, 8).glassEffect(.regular, in: .capsule).padding(8).fixedSize()
        }
    }
}
