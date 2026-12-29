import SwiftUI
import Security

// The key is kept in the Keychain, never in a settings file, and is only ever sent to Anthropic.
enum ClaudeKey {
    private static let query: [String: Any] = [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: "Patchling Claude", kSecAttrAccount as String: "key"]
    static func read() -> String? {
        var out: CFTypeRef?
        guard SecItemCopyMatching(query.merging([kSecReturnData as String: true]) { $1 } as CFDictionary, &out) == errSecSuccess, let d = out as? Data else { return nil }
        return String(data: d, encoding: .utf8)
    }
    static func save(_ key: String) -> Bool {
        SecItemDelete(query as CFDictionary)
        return SecItemAdd(query.merging([kSecValueData as String: Data(key.utf8)]) { $1 } as CFDictionary, nil) == errSecSuccess
    }
    static func remove() { SecItemDelete(query as CFDictionary) }
}

struct ClaudeSection: View {
    struct Done: Decodable { var ok: Bool }
    var store: Store
    @AppStorage("claudeCheck") private var on = false
    @State private var key = ""
    @State private var problem = ""
    @State private var checking = false

    var body: some View {
        Section {
            if on {
                LabeledContent("Final check") { HStack { Text("Claude Opus 5.6"); Button("Remove Key", action: remove) } }
            } else {
                SecureField("Claude API key", text: $key, prompt: Text("sk-ant-…")).onSubmit(add)
                HStack {
                    if let u = URL(string: "https://platform.claude.com/settings/keys") { Link("Get a key", destination: u) }
                    Spacer()
                    if checking { ProgressView().controlSize(.small) }
                    Button("Add", action: add).disabled(key.isEmpty || checking)
                }
            }
            if !problem.isEmpty { Label(problem, systemImage: "exclamationmark.triangle").foregroundStyle(.orange) }
        } footer: { Text("Optional. Claude double-checks each fix before you see it. This sends the issue and the changed code to Anthropic, including from private projects, and is billed to your key. Without a key, everything stays on this Mac.") }
    }
    func add() {
        let k = key.trimmingCharacters(in: .whitespacesAndNewlines); guard !k.isEmpty, !checking else { return }
        checking = true; problem = ""
        Task {
            defer { checking = false }
            do {
                let _: Done = try await store.call("check-claude", body: ["key": k])
                if ClaudeKey.save(k) { on = true; key = "" } else { await store.send("use-claude", [:]); problem = "The Keychain did not save the key. Try again." }
            } catch { problem = error.localizedDescription }
        }
    }
    func remove() {
        ClaudeKey.remove(); on = false; problem = ""
        Task { if !(await store.send("use-claude", [:])) { problem = "Quit and reopen Patchling Fixit to stop using the key." } }
    }
}
