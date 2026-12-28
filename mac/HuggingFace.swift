import SwiftUI
import Security

// The token is kept in the Keychain, never in a settings file, and is only ever sent to Hugging Face.
enum HuggingFaceKey {
    private static let query: [String: Any] = [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: "Patchling Hugging Face", kSecAttrAccount as String: "token"]
    static func read() -> String? {
        var out: CFTypeRef?
        guard SecItemCopyMatching(query.merging([kSecReturnData as String: true]) { $1 } as CFDictionary, &out) == errSecSuccess, let d = out as? Data else { return nil }
        return String(data: d, encoding: .utf8)
    }
    static func save(_ token: String) -> Bool {
        SecItemDelete(query as CFDictionary)
        return SecItemAdd(query.merging([kSecValueData as String: Data(token.utf8)]) { $1 } as CFDictionary, nil) == errSecSuccess
    }
    static func remove() { SecItemDelete(query as CFDictionary) }
}

struct HuggingFaceSection: View {
    struct Who: Decodable { var name: String }
    var store: Store
    // Only the name is kept outside the Keychain, so opening Settings never needs the token itself.
    @AppStorage("huggingFaceName") private var name = ""
    @State private var token = ""
    @State private var problem = ""
    @State private var checking = false

    var body: some View {
        Section {
            if name.isEmpty {
                SecureField("Hugging Face token", text: $token, prompt: Text("hf_…")).onSubmit(add)
                HStack {
                    if let u = URL(string: "https://huggingface.co/settings/tokens") { Link("Get a token", destination: u) }
                    Spacer()
                    if checking { ProgressView().controlSize(.small) }
                    Button("Add", action: add).disabled(token.isEmpty || checking)
                }
                if !problem.isEmpty { Label(problem, systemImage: "exclamationmark.triangle").foregroundStyle(.orange) }
            } else {
                LabeledContent("Hugging Face") { HStack { Text(name); Button("Remove") { HuggingFaceKey.remove(); name = "" } } }
            }
        } footer: { Text("Optional. A free token raises the limit on model downloads. A Read token is enough. It stays in your Keychain and is only sent to Hugging Face.") }
    }
    func add() {
        let t = token.trimmingCharacters(in: .whitespacesAndNewlines); guard !t.isEmpty, !checking else { return }
        checking = true; problem = ""
        Task {
            defer { checking = false }
            do {
                let w: Who = try await store.call("check-token", body: ["token": t])
                if HuggingFaceKey.save(t) { name = w.name; token = "" } else { problem = "The Keychain did not save the token. Try again." }
            } catch { problem = error.localizedDescription }
        }
    }
}
