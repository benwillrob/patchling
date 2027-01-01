import SwiftUI

// A program by others that can be added, such as OpenClaw. `state` is none, downloading, off, starting, running or stopping.
struct Accessory: Decodable, Identifiable, Equatable {
    var id: String, name: String, by: String, note: String, page: String, licence: String, sizeGB: Double, version: String, update: String, state: String, problem: String, online: Bool, files: String, left: Bool, blocked: String
}

struct AccessoriesView: View {
    var store: Store
    @State private var removing: Accessory?
    private var blocked: Bool { store.state?.internet.blocked ?? false }

    var body: some View {
        List {
            Section {
                ForEach(store.state?.accessories ?? []) { a in row(a) }
            } header: { Text("Accessories") } footer: {
                Text("Programs made by others. Nothing is downloaded or started until you choose it. They use the model you picked in Models, can only change files in their own folder, and cannot read your projects.").fixedSize(horizontal: false, vertical: true)
            }
        }
        .listStyle(.inset).navigationTitle("Accessories").navigationSubtitle("")
        .confirmationDialog("Remove \(removing?.name ?? "")?", isPresented: Binding(get: { removing != nil }, set: { if !$0 { removing = nil } }), presenting: removing) { a in
            Button("Remove, Keep Its Files") { remove(a, files: false) }
            Button("Remove and Delete Its Files", role: .destructive) { remove(a, files: true) }
        } message: { a in Text("Its files are what \(a.name) made, its settings and what it remembers.") }
    }

    @ViewBuilder private func row(_ a: Accessory) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(alignment: .top, spacing: 14) {
                VStack(alignment: .leading, spacing: 3) {
                    Text(a.name).fontWeight(.medium)
                    Text(a.note).font(.callout).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
                    Text(a.version.isEmpty ? "By \(a.by), \(a.licence) licence. About \(a.sizeGB.formatted(.number.precision(.fractionLength(1)))) GB, and up to 2 GB of memory while it runs" : "By \(a.by). Version \(a.version)").font(.callout).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
                    if !a.blocked.isEmpty { Text(a.blocked).font(.callout).foregroundStyle(.orange) }
                    if !a.problem.isEmpty { Label(a.problem, systemImage: "exclamationmark.triangle").font(.callout).foregroundStyle(.orange).textSelection(.enabled).fixedSize(horizontal: false, vertical: true) }
                }
                Spacer()
                if let u = URL(string: a.page) { Link("About", destination: u).accessibilityLabel("About \(a.name)") }
                buttons(a)
            }
            if !a.version.isEmpty {
                Toggle(isOn: Binding(get: { a.online }, set: { v in Task { await store.send("accessory-online", ["id": a.id, "on": v]) } })) {
                    Text("Let it use the internet")
                    Text(blocked ? "Internet access is blocked on the Models page." : "Needed for web pages and chat apps. It can then also send out what is in its own folder. Changing this restarts it.").font(.callout).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
                }.toggleStyle(.switch).disabled(blocked || ["starting", "stopping", "downloading"].contains(a.state))
                HStack(spacing: 10) {
                    if !a.files.isEmpty { Button("Show Its Folder") { NSWorkspace.shared.open(URL(fileURLWithPath: a.files)) } }
                    if !a.update.isEmpty { Button("Update to \(a.update)") { Task { await store.send("get-accessory", ["id": a.id]) } }.disabled(a.state != "off" || blocked) }
                    Button("Remove…") { removing = a }.disabled(!["off", "running"].contains(a.state))
                }
            }
        }.padding(.vertical, 6)
    }
    @ViewBuilder private func buttons(_ a: Accessory) -> some View {
        switch a.state {
        case "none": Button("Download") { Task { await store.send("get-accessory", ["id": a.id]) } }.disabled(blocked || !a.blocked.isEmpty).help(blocked ? "Internet access is blocked on the Models page" : "").accessibilityLabel("Download \(a.name)")
        case "downloading": ProgressView().controlSize(.small).accessibilityLabel("Downloading \(a.name)"); Button("Cancel") { stop(a) }
        case "starting": ProgressView().controlSize(.small).accessibilityLabel("Starting \(a.name)"); Button("Stop") { stop(a) }
        case "stopping": ProgressView().controlSize(.small).accessibilityLabel("Stopping \(a.name)")
        case "running": Button("Open") { open(a) }.keyboardShortcut(.defaultAction).accessibilityLabel("Open \(a.name) in your browser"); Button("Stop") { stop(a) }
        default: Button("Start") { Task { await store.send("start-accessory", ["id": a.id]) } }.accessibilityLabel("Start \(a.name)")
        }
    }
    private func stop(_ a: Accessory) { Task { await store.send("stop-accessory", ["id": a.id]) } }
    private func remove(_ a: Accessory, files: Bool) { Task { await store.send("remove-accessory", ["id": a.id, "files": files]) } }
    private func open(_ a: Accessory) {
        struct Page: Decodable { var url: String }
        Task { do { let p: Page = try await store.call("open-accessory", body: ["id": a.id]); if let u = URL(string: p.url) { NSWorkspace.shared.open(u) } } catch { store.alert = error.localizedDescription } }
    }
}
