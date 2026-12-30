import SwiftUI

// Helpers: tiny models that guess ahead for one big model. Both apps show them the same way.
// Their ids are not just the model, because the list has a row for the model itself, and of two rows with one id only one is shown.
struct HelperHere: Decodable, Identifiable { var model: String, name: String, sizeGB: Double, page: String, on: Bool, without: Double?, with: Double?, problem: String, byItself: Bool; var id: String { "helper:" + model } }
struct HelperOffer: Decodable, Identifiable { var model: String, name: String, by: String, sizeGB: Double, page: String, byItself: Bool, blocked: String; var id: String { "offer:" + model } }
// The model that is loaded now, and whether its helper is at work.
struct HelperLive: Decodable { var model: String, running: Bool, guessed: Int, right: Int }
struct HelperOffers: Decodable { var helpers: [HelperOffer] }

struct HelpersSection: View {
    var here: [HelperHere]
    var live: HelperLive?
    var blocked: Bool, busy: Bool, downloading: String?
    var find: () async throws -> [HelperOffer]
    var send: (String, [String: Any]) async -> Void
    @State private var offers: [HelperOffer]?
    @State private var looking = false
    @State private var problem = ""

    var body: some View {
        Section {
            // A row and not a footer, because a footer is cut off in a narrow window.
            Text("A helper is a tiny model that guesses the next few words, and your model checks them. The answers stay just as good. On some Macs and models it is faster, on others slower, so it is measured after the download and only used when it helps.").font(.callout).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
            ForEach(here) { h in
                HStack(spacing: 14) {
                    VStack(alignment: .leading, spacing: 3) {
                        Text("Helper for \(h.name)").fontWeight(.medium).lineLimit(2).truncationMode(.middle)
                        Text(result(h)).font(.callout).foregroundStyle(.secondary).monospacedDigit().fixedSize(horizontal: false, vertical: true)
                        if h.byItself { own }
                        if h.on, h.without == nil { Label("Not measured, so it may be slowing the model down. Press Measure to find out", systemImage: "exclamationmark.triangle").font(.callout).foregroundStyle(.orange).fixedSize(horizontal: false, vertical: true) }
                        Label(state(h), systemImage: live?.model == h.model && live?.running == true ? "bolt.circle.fill" : h.on ? "checkmark.circle.fill" : "circle.slash").font(.callout).foregroundStyle(!h.on ? Color.secondary : helps(h) ? .green : .orange).fixedSize(horizontal: false, vertical: true)
                    }
                    Spacer()
                    Toggle("Use", isOn: Binding(get: { h.on }, set: { v in Task { await send("use-helper", ["model": h.model, "on": v]) } })).toggleStyle(.switch).labelsHidden().accessibilityLabel("Use the helper for \(h.name)")
                    Button("Measure") { Task { await send("test-helper", ["model": h.model]) } }.disabled(busy).help("Compare the speed with and without it. Takes a few minutes").accessibilityLabel("Measure the helper for \(h.name)")
                    Button("Remove") { Task { await send("remove-helper", ["model": h.model]) } }.disabled(busy).accessibilityLabel("Remove the helper for \(h.name)")
                }.padding(.vertical, 5)
            }
            ForEach((offers ?? []).filter { o in !here.contains { $0.model == o.model } }) { o in
                HStack(spacing: 14) {
                    VStack(alignment: .leading, spacing: 3) {
                        Text("Helper for \(o.name)").fontWeight(.medium).lineLimit(2).truncationMode(.middle)
                        Text("From \(o.by). \(size(o.sizeGB)) download, and as much memory while it runs").font(.callout).foregroundStyle(.secondary).monospacedDigit()
                        if o.byItself { own }
                        if !o.blocked.isEmpty { Text(o.blocked).font(.callout).foregroundStyle(.orange) }
                    }
                    Spacer()
                    if let u = URL(string: o.page) { Link("About", destination: u).accessibilityLabel("About the helper for \(o.name)") }
                    Button("Download") { Task { await send("get-helper", ["model": o.model]) } }.disabled(!o.blocked.isEmpty || downloading != nil || busy).accessibilityLabel("Download the helper for \(o.name)")
                }.padding(.vertical, 5)
            }
            if busy, !here.isEmpty { Label("Measure and Remove wait until the model is free. Pause or stop what is running to use them now.", systemImage: "clock").font(.callout).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true) }
            HStack(spacing: 10) {
                Button(offers == nil ? "Find Helpers for My Models" : "Look Again") { look() }.disabled(looking || blocked)
                if looking { ProgressView().controlSize(.small) }
                if blocked { Text("The internet is blocked, so nothing can be looked up.").font(.callout).foregroundStyle(.secondary) }
                else if !problem.isEmpty { Label(problem, systemImage: "exclamationmark.triangle").font(.callout).foregroundStyle(.orange) }
                else if let offers { let n = offers.filter { o in !here.contains { $0.model == o.model } }.count; Text(n == 0 ? (here.isEmpty ? "There are none for your models yet." : "There are no others for your models yet.") : "Found \(n) that you can download. One does nothing until it is downloaded.").font(.callout).foregroundStyle(.secondary) }
            }.padding(.vertical, 5)
        } header: { Text("Helper models") }
    }
    private func helps(_ h: HelperHere) -> Bool { if let a = h.without, let b = h.with { return b > a } else { return false } }
    private var own: some View { Text("This model already guesses ahead by itself. A helper takes the place of that, and can be slower").font(.callout).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true) }
    private func size(_ gb: Double) -> String { "\(gb.formatted(.number.precision(.fractionLength(1)))) GB" }
    private func result(_ h: HelperHere) -> String {
        if !h.problem.isEmpty { return "Could not be measured: \(h.problem)" }
        guard let a = h.without, let b = h.with else { return "\(size(h.sizeGB)). Not measured yet" }
        let n: (Double) -> String = { $0.formatted(.number.precision(.fractionLength(1))) }
        return "\(size(h.sizeGB)). \(n(b)) tokens per second with it, \(n(a)) without. " + (b > a * 1.05 ? "It helps" : b < a * 0.95 ? "It slows this model down" : "It makes no difference")
    }
    private func state(_ h: HelperHere) -> String {
        if let l = live, l.model == h.model {
            if l.running {
                let how = l.guessed > 0 ? " It guessed \(l.guessed.formatted()) words since the model loaded, and \(Int((Double(l.right) / Double(l.guessed) * 100).rounded()))% were right" : " It starts guessing with the next answer"
                return (h.on ? "Running now." : "Running until the model loads again, then off.") + how
            }
            if h.on { return "On, but not running yet. The model was loaded without it, and uses it when it loads again" }
        }
        if h.on { return "On. It starts together with the model" }
        if let a = h.without, let b = h.with { return b < a * 0.95 ? "Off, because it is slower with it. You can still switch it on" : b > a * 1.05 ? "Off, because you switched it off" : "Off, because it is no faster with it. You can still switch it on" }
        return h.problem.isEmpty ? "Off until it is measured. Press Measure, or switch it on" : "Off"
    }
    private func look() {
        looking = true; problem = ""
        Task { defer { looking = false }; do { offers = try await find() } catch { problem = error.localizedDescription } }
    }
}
