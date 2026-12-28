# Installing Patchling

| System | Status |
|---|---|
| macOS 26 or later, Apple silicon (M1 or newer) | Works |
| Linux | Not supported yet |
| Windows | Not supported yet, including through WSL |

## macOS

You need about 6 GB of free disk space. 16 GB of memory is a practical minimum; 24 GB is comfortable.

**1. Install the tools.** With [Homebrew](https://brew.sh):

```bash
xcode-select --install
```

```bash
brew install node gh mlx-lm hf
```

If the first command says the tools are already installed, carry on. Full Xcode is not needed.

**2. Download the default model** (4.7 GB):

```bash
hf download ornith-ai/Ornith-1.5-9B-MLX-4bit
```

Already have models from LM Studio, Ollama or Hugging Face? You can skip this and choose one on the **Models** page, if it is marked as working. GGUF models also need `brew install llama.cpp`.

**3. Get Patchling.** This repository is private, so sign in first with an account that can see it:

```bash
gh auth login
```

```bash
gh repo clone benwillrob/patchling
```

**4. Build and open it:**

```bash
cd patchling && sh mac/build.sh && open Patchling.app
```

**5. In the app:** press **Sign In to GitHub** if it asks, then open **Models** and press **Use This Setup** to apply the model and memory limit recommended for your Mac.

To keep it, drag `Patchling.app` into Applications.

### Updating

Quit Patchling, then run this in the `patchling` folder:

```bash
git pull && sh mac/build.sh && open Patchling.app
```

### Removing

Delete `Patchling.app` and the `~/.patchling` folder, which holds your settings and history. To free the model's space, run `hf cache rm model/ornith-ai/Ornith-1.5-9B-MLX-4bit`.

### If something goes wrong

- **"Node.js was not found"**: run `brew install node`, then reopen Patchling.
- **The build fails with an error about `State` or macros**: the macOS 26 SDK is missing. Update the Command Line Tools in System Settings > General > Software Update.
- **"Model not found"**: do step 2, or pick another model in **Models**.
- **The model stops while loading**: the reason is in `~/.patchling/model.log`.

## Linux and Windows

There are no install steps yet because Patchling would not run safely. It depends on three parts of macOS:

- **The sandbox** that keeps the model's commands away from your files and network. This matters most: issue text can come from strangers.
- **Memory tracking** that keeps the model under your limit.
- **The app itself**, which is written in SwiftUI.

Support would mean replacing each one, for example with bubblewrap on Linux. Please do not run `src/server.js` with the sandbox removed.

**You can still use it from any computer** if you have a Mac running Patchling. Turn on "Fix issues labelled patchling automatically" for a repository and "Open draft pull requests automatically" in Settings. Then add the `patchling` label to an issue from any browser, and review the draft pull request on GitHub.
