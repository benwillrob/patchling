# Patchling

A native macOS app that fixes GitHub issues in the background with a small model running on your own machine. You review each change, then open a draft pull request.

## Start

1. Build and open: `sh mac/build.sh && open Patchling.app`
2. Press **Sign In to GitHub** and enter the code it shows.

Pick a repo, press **Fix** on an issue, and carry on with other work. To have it pick up issues by itself, turn on "Fix issues labelled patchling automatically" under a repo's options.

Closing the window leaves it working; the menu bar item shows its status and how many fixes are waiting for review. Quit from there to stop everything.

Needs macOS 26 or later, Node, git, `gh`, and `mlx_lm` (`brew install mlx-lm`). The default model is `ornith-ai/Ornith-1.5-9B-MLX-4bit` from the Hugging Face cache. The **Models** page lists MLX and GGUF models from Hugging Face, LM Studio and Ollama, and shows which suit your Mac. It reads the model files and never loads them, so speeds are estimates. GGUF models need `brew install llama.cpp`.

## Memory

- The model loads only when there is an issue to fix, and unloads after 60 idle seconds.
- The limit is 8 GB by default. Before each step Patchling works out how much conversation fits, from the model's size, what it has measured so far and how much memory the Mac has free. It sizes file reads to fit and clears old output early.
- If the model still goes over, it is stopped and carries on with a shorter conversation.
- **Pause** frees the memory immediately. Resume repeats the interrupted step.
- It also waits when macOS reports critically low memory.

## Sleep

Jobs pause while the Mac sleeps and carry on when it wakes. While plugged in, Patchling keeps the Mac from idling to sleep during a job; on battery it does not.

## Safety

Issue text can come from anyone, so the model is not trusted:

- Commands run in a macOS sandbox: no network, no access to your home folder, writes only inside that job's folder.
- The setup command (such as `npm ci`) does get network access, in the same sandbox, before the model starts.
- The model cannot write to `.git`, and never sees your GitHub login.
- Nothing is pushed until you press **Open draft PR**. What is pushed is exactly the change you reviewed.
- Comments are passed to the model only if they come from owners, members or collaborators.

- If the model reaches for private files such as SSH keys, the attempt is blocked and shown on the fix.

Treat this as real: in testing, one issue told AI agents to copy SSH keys into the repo, and the model tried. The sandbox stopped it.

Read the change before publishing. A small model makes mistakes, and passing tests do not prove a fix is right.

**History** keeps closed fixes, with the change, the log and whether the pull request was merged.

Jobs and settings live in `~/.patchling`.

## Code

- `mac/`: the SwiftUI app. Built with the Command Line Tools and the macOS 26 SDK; Xcode is not needed.
- `src/`: the engine, a small Node server the app starts on 127.0.0.1. `agent.js` runs the model's steps, `sandbox.js` contains its commands, `model.js` manages memory.
- `npm test` runs the safety tests.
