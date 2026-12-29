import SwiftUI

// Shows what the model says: paragraphs, headings, lists, tables and code. Only what answers really use.
struct Markdown: View {
    enum Part { case text(String), heading(String), item(String, String, Int), code(String, String), table(String), quote(String) }
    let parts: [Part]
    init(_ text: String) { parts = Self.split(text) }

    static func split(_ text: String) -> [Part] {
        var out: [Part] = [], para: [String] = [], code: [String]?, lang = "", table: [String] = []
        func flush() {
            if !para.isEmpty { out.append(.text(para.joined(separator: "\n"))); para = [] }
            if !table.isEmpty { out.append(.table(table.filter { !$0.allSatisfy { "|-: ".contains($0) } }.joined(separator: "\n"))); table = [] }
        }
        for line in text.components(separatedBy: "\n") {
            let t = line.trimmingCharacters(in: .whitespaces)
            if t.hasPrefix("```") {
                if let c = code { out.append(.code(c.joined(separator: "\n"), lang)); code = nil } else { flush(); lang = String(t.dropFirst(3)); code = [] }
                continue
            }
            if code != nil { code?.append(line); continue }
            if t.hasPrefix("|") { if !para.isEmpty { flush() }; table.append(t); continue }
            if !table.isEmpty { flush() }
            if t.isEmpty { flush() }
            else if t.range(of: "^#{1,6} ", options: .regularExpression) != nil { flush(); out.append(.heading(String(t.drop { $0 == "#" }.dropFirst()))) }
            else if t.range(of: "^([-*_])\\1{2,}$", options: .regularExpression) != nil { flush() }
            else if let r = t.range(of: "^([-*•]|\\d{1,3}[.)]) ", options: .regularExpression) {
                flush(); let mark = String(t[r]).trimmingCharacters(in: .whitespaces)
                out.append(.item(mark.first?.isNumber == true ? mark : "•", String(t[r.upperBound...]), min(3, line.prefix { $0 == " " }.count / 2)))
            }
            else if t.hasPrefix("> ") { flush(); out.append(.quote(String(t.dropFirst(2)))) }
            // A line set further in belongs to the point above it.
            else if para.isEmpty, line.hasPrefix("  "), case .item(let m, let s, let d)? = out.last { out[out.count - 1] = .item(m, s + "\n" + t, d) }
            else { para.append(line) }
        }
        if let c = code { out.append(.code(c.joined(separator: "\n"), lang)) } // still being written
        flush()
        return out
    }
    static func inline(_ s: String) -> AttributedString {
        guard var a = try? AttributedString(markdown: s, options: .init(interpretedSyntax: .inlineOnlyPreservingWhitespace)) else { return AttributedString(s) }
        for run in a.runs where run.inlinePresentationIntent?.contains(.code) == true { a[run.range].font = .body.monospaced(); a[run.range].foregroundColor = Code.call }
        return a
    }
    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            ForEach(Array(parts.enumerated()), id: \.offset) { _, p in
                switch p {
                case .text(let s): Text(Self.inline(s)).lineSpacing(3)
                case .heading(let s): Text(Self.inline(s)).font(.headline).padding(.top, 4).accessibilityAddTraits(.isHeader)
                case .item(let mark, let s, let deep):
                    HStack(alignment: .firstTextBaseline, spacing: 8) { Text(mark).foregroundStyle(.secondary).monospacedDigit(); Text(Self.inline(s)).lineSpacing(3) }.padding(.leading, CGFloat(deep) * 18)
                case .quote(let s): Text(Self.inline(s)).foregroundStyle(.secondary).padding(.leading, 14)
                case .table(let s): CodeBlock(text: s, lang: "")
                case .code(let s, let lang): CodeBlock(text: s, lang: lang)
                }
            }
        }.textSelection(.enabled).frame(maxWidth: 720, alignment: .leading)
    }
}

struct CodeBlock: View {
    var text: String, lang: String
    @State private var copied = false
    var body: some View {
        let hash = Code.usesHash("a.\(["python": "py", "shell": "sh", "zsh": "sh", "ruby": "rb"][lang.lowercased()] ?? lang)")
        ScrollView(.horizontal) {
            Text(text.components(separatedBy: "\n").map { Code.color($0, hash: hash) }.reduce(into: AttributedString()) { a, l in if !a.characters.isEmpty { a += AttributedString("\n") }; a += l })
                .font(.callout.monospaced()).lineSpacing(2).fixedSize().padding(.horizontal, 14).padding(.vertical, 10)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(.background.secondary, in: .rect(cornerRadius: 10))
        .overlay(alignment: .topTrailing) {
            Button(copied ? "Copied" : "Copy", systemImage: copied ? "checkmark" : "doc.on.doc") { NSPasteboard.general.clearContents(); NSPasteboard.general.setString(text, forType: .string); copied = true }
                .labelStyle(.iconOnly).buttonStyle(.borderless).padding(8).help("Copy this code")
        }
    }
}
