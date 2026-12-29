import SwiftUI

// Colours code the way an editor does, one line at a time. It knows words, strings, numbers and
// comments, which is enough to read by, and works for every language Patchling Fixit fixes.
enum Code {
    static func tint(_ light: UInt32, _ dark: UInt32) -> Color {
        Color(nsColor: NSColor(name: nil) { a in
            let v = a.bestMatch(from: [.aqua, .darkAqua]) == .darkAqua ? dark : light
            return NSColor(srgbRed: CGFloat(v >> 16 & 255) / 255, green: CGFloat(v >> 8 & 255) / 255, blue: CGFloat(v & 255) / 255, alpha: 1)
        })
    }
    static let word = tint(0x9B2393, 0xFF7AB2), string = tint(0xB3261E, 0xFF8170), number = tint(0x1C00CF, 0xD9C97C), comment = tint(0x5D6C79, 0x8B98A5), call = tint(0x23656C, 0x78C2B3)
    static let words = Set("abstract as async await begin break case catch class const continue def default defer del delete do elif else elsif end ensure enum except export extends extension extern false final finally fn for from func function global go guard if impl implements import in init instanceof interface is lambda let loop match module mut namespace new nil none None not null or and override package pass private protected protocol pub public raise require rescue return self static struct super switch then this throw throws trait true True False try type typealias typeof undefined unless until use using var void when where while with yield".split(separator: " ").map(String.init))

    static func color(_ line: String, hash: Bool = false) -> AttributedString {
        var out = AttributedString()
        let c = Array(line); var i = 0
        func add(_ from: Int, _ to: Int, _ color: Color?) { var a = AttributedString(String(c[from..<to])); if let color { a.foregroundColor = color }; out += a }
        let start = c.firstIndex { !$0.isWhitespace } ?? c.count
        if start < c.count, c[start] == "*" || (c[start] == "/" && start + 1 < c.count && c[start + 1] == "*") { add(0, c.count, comment); return out }
        while i < c.count {
            let ch = c[i], from = i
            if (ch == "/" && i + 1 < c.count && c[i + 1] == "/" && (i == 0 || c[i - 1] != ":")) || (ch == "#" && hash) { add(i, c.count, comment); return out }
            if ch == "\"" || ch == "'" || ch == "`" {
                i += 1; while i < c.count, c[i] != ch { i += c[i] == "\\" ? 2 : 1 }
                i = min(i + 1, c.count); add(from, i, string)
            } else if ch.isNumber {
                while i < c.count, c[i].isNumber || c[i].isLetter || c[i] == "." || c[i] == "_" { i += 1 }
                add(from, i, number)
            } else if ch.isLetter || ch == "_" || ch == "$" || ch == "@" {
                i += 1; while i < c.count, c[i].isLetter || c[i].isNumber || c[i] == "_" || c[i] == "$" { i += 1 }
                add(from, i, words.contains(String(c[from..<i])) ? word : i < c.count && c[i] == "(" ? call : nil)
            } else {
                i += 1; while i < c.count, !(c[i].isLetter || c[i].isNumber || "\"'`/#_$@".contains(c[i])) { i += 1 }
                add(from, i, nil)
            }
        }
        return out
    }
    static func usesHash(_ file: String) -> Bool { ["py", "rb", "sh", "bash", "zsh", "yml", "yaml", "toml", "r", "jl", "ex", "exs"].contains((file as NSString).pathExtension.lowercased()) }
}

// Code from the log: numbered lines, pieces with a heading, search matches, or a change.
struct CodeView: View {
    struct Row: Identifiable { var id: Int, number: String, sign: Character?, text: AttributedString, heading = false }
    let rows: [Row], wide: Int
    // Nothing when the text is not code, so that it is shown as plain text.
    init?(_ text: String) {
        let lines = text.split(separator: "\n", omittingEmptySubsequences: false).map(String.init)
        guard let first = lines.first else { return nil }
        let change = first.hasPrefix("Changed "), numbered = lines.prefix(3).contains { Self.numbered($0) != nil }, found = Self.match(first) != nil
        guard change || numbered || found || first.hasPrefix("== ") else { return nil }
        var out: [Row] = [], hash = Code.usesHash(String(first.dropFirst(change ? 8 : 0).split(separator: ":").first ?? "")), n = 0
        func add(_ number: String, _ sign: Character?, _ t: AttributedString, _ heading: Bool = false) { out.append(Row(id: out.count, number: number, sign: sign, text: t, heading: heading)) }
        for (i, l) in lines.enumerated() {
            n = max(n, min(l.count, 400))
            if l.hasPrefix("== ") { hash = Code.usesHash(String(l.dropFirst(3).split(separator: ":").first ?? "")); add("", nil, AttributedString(String(l.dropFirst(3))), true) }
            else if change, i == 0 { add("", nil, AttributedString(String(l.dropFirst(8))), true) }
            else if change { add("", l.first, Code.color(String(l.dropFirst()), hash: hash)) }
            else if let (num, code) = Self.numbered(l) { add(num, nil, Code.color(code, hash: hash)) }
            else if let (place, code) = Self.match(l) { add("", nil, Self.dim(place + "  ") + Code.color(code.trimmingCharacters(in: .whitespaces), hash: Code.usesHash(String(place.split(separator: ":").first ?? "")))) }
            else { add("", nil, Self.dim(l)) }
        }
        rows = out; wide = n
    }
    static func dim(_ s: String) -> AttributedString { var a = AttributedString(s); a.foregroundColor = Code.comment; return a }
    static func numbered(_ l: String) -> (String, String)? {
        guard let t = l.firstIndex(of: "\t"), l.startIndex < t, l[..<t].allSatisfy(\.isNumber) else { return nil }
        return (String(l[..<t]), String(l[l.index(after: t)...]))
    }
    // "path/file.js:12:code", as search prints it.
    static func match(_ l: String) -> (String, String)? {
        let p = l.split(separator: ":", maxSplits: 2, omittingEmptySubsequences: false)
        guard p.count == 3, !p[1].isEmpty, p[1].allSatisfy(\.isNumber), p[0].contains("."), !p[0].contains(" ") else { return nil }
        return ("\(p[0]):\(p[1])", String(p[2]))
    }
    var body: some View {
        let digits = rows.map(\.number.count).max() ?? 0
        ScrollView(.horizontal) {
            VStack(alignment: .leading, spacing: 0) {
                ForEach(rows) { r in
                    HStack(alignment: .firstTextBaseline, spacing: 12) {
                        if digits > 0, !r.heading { Text(String(repeating: " ", count: digits - r.number.count) + r.number).foregroundStyle(.tertiary).accessibilityHidden(true) }
                        if let s = r.sign { Text(String(s)).foregroundStyle(s == "+" ? AnyShapeStyle(.green) : s == "-" ? AnyShapeStyle(.red) : AnyShapeStyle(.tertiary)) }
                        Text(r.text.characters.isEmpty ? AttributedString(" ") : r.text).fontWeight(r.heading ? .semibold : .regular).lineLimit(1).fixedSize()
                    }
                    .padding(.horizontal, 12).padding(.top, r.heading ? (r.id == 0 ? 3 : 10) : 1).padding(.bottom, r.heading ? 5 : 1).frame(maxWidth: .infinity, alignment: .leading)
                    .background(r.sign == "+" ? Color.green.opacity(0.14) : r.sign == "-" ? Color.red.opacity(0.13) : .clear)
                }
            }.font(.callout.monospaced()).textSelection(.enabled).padding(.vertical, 8)
        }
        .background(.background.secondary, in: .rect(cornerRadius: 10)).clipShape(.rect(cornerRadius: 10))
    }
}
