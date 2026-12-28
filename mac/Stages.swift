import SwiftUI

// The stages of a fix, each with its own colour. Icon and name say the same thing, so nothing
// depends on colour alone. Orange and red stay free for warnings. Nothing here animates.
enum Stage: String, CaseIterable, Identifiable {
    case interpret, locate, inspect, solve, confirm
    var id: String { rawValue }
    var name: String {
        switch self { case .interpret: "Understand"; case .locate: "Locate"; case .inspect: "Inspect"; case .solve: "Solve"; case .confirm: "Confirm" }
    }
    var symbol: String {
        switch self { case .interpret: "text.magnifyingglass"; case .locate: "scope"; case .inspect: "doc.text.magnifyingglass"; case .solve: "wrench.and.screwdriver"; case .confirm: "checkmark.seal" }
    }
    var color: Color {
        switch self { case .interpret: .purple; case .locate: .blue; case .inspect: .teal; case .solve: .brown; case .confirm: .green }
    }
    var place: Int { Self.allCases.firstIndex(of: self)! }
}

// Where the fix is now: the stages behind it, the current one, and what is still to come.
struct StageStrip: View {
    var current: Stage, active: Bool
    var body: some View {
        HStack(spacing: 6) {
            ForEach(Stage.allCases) { s in
                let now = s == current, reached = s.place <= current.place
                Label(s.name, systemImage: s.symbol)
                    .font(.callout.weight(now ? .semibold : .regular)).lineLimit(1).fixedSize()
                    .foregroundStyle(reached ? AnyShapeStyle(.primary) : AnyShapeStyle(.secondary))
                    .padding(.horizontal, 10).padding(.vertical, 5)
                    .background { Capsule().fill(s.color.opacity(now ? 0.28 : reached ? 0.1 : 0)) }
                    .overlay { if now { Capsule().strokeBorder(s.color, lineWidth: 1.5) } }
            }
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("\(active ? "Now on" : "Reached") stage \(current.place + 1) of \(Stage.allCases.count): \(current.name)")
    }
}

// Steps in a row that belong to one stage. Going again after a wrong file starts a new block.
struct StageBlock: Identifiable {
    var id: Int, stage: Stage?, entries: [(Int, Job.Entry)]
    var file: String? { entries.lazy.compactMap { $0.1.kind == "note" && $0.1.text.hasPrefix("Checking ") ? String($0.1.text.dropFirst(9)) : nil }.first }

    static func split(_ log: [Job.Entry]) -> [StageBlock] {
        var out: [StageBlock] = []
        for (i, e) in log.enumerated() where e.kind != "usage" {
            let stage = e.stage.flatMap(Stage.init), again = e.kind == "note" && e.text.hasPrefix("Checking ")
            if let last = out.last, last.stage == stage, !again { out[out.count - 1].entries.append((i, e)) } else { out.append(StageBlock(id: i, stage: stage, entries: [(i, e)])) }
        }
        return out
    }
}

struct LogView: View {
    var log: [Job.Entry]
    var body: some View {
        LazyVStack(alignment: .leading, spacing: 18) {
            ForEach(StageBlock.split(log)) { b in
                if let s = b.stage {
                    HStack(alignment: .top, spacing: 12) {
                        RoundedRectangle(cornerRadius: 2).fill(s.color).frame(width: 4).accessibilityHidden(true)
                        VStack(alignment: .leading, spacing: 9) {
                            HStack(spacing: 7) {
                                Image(systemName: s.symbol).foregroundStyle(s.color).accessibilityHidden(true)
                                Text(s.name).fontWeight(.semibold)
                                if let f = b.file { Text(f).foregroundStyle(.secondary).lineLimit(1).truncationMode(.middle) }
                            }.accessibilityElement(children: .combine).accessibilityAddTraits(.isHeader)
                            steps(b)
                        }
                    }.fixedSize(horizontal: false, vertical: true)
                } else { VStack(alignment: .leading, spacing: 9) { steps(b) } }
            }
        }
    }
    func steps(_ b: StageBlock) -> some View { ForEach(b.entries.filter { b.file == nil || !$0.1.text.hasPrefix("Checking ") }, id: \.0) { step($0.1) } }
    // File contents start with a line number and a tab, which says nothing as a title.
    func summary(_ e: Job.Entry) -> String {
        if e.kind == "thought" { return "Thinking" }
        if e.text.hasPrefix("== ") { return "Show code" }
        let first = String(e.text.prefix(while: { $0 != "\n" }).prefix(110))
        return (first.split(separator: "\t", omittingEmptySubsequences: false).first.map { Int($0) != nil } ?? false) ? "Show code" : first
    }
    @ViewBuilder func step(_ e: Job.Entry) -> some View {
        switch e.kind {
        // A change is the point of the whole thing, so it is always open.
        case "result" where e.text.hasPrefix("Changed "): CodeView(e.text)
        case "thought", "result", "error":
            DisclosureGroup {
                if e.kind == "result", let code = CodeView(e.text) { code.padding(.vertical, 4) }
                else { Text(e.text).font(e.kind == "thought" ? .callout : .callout.monospaced()).textSelection(.enabled).frame(maxWidth: .infinity, alignment: .leading).padding(.vertical, 4) }
            } label: {
                Text(summary(e)).lineLimit(1).foregroundStyle(e.kind == "error" ? AnyShapeStyle(.orange) : AnyShapeStyle(.secondary))
            }
        case "tool": Text(e.text).font(.callout.monospaced().weight(.medium)).textSelection(.enabled)
        default: Text(e.text).textSelection(.enabled)
        }
    }
}
