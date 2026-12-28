import SwiftUI

// Quits other apps to free memory. Each app is asked to quit the normal way, never forced, so it can
// still ask about unsaved work. Finder, menu bar apps and system processes are left alone.
struct CloseAppsView: View {
    @Environment(\.dismiss) private var dismiss
    @State private var apps: [NSRunningApplication] = []
    @State private var keep: Set<pid_t> = []
    @State private var asked = false

    static func others() -> [NSRunningApplication] {
        NSWorkspace.shared.runningApplications.filter {
            $0.activationPolicy == .regular && $0 != .current && $0.bundleIdentifier != "com.apple.finder" && !$0.isTerminated
        }.sorted { ($0.localizedName ?? "").localizedCaseInsensitiveCompare($1.localizedName ?? "") == .orderedAscending }
    }
    private var chosen: [NSRunningApplication] { apps.filter { !keep.contains($0.processIdentifier) } }

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            Text(apps.isEmpty ? "No other apps are open" : asked ? "Still open" : "Close other apps").font(.title2.bold())
            Text(apps.isEmpty ? "Only Patchling, menu bar apps and macOS itself are running."
                 : asked ? "These apps have not quit yet. One may be asking you to save your work."
                 : "Untick anything you want to keep. Apps with unsaved work can still ask you to save. Menu bar apps stay open.")
                .foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
            if !apps.isEmpty {
                ScrollView {
                    VStack(alignment: .leading, spacing: 10) {
                        ForEach(apps, id: \.processIdentifier) { app in
                            Toggle(isOn: Binding(get: { !keep.contains(app.processIdentifier) }, set: { if $0 { keep.remove(app.processIdentifier) } else { keep.insert(app.processIdentifier) } })) {
                                HStack(spacing: 8) {
                                    if let i = app.icon { Image(nsImage: i).resizable().frame(width: 20, height: 20).accessibilityHidden(true) }
                                    Text(app.localizedName ?? "Unknown app")
                                }
                            }
                        }
                    }.frame(maxWidth: .infinity, alignment: .leading)
                }.frame(maxHeight: 300)
            }
            HStack {
                Spacer()
                Button(apps.isEmpty || asked ? "Done" : "Cancel") { dismiss() }.keyboardShortcut(.cancelAction)
                if !apps.isEmpty { Button(chosen.count == 1 ? "Close 1 App" : "Close \(chosen.count) Apps") { close() }.buttonStyle(.glassProminent).disabled(chosen.isEmpty) }
            }
        }
        .padding(24).frame(width: 420)
        .task {
            apps = Self.others()
            // Claude may be working for you in the background, so closing it is your choice to make.
            keep = Set(apps.filter { $0.bundleIdentifier?.hasPrefix("com.anthropic.") == true }.map(\.processIdentifier))
            while !Task.isCancelled { try? await Task.sleep(for: .seconds(1)); if asked { apps = Self.others(); if chosen.isEmpty { dismiss() } } }
        }
    }
    func close() { for a in chosen { a.terminate() }; asked = true }
}
