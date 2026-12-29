import SwiftUI

// LM Studio's own collection of models. Both apps show it on their Models page.
struct Shop: Decodable {
    struct Choice: Decodable, Identifiable { var file: String, label: String, sizeGB: Double, fit: String, reason: String, speed: Double?, memoryGB: Double?, installed: String, blocked: String; var id: String { file } }
    struct Model: Decodable, Identifiable { var id: String, name: String, downloads: Int, page: String, fit: String, reason: String, best: String, choices: [Choice] }
    var limitGB: Double, more: Bool, models: [Model]
}
enum ModelsTab: String, CaseIterable { case mine = "On This Mac", shop = "LM Studio" }

struct ShopView: View {
    var using: String, limitGB: Double, downloading: String?, done: Double, total: Double, problem: String
    var load: (String, Int) async throws -> Shop
    var get: (String, String) async -> Void
    var cancel: () async -> Void
    var use: (String) async -> Void
    @State private var shop: Shop?
    @State private var error: String?
    @State private var search = ""
    @State private var loaded = ""
    @State private var count = 30
    @State private var picked: [String: String] = [:]
    @State private var attempt = 0

    var body: some View {
        Group {
            if let s = shop {
                List {
                    HStack(spacing: 8) {
                        Image(systemName: "magnifyingglass").foregroundStyle(.secondary).accessibilityHidden(true)
                        TextField("Search LM Studio models", text: $search).textFieldStyle(.plain)
                        if search != loaded { ProgressView().controlSize(.small) } else if !search.isEmpty { Button("Clear", systemImage: "xmark.circle.fill") { search = "" }.labelStyle(.iconOnly).buttonStyle(.borderless) }
                    }.padding(.horizontal, 12).padding(.vertical, 8).background(.fill.tertiary, in: .capsule).listRowSeparator(.hidden)
                    if !problem.isEmpty { Label(problem, systemImage: "exclamationmark.triangle").foregroundStyle(.orange) }
                    if s.models.isEmpty { Text("LM Studio has no model called “\(loaded)”.").foregroundStyle(.secondary) }
                    group("Works on this Mac", ["good", "slow"], s)
                    group("Over your memory limit of \(s.limitGB.formatted()) GB", ["big"], s)
                    group("Cannot run here", ["no"], s)
                    if s.more { Button("Show More") { count = min(100, count + 35) }.buttonStyle(.link).frame(maxWidth: .infinity) }
                }.listStyle(.inset)
            } else if let error { ContentUnavailableView { Label("Could not open the shop", systemImage: "wifi.exclamationmark") } description: { Text(error) } actions: { Button("Try Again") { attempt += 1 } } }
            else { ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity) }
        }
        .task(id: "\(search)|\(count)|\(limitGB)|\(downloading ?? "")|\(attempt)") {
            if search != loaded { try? await Task.sleep(for: .milliseconds(400)); if Task.isCancelled { return } }
            do { let s = try await load(search, count); if !Task.isCancelled { shop = s; loaded = search; error = nil } } catch { if !Task.isCancelled { self.error = error.localizedDescription; if search != loaded { shop = nil } } }
        }
    }
    @ViewBuilder private func group(_ title: String, _ fits: [String], _ s: Shop) -> some View {
        let list = s.models.filter { fits.contains($0.fit) }
        if !list.isEmpty { Section(title) { ForEach(list) { row($0) } } }
    }
    private func choice(_ m: Shop.Model) -> Shop.Choice? { m.choices.first { $0.file == picked[m.id] } ?? m.choices.first { $0.file == m.best } }
    private func detail(_ m: Shop.Model, _ c: Shop.Choice?) -> String {
        guard let c else { return m.reason }
        var parts = ["\(c.sizeGB.formatted(.number.precision(.fractionLength(1)))) GB download"]
        if c.fit == "good" || c.fit == "slow" {
            if let g = c.memoryGB { parts.append("works best with \(g.formatted()) GB of memory") }
            if let s = c.speed { parts.append("about \(max(1, Int(s.rounded()))) tokens per second") }
        } else { parts.append(c.reason) }
        return parts.joined(separator: ", ")
    }
    private func row(_ m: Shop.Model) -> some View {
        let c = choice(m), mine = c.map { "\(m.id)/\($0.file)" == downloading } ?? false
        return HStack(spacing: 14) {
            VStack(alignment: .leading, spacing: 3) {
                Text(m.name).fontWeight(.medium).lineLimit(1).truncationMode(.middle).textSelection(.enabled)
                Text(detail(m, c)).font(.callout).foregroundStyle(.secondary).monospacedDigit()
                Text("\(m.downloads.formatted(.number.notation(.compactName))) downloads").font(.callout).foregroundStyle(.secondary).monospacedDigit()
                if let b = c?.blocked, !b.isEmpty { Text(b).font(.callout).foregroundStyle(.orange) }
            }
            Spacer()
            if m.choices.count > 1 {
                Picker("Version of \(m.name)", selection: Binding(get: { c?.file ?? "" }, set: { picked[m.id] = $0 })) {
                    ForEach(m.choices) { Text("\($0.label), \($0.sizeGB.formatted(.number.precision(.fractionLength(1)))) GB").tag($0.file) }
                }.labelsHidden().fixedSize().help("Smaller versions are lighter and quicker, larger ones a little more precise")
            }
            if let u = URL(string: m.page) { Link("About", destination: u).accessibilityLabel("About \(m.name)") }
            if mine {
                ProgressView(value: min(done, total), total: max(total, 1)).frame(width: 90).accessibilityLabel("Downloading \(m.name)")
                Button("Cancel") { Task { await cancel() } }
            } else if let c, !c.installed.isEmpty {
                if c.installed == using { Label("In use", systemImage: "checkmark").foregroundStyle(.secondary) }
                else if c.fit == "good" || c.fit == "slow" { Button("Use") { Task { await use(c.installed) } }.accessibilityLabel("Use \(m.name)") }
                else { Text("On this Mac").foregroundStyle(.secondary) }
            } else if let c, c.fit != "no" {
                Button("Download") { Task { await get(m.id, c.file) } }.disabled(!c.blocked.isEmpty || downloading != nil || c.fit == "big").accessibilityLabel("Download \(m.name)")
                    .help(c.fit == "big" ? "Raise the memory limit first" : "Download \(c.label)")
            }
        }.padding(.vertical, 5).alignmentGuide(.listRowSeparatorLeading) { _ in 0 }
    }
}
