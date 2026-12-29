import SwiftUI

struct HistoryView: View {
    var store: Store
    @State private var search = ""
    @State private var confirming = false
    private var shown: [Job] {
        search.isEmpty ? store.history : store.history.filter { "\($0.name) \($0.repo) #\($0.number) \($0.label)".localizedCaseInsensitiveContains(search) }
    }
    @ViewBuilder func rows(_ title: String, _ jobs: [Job]) -> some View {
        if !jobs.isEmpty {
            Section(title) {
                ForEach(jobs) { job in
                    Button { store.selection = .job(job.id) } label: {
                        HStack(spacing: 12) {
                            Image(systemName: job.symbol).foregroundStyle(job.tint).frame(width: 20)
                            VStack(alignment: .leading, spacing: 2) {
                                Text(job.name).lineLimit(1)
                                Text("\(job.label), \(job.repo) #\(String(job.number))").font(.callout).foregroundStyle(.secondary)
                            }
                            Spacer()
                            if let t = job.closed ?? job.created { Text(Date(timeIntervalSince1970: t / 1000), format: .dateTime.day().month().hour().minute()).font(.callout).foregroundStyle(.secondary).monospacedDigit() }
                        }.contentShape(.rect).padding(.vertical, 4)
                    }
                    .buttonStyle(.plain)
                    .contextMenu {
                        if let u = job.pr.flatMap(URL.init) { Link("Open Pull Request", destination: u) }
                        Button("Delete", role: .destructive) { Task { await store.delete(job.id) } }
                    }
                }
            }
        }
    }
    var body: some View {
        Group {
            if store.history.isEmpty {
                ContentUnavailableView("No closed fixes yet", systemImage: "clock.arrow.circlepath", description: Text("Fixes move here once you open a pull request or discard them."))
            } else if shown.isEmpty { ContentUnavailableView.search(text: search) }
            else {
                List {
                    rows("Your Projects", shown.filter { !$0.fromOnline })
                    rows("Random Fixes from Online", shown.filter(\.fromOnline))
                }.listStyle(.inset)
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .navigationTitle("History").navigationSubtitle("\(store.history.count) closed")
        .searchable(text: $search, prompt: "Search closed fixes")
        .toolbar { ToolbarItem { Button("Clear History", systemImage: "trash") { confirming = true }.disabled(store.history.isEmpty) } }
        .confirmationDialog("Delete all \(store.history.count) closed fixes?", isPresented: $confirming) {
            Button("Delete All", role: .destructive) { Task { await store.send("clear-history", [:]) } }
        } message: { Text("This removes them from Patchling Fixit only. Pull requests on GitHub are not affected.") }
        .task { await store.send("refresh-history", [:]) }
    }
}
