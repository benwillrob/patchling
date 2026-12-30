import SwiftUI

// Connects to a model on the team's own server. The app checks the server before it uses it, and says what is wrong.
struct TeamServer: View {
    var store: Store
    @State private var url = ""
    @State private var key = ""
    @State private var names: [String] = [] // more than one model runs there, so one has to be picked
    @State private var model = ""
    @State private var problem = ""
    @State private var busy = false
    @State private var changing = false

    private var only: String { store.state?.internet.server ?? "" }
    private var address: String { only.isEmpty ? url.trimmingCharacters(in: .whitespaces) : only }

    var body: some View {
        Section {
            // A row and not a footer, because a footer is cut off in a narrow window, and this has to be read.
            Text("Uses a model on your company's own server instead of one on this Mac. What the model reads of your projects is sent to that server, encrypted.").font(.callout).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
            if let s = store.state?.server, !changing {
                HStack(spacing: 14) {
                    VStack(alignment: .leading, spacing: 3) {
                        Text(s.name).fontWeight(.medium).lineLimit(1).truncationMode(.middle).textSelection(.enabled)
                        Text("\(s.url). Chats up to \(s.context / 1000)K tokens. \(s.sees ? "Can see pictures" : "Cannot see pictures")").font(.callout).foregroundStyle(.secondary).monospacedDigit()
                        if !problem.isEmpty { Label(problem, systemImage: "exclamationmark.triangle").font(.callout).foregroundStyle(.orange).fixedSize(horizontal: false, vertical: true) }
                    }
                    Spacer()
                    if s.inUse { Label("In use", systemImage: "checkmark").foregroundStyle(.secondary) }
                    else { Button("Use") { Task { await store.send("use-server", [:]) } }.accessibilityLabel("Use \(s.name) on the team server") }
                    Button("Change…") { url = s.url; key = ""; names = []; model = ""; problem = ""; changing = true }
                    Button("Disconnect") { Task { problem = ""; await store.send("leave-server", [:]) } }.help("Forget this server and its key")
                }.padding(.vertical, 5)
            } else {
                VStack(alignment: .leading, spacing: 10) {
                    if only.isEmpty { TextField("Address", text: $url, prompt: Text("https://ai.company.com")).autocorrectionDisabled() }
                    else { LabeledContent("Address", value: only) }
                    SecureField("Key", text: $key, prompt: Text("The key your team gave you"))
                    if !names.isEmpty { Picker("Model", selection: $model) { Text("Pick one").tag(""); ForEach(names, id: \.self) { Text($0).tag($0) } } }
                    if !problem.isEmpty { Label(problem, systemImage: "exclamationmark.triangle").font(.callout).foregroundStyle(.orange).fixedSize(horizontal: false, vertical: true) }
                    HStack(spacing: 10) {
                        Button("Connect") { connect() }.keyboardShortcut(.defaultAction).disabled(busy || address.isEmpty || (!names.isEmpty && model.isEmpty))
                        if changing { Button("Cancel") { changing = false; problem = "" }.disabled(busy) }
                        if busy { ProgressView().controlSize(.small); Text("Checking the server. This can take a minute.").font(.callout).foregroundStyle(.secondary) }
                    }
                }
                .textFieldStyle(.roundedBorder).frame(maxWidth: 460, alignment: .leading).padding(.vertical, 5)
                .onChange(of: url) { names = []; model = "" }
            }
        } header: { Text("Team server") }
    }
    private func connect() {
        struct Reply: Decodable { var names: [String] }
        busy = true; problem = ""
        Task {
            defer { busy = false }
            do {
                let r: Reply = try await store.call("join-server", body: ["url": address, "key": key, "model": model])
                if r.names.isEmpty { key = ""; names = []; changing = false; await store.refresh() } else { names = r.names }
            } catch { problem = error.localizedDescription }
        }
    }
}

// Keeps the app off the internet. When the company set it, the switch only shows that.
struct InternetSection: View {
    var store: Store
    var body: some View {
        if let i = store.state?.internet {
            Section {
                Toggle(isOn: Binding(get: { i.blocked }, set: { v in Task { await store.send("block-internet", ["on": v]) } })) {
                    Text("Block internet access").fontWeight(.medium)
                    Text(!i.problem.isEmpty ? i.problem : i.locked ? "Your company set this, so it cannot be changed here." : "No web pages, installs, downloads, GitHub, MCP servers or other apps, also when it works alone. The team server still works.").font(.callout).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
                }.toggleStyle(.switch).disabled(i.locked).padding(.vertical, 5)
            } header: { Text("Privacy") }
        }
    }
}
