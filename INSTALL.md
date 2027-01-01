# Installing Patchling and Patchling Code

| System | Status |
|---|---|
| macOS 26 or later, Apple silicon (M1 or newer) | Works |
| Linux | Not supported yet |
| Windows | Not supported yet, including through WSL |

## macOS

You need about 6 GB of free disk space with the default model, and more for larger ones. 16 GB of memory is a practical minimum; 24 GB is comfortable. The full list is under [Requirements](README.md#requirements).

**1. Install the tools.** With [Homebrew](https://brew.sh):

```bash
xcode-select --install
```

```bash
brew install node gh mlx-lm llama.cpp hf
```

If the first command says the tools are already installed, carry on. Full Xcode is not needed. `mlx-lm` runs MLX models and `llama.cpp` runs GGUF models, such as those in the LM Studio shop.

**2. Download the default model** (4.7 GB):

```bash
hf download ornith-ai/Ornith-1.5-9B-MLX-4bit
```

Already have models from LM Studio, Ollama or Hugging Face? You can skip this and choose one on the **Models** page, if it is marked as working. You can also skip it and download a model inside the app, under **Models > LM Studio**.

**3. Get the code:**

```bash
git clone https://github.com/benwillrob/patchling.git
```

```bash
cd patchling
```

**4. Build and open the app you want**, or both. Patchling fixes GitHub issues:

```bash
sh mac/build.sh && open Patchling.app
```

Patchling Code is the coding assistant:

```bash
sh mac/code/build.sh && open "Patchling Code.app"
```

**5. In Patchling:** press **Sign In to GitHub** if it asks, then open **Models** and press **Use This Setup** to apply the model and memory limit recommended for your Mac.

**In Patchling Code:** pick a model under **Models**, then press **Open Folder**. It needs no GitHub account.

To add OpenClaw, open **Accessories**, press **Download**, then **Start** and **Open**. It needs Node.js 24.16 or newer, or 26.1 or newer (`brew upgrade node`), and a model with room for at least 16,000 tokens. What it makes is in its own folder, under **Show Its Folder**.

To let it use your other apps, switch on **Let it use apps on this Mac** in Settings. macOS then asks you once to allow **Patchling Hands** under **Privacy & Security > Accessibility**.

To let it look at pictures, download and pick a **Vision model** under **Models**. The first time it looks at a window, macOS asks you to allow **Patchling Hands** under **Privacy & Security > Screen & System Audio Recording**.

To keep an app, drag it into Applications.

### Patchling Code in the terminal

Run this once in the `patchling` folder:

```bash
npm link
```

Then, in any project:

```bash
patchling-code
```

`patchling-code --help` lists the options. To remove the command, run `npm rm -g patchling`.

### Updating

Quit the app, then run one of these in the `patchling` folder:

```bash
git pull && sh mac/build.sh && open Patchling.app
```

```bash
git pull && sh mac/code/build.sh && open "Patchling Code.app"
```

### Removing

Delete `Patchling.app` and the `~/.patchling` folder, which holds your settings, history and models downloaded in the app. For Patchling Code, delete `Patchling Code.app` and `~/.patchling-code`, which holds its chats and settings. To free the model's space, run `hf cache rm model/ornith-ai/Ornith-1.5-9B-MLX-4bit`.

### If something goes wrong

- **"Node.js was not found"**: run `brew install node`, then reopen the app.
- **The build fails with an error about `State` or macros**: the macOS 26 SDK is missing. Update the Command Line Tools in System Settings > General > Software Update.
- **"Model not found"**: do step 2, or pick another model in **Models**.
- **A shop model says it needs llama.cpp**: run `brew install llama.cpp`, then press Reload in **Models**.
- **The model stops while loading**: the reason is in `~/.patchling/model.log`, or `~/.patchling-code/model.log` for Patchling Code.

## Linux and Windows

There are no install steps yet because the apps would not run safely. They depend on three parts of macOS:

- **The sandbox** that keeps the model's commands away from your files and network. This matters most: issue text can come from strangers.
- **Memory tracking** that keeps the model under your limit.
- **The windows**, which are written in SwiftUI.

Support would mean replacing each one, for example with bubblewrap on Linux. Please do not run `src/server.js` with the sandbox removed.

**You can still use it from any computer** if you have a Mac running Patchling. Turn on "Fix issues labelled patchling automatically" for a repository and "Open draft pull requests automatically" in Settings. Then add the `patchling` label to an issue from any browser, and review the draft pull request on GitHub.
