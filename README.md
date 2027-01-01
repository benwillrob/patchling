<p align="center">
  <img src="docs/patchling.png" width="120" alt="Patchling logo">
  <img src="docs/patchling-code.png" width="120" alt="Patchling Code logo">
</p>

<h1 align="center">Patchling</h1>

<p align="center"><b>A small model on your Mac does the work.<br>A big one in the cloud gets one hard question, and only if you say so.</b></p>

Two native Mac apps that write code with a model running on your own machine:

- **Patchling** fixes GitHub issues in the background while you do something else.
- **Patchling Code** is a coding assistant you talk to, in a window or in the terminal, like Claude Code but for local models.

[Vision](#the-future-is-hybrid) · [Requirements](#requirements) · [Start](#start) · [Patchling](#patchling-1) · [Patchling Code](#patchling-code) · [Install guide](INSTALL.md)

## The future is hybrid

Today, most coding assistants send everything to a data centre. Every file they open, every search, every failed test goes to one of the largest models in the world, and you pay for all of it.

But look at what a coding agent does all day. It lists folders. It searches for a name. It reads a function, changes four lines, runs the tests and reads the error. Very little of that needs a genius. **It needs patience, and your laptop has plenty of that.**

We think the work will split in two:

| | On your Mac | In the cloud |
|---|---|---|
| **Does** | Reading, searching, editing, running tests, trying again | The one step that is truly hard, or a second look at the result |
| **Sees** | The whole project | One question and the few lines it is about |
| **Costs** | Electricity | A little, now and then |
| **Offline** | Keeps working | Not needed |
| **Who decides** | It is the default | You do, every time or as a rule you set |

```mermaid
flowchart TB
    you([You ask for a change]) --> local
    subgraph mac [On your Mac: private, no fee per use, works offline]
        local[Small local model<br>thinks and writes] <--> app[The app<br>finds code, applies edits, runs tests in a sandbox]
        app --> sure{Did it check out?}
    end
    sure -- yes --> done([A change for you to review])
    cloud[Large cloud model<br>one small question] -. answer .-> local
    sure -. "not sure, and you allow it" .-> cloud
```

### What we believe

1. **Better questions beat bigger models.** A small model gets lost in a whole repository, but does well when it is shown the right function. In one real bug that was 1,800 tokens to read instead of 13,400. Ordinary code can find that function; no model is needed for it.
2. **Proof beats confidence.** Do not ask a model whether it is right. Make the bug happen, apply the fix, and see that it is gone. That works the same for a small model and a large one.
3. **The cloud is a specialist, not a landlord.** You call one in for the hard part. It does not need the keys to the whole house.
4. **Your code stays home by default.** Sending something out is a decision you make, and you should see what goes.
5. **An assistant should be a good guest.** It takes the memory you give it, gives it back when it is idle, and never freezes the Mac you are working on.

Local models get better every few months, on the same laptop. Each time they do, more of the work moves to the left side of that table.

### Where we are

**Works today**

- Fixing issues and writing code with a local model only, from start to finish.
- A closed sandbox for everything the model runs.
- The first hybrid step, in Patchling: add your own Claude API key, and Claude checks finished fixes. It gets the issue and the change, never the whole project. Without a key, nothing goes to a cloud model.
- A model shop that says what fits your Mac before you download it.

**Where this is going** (not built yet)

- Asking a cloud model for help in the middle of a job, when the local one is stuck, with the exact text shown first.
- A spending limit for each job and each month.
- The same in Patchling Code, which only uses local models today.
- Small side jobs, such as naming chats, on the Mac's Neural Engine, so the graphics chip is free for code.

## Requirements

| | You need |
|---|---|
| **Mac** | Apple silicon (M1 or newer). Intel Macs, Linux and Windows are not supported |
| **macOS** | 26 or later |
| **Memory** | 16 GB is a practical minimum, 24 GB is comfortable |
| **Free disk space** | About 6 GB with the default model. Larger models take 10 to 20 GB each |
| **To build** | Xcode Command Line Tools with the macOS 26 SDK. Full Xcode is not needed |
| **Node.js** | A current version. We test with 26 |
| **To run models** | [mlx-lm](https://github.com/ml-explore/mlx-lm) for MLX models, [llama.cpp](https://github.com/ggml-org/llama.cpp) for GGUF models, which includes everything in the LM Studio shop |
| **For Patchling, and for GitHub in Patchling Code** | A GitHub account and the GitHub CLI (`gh`) |
| **Optional** | A Claude API key, to have fixes checked |

How much memory a model needs, roughly:

| Model size on disk | Memory while it works | Good on a Mac with |
|---|---|---|
| 3 to 5 GB | 6 to 8 GB | 16 GB |
| 6 to 9 GB | 9 to 12 GB | 24 GB |
| 12 GB | about 14.5 GB | 24 GB, with other big apps closed |

The **Models** page works this out for your Mac, for every model.

## Start

```bash
xcode-select --install
```

```bash
brew install node gh mlx-lm llama.cpp
```

```bash
git clone https://github.com/benwillrob/patchling.git && cd patchling
```

Then build the app you want, or both:

```bash
sh mac/build.sh && open Patchling.app
```

```bash
sh mac/code/build.sh && open "Patchling Code.app"
```

No model yet? Open **Models**, switch to **LM Studio**, and download one under "Works on this Mac". [INSTALL.md](INSTALL.md) has every step, updates, removal and help when something fails.

## Patchling

Pick a repo, press **Fix** on an issue, and carry on with other work. To have it pick up issues by itself, turn on "Fix issues labelled patchling automatically" under a repo's options. You review each change, then open a draft pull request.

Closing the window leaves it working; the menu bar item shows its status and how many fixes are waiting for review. Quit from there to stop everything.

### How it works: a rigid structure for smaller models

Most coding agents hand a model a whole repository and let it decide what to do. Large cloud models cope with that. A small model that fits on a laptop does not: it reads file after file, loses track, and thinks at length about things that do not matter.

Patchling does one job, fixing a GitHub issue, so it does not need that freedom. The app runs a fixed procedure and does everything that ordinary code can do. The model only gets small, specific questions about small pieces of code.

| Step | What the app does | What the model does |
|---|---|---|
| **1. Understand** | Scans the code for known causes of this kind of problem | Guesses the technical cause, in two lines |
| **2. Locate** | Ranks every file and function against the issue, then shows the best eight | Answers a multiple choice question: which one is the cause? |
| **3. Inspect** | Only if those picks were wrong: opens one suspect file at a time, function by function | Answers whether the cause is there |
| **4. Solve** | Applies the edit, runs the tests, sends back what failed | Writes the smallest change that fixes the cause |
| **5. Confirm** | Makes the reported bug happen before the fix and checks that it is gone after. Checks that a new test fails without the fix and passes with it | Writes the lines that show the bug. Reviews the change, only if neither check could run |

If a pick turns out to be wrong, the model picks again without it. After three wrong picks Patchling takes the slower way and inspects whole suspects, and then makes a new guess that knows what was ruled out. Fixes that are not confirmed always wait for you.

The structure is strict on purpose:

- **Functions, not files.** In one real case, that meant about 1,800 tokens to read instead of 13,400 for the whole file.
- **Multiple choice, not open questions.** Picking a number takes a few words, where exploring takes many steps.
- **Limited thinking.** None while looking things up, and a capped amount before solving. If it runs over, Patchling keeps what the model worked out.
- **No wandering.** Inspect has a small number of steps. Once the model names a cause it has to answer, and it is not sent code it already has. In Solve, the app refuses more look-ups after the fifth, and ends the step if the model keeps asking.
- **Every place, one at a time.** When an issue names the lines that have to change, each of them is looked at and changed on its own. When the check says something is still missing, that is added too, up to four times.
- **Fresh starts.** Each step is its own short conversation, so little memory is needed.

The trade-off is that Patchling only does this one thing. It is not a general coding assistant, and a bug spread across many files can still be too much for a small model.

### Models

The **Models** page lists MLX and GGUF models from Hugging Face, LM Studio and Ollama, and recommends one together with a memory limit. The advice follows your Mac: its chip, total and free memory, and which models you have. It never loads a model to do this.

Speeds start as estimates from the chip and the model files. After a few steps with a model, Patchling uses the speed and memory it measured on your Mac instead, and adjusts its estimates for the others to match. It cannot tell how good a model is at fixing bugs; it assumes larger is more capable.

### Finding the bug

Before the model reads anything, Patchling ranks the repository's files against the issue and gives it a short list with line numbers. This is plain word matching: no model, usually under a second. It also looks for code that often causes the kind of problem reported, such as a timer that never stops when a laptop runs hot. Replaying 81 past Homebrew fixes from their commit titles, the changed file was ranked first out of about 1,000 for 48% of them, and in the top 6 for 83%.

### Memory

- The model loads only when there is an issue to fix, and unloads after 60 idle seconds.
- The limit is 8 GB by default. Click the memory gauge to change it, even during a fix; it shows the best setting for the model in use. Before each step Patchling works out how much conversation fits, from the model's size, what it has measured so far and how much memory the Mac has free. Work happens in cycles: when something will not fit, the model writes short notes and that item starts a fresh cycle. Patchling adds what was read and changed, so nothing depends on the model's memory.
- If the model still goes over, it is stopped and carries on in a new, smaller cycle.
- While a model works, the gauge also shows where it is loaded, like `ollama ps`: `100% GPU` is ideal, and something like `48%/52% CPU/GPU` means part of it is on the slower CPU. Click it for details, including when other apps are taking much of the GPU.
- **Pause** frees the memory immediately. Resume repeats the interrupted step.
- It also waits when macOS reports critically low memory.

### Sleep

Jobs pause while the Mac sleeps and carry on when it wakes. While plugged in, Patchling keeps the Mac from idling to sleep during a job; on battery it does not. The **coffee mug** button keeps the Mac awake the whole time Patchling is open, on battery too. The screen can still turn off, and closing the lid still sleeps the Mac.

### Safety

Issue text can come from anyone, so the model is not trusted:

- Commands run in a macOS sandbox: no network, no access to your home folder, writes only inside that job's folder.
- The setup command (such as `npm ci`) does get network access, in the same sandbox, before the model starts.
- When the project's own code needs a package it does not list, that is installed in the same way. A Python that is too new for the project's packages is swapped for an older one that is on the Mac.
- With Google Chrome installed, a fix can open the project's own web pages. That browser has an empty profile and no internet, and reaches nothing on the Mac but those files. A change that brings new errors to the main page is not accepted.
- Pictures in an issue are downloaded from GitHub only, without your sign-in, and read by the vision model you picked in Patchling Code.
- For public projects the model can search the web and read pages that the search or the issue named. For private projects it cannot, so no code can leave in an address.
- The model cannot write to `.git`, and never sees your GitHub login.
- Nothing is pushed until you press **Open Draft PR**, unless you turn on automatic pull requests in Settings. Even then Patchling waits for you if tests did not pass, GitHub automation was changed, or the model tried to reach private files. It only opens drafts and never merges.
- Each pull request says what was wrong, what changed and how it was checked. The file list and test result come from Patchling, not the model.
- Comments are passed to the model only if they come from owners, members or collaborators.
- If the model reaches for private files such as SSH keys, the attempt is blocked and shown on the fix.

Treat this as real: in testing, one issue told AI agents to copy SSH keys into the repo, and the model tried. The sandbox stopped it.

Read the change before publishing. A small model makes mistakes, and passing tests do not prove a fix is right.

### Solutions library

When a fix you published is merged, Patchling saves the problem, cause and solution as a hint for similar issues later. In Settings, choose **Shared, or local when offline**, **Local only** or **Off**.

- The shared library is one public file. Patchling downloads all of it and searches it on your Mac, so your issues are never sent. Offline, it uses the last download and your own fixes.
- Nothing is shared automatically. On a merged fix from a public repository, **Share Solution** shows the exact text first, then posts it for review. Fixes from private repositories cannot be shared.
- Shared text could be written by anyone, so entries with links, commands or requests for private files are cleaned or dropped. The model sees at most two, marked as unverified hints, and the sandbox applies as always.

**History** keeps closed fixes, with the change, the log and whether the pull request was merged.

Jobs and settings live in `~/.patchling`.

### Faster models

The Models tab suggests quicker models that fit your Mac's memory. Speeds are estimates until Patchling has run a model. Nothing downloads until you press Download, and each large file is checked against its published fingerprint.

**Benchmark** in the Models tab is optional. It runs each installed model that fits your memory limit, one at a time, and records its speed, its memory use and how many of three small bugs it finds. Fixes wait until it is done.

**Close Other Apps** asks other open apps to quit, so more memory and graphics power is left for a fix. You choose which ones. Nothing is forced to quit, and Finder, menu bar apps and macOS itself are left alone.

**Fix a Random Issue** picks an open issue from your repositories, or from a public project that asked for help. Commits and pull requests are made with your GitHub account, and each pull request says a local model wrote it. In Settings, **Open them for random issues too** makes Patchling open these draft pull requests by itself, including on other people's projects, once the tests pass and the fix is confirmed. It is off by default. Projects whose own rules refuse AI-written changes always wait for you.

## Patchling Code

Open a folder and say what you want. It reads the project, makes changes, runs commands and tests, and shows each step.

**You choose how much it may do**, and can switch at any time:

| Mode | What it does |
|---|---|
| **Ask First** | Shows every change and command, and waits for your yes |
| **Allow Changes** | Changes files by itself, asks before commands |
| **Plan Only** | Looks around and writes a plan. Nothing changes until you agree |
| **Work Alone** | Does the whole job without asking you anything. New chats start with this |

**You are not asked about every detail**, because the sandbox already limits what a command can do. **Work Alone never stops to ask**, and has no limit to its steps. It stops when it is done, when you stop it, or when it goes round in circles. It deletes files, goes online, installs, opens windows and picks between options by itself. Undo brings back text files it deleted, but not pictures, very large files or files git ignores. Being online also means it can send what is in the project folder, so use **Ask First** for a project with secrets in it. Two things stay as they are. What a project from someone else wants to run outside the sandbox stays off until you allow it in another mode. And if you let it use your other apps, it still asks before it sends, buys or deletes something in them.

**It installs what a project needs.** Before the first step it checks which packages from `package.json`, `requirements.txt` or `pyproject.toml` are missing, and the same for Rust, Go, Ruby and PHP projects. It tells the model how to install them. Python packages go into a `.venv` inside the project, never into your Mac. A program such as `ffmpeg` it can install with Homebrew. That is the one thing that runs outside the sandbox, so you are asked every time, unless it works alone. When a command fails because something is not installed, the model hears what is missing and what to do.

**It is built for small models.** It gives the model a map of the project's most used functions, accepts edits that are nearly right instead of failing on a blank line, checks that a changed file can still be read as code, and does not count a job as done while one cannot.

**It is contained.** Commands run in a macOS sandbox: they can only write in the project folder, cannot read the rest of your home folder, and have no internet unless you allow it or let it work alone. A program that opens a window, such as a game, runs in the same sandbox. A rule such as `Read(.env)` hides a file from the model completely. Before it starts, Patchling Code keeps a snapshot, so **Undo** and **Go Back** also cover what commands changed.

**It works with git and GitHub.** Press **Git** above a chat to see what changed, commit, switch or merge branches, push and pull, and open a pull request with its checks. **Open from GitHub** downloads one of your repositories, and **New Project** starts one from nothing, with its own repository if you like. **Connect to GitHub** puts a project in a new repository in one step, or links it to one you have, empty or not. New repositories are private unless you choose otherwise. Before a project first goes online this way, it looks for files that are too large and for what looks like passwords or keys. You sign in on GitHub's own page, and `gh` keeps the sign-in in your keychain. Any other git server works too, with an https or ssh address, except for pull requests. For GitHub Enterprise, type `/github login git.company.com`.

You can also ask for it in the chat: "commit this and open a pull request". The model never sees your sign-in and cannot choose where the code goes. It is asked about each push and pull request. **Working alone** it does not ask, but it only pushes when your own message says so, never to the main branch, except as the very first push to an empty repository, and it merges no pull requests. It never pushes by force. Files that often hold secrets, such as `.env`, stay out of a commit unless you pick them. The checks a project runs before a commit run in the sandbox. Its checks before a push do not run. The internet block covers all of this.

**It can use your other apps**, if you switch that on in Settings. It clicks, types and picks menus in an app you allow, while you keep working and your pointer stays yours. It asks before it uses an app, unless it works alone, and every time before it sends, buys or deletes something. A bar on screen shows when it happens, with a Stop button. It never uses Terminal, Finder, System Settings, developer tools, password apps or finance apps, and never fills in passwords. It reads the names of what a window shows instead of pictures, so a small model without eyes can do it. Games and other windows that describe nothing to macOS do not work.

**It tests its own work.** After changing code it compiles it, runs it or runs its tests, and reads what comes back. If it forgets, the app sends it back to do so. With Google Chrome installed it also opens the web pages it makes and uses them.

**It has a browser of its own**, when Google Chrome is installed. It opens the pages you are building and real websites, clicks, types and presses keys, and reads the text and errors that come back. The browser has an empty profile without your sign-ins, shows no window, and cannot change your files. A website is asked about first, unless it works alone. The browser never opens anything on your home or company network, and **Block internet access** shuts it off too.

**It gets to know each model.** Models differ in how they mark their thoughts and call their tools. So a new model gets two small jobs right after its download, or before its first chat, and the app remembers what works. `/setup` does it again.

**Helper models** can make a model write faster. A helper is a tiny model that guesses the next few words, and your model checks them, so the answers stay as good. Under Models, press **Find Helpers for My Models**. After the download the app measures the speed with and without it, tries how many words are best guessed at once, and only uses it when it helps. This works for GGUF models, in both apps.

**Models bigger than your memory.** Some new models, such as Qwen4, carry a huge lookup table as a file of its own. Patchling leaves that table on the SSD and loads only the rest: a 28.8 GB Qwen4 35B download takes about 17 GB of memory.

**It can look at pictures** once you pick a vision model under Models. Paste a photo or a screenshot into the message box with Command-V, and it is looked at before the answer starts. Your coding model asks a question about a picture in the project, or about the window of a program it started. The vision model takes its place in memory for a moment, answers in words, and your coding model carries on. So the two never need room at the same time. If your coding model can see by itself, pick that one and nothing is swapped. Small vision models read text and layout well, but get counts and exact places wrong, so their answers are treated as hints.

**You can test your models on your own Mac**, under Models. Each coding model gets 6 small projects: a bug to fix, a cause to find across files, failing tests, a feature, a new file and a rename. It works on them with the same tools as in a chat, and a hidden check decides whether each one is solved. Each vision model answers 12 questions about pictures with known answers. You see the score, what was missed, the time and the memory it took. Nothing is sent anywhere. It is a short test, so one point more or less says little.

**Long chats shrink by themselves**, because a small Mac leaves little room for them. When a chat is nearly full, results that a newer one replaced go first, then the oldest ones, down to one line that says what was there. Of a command, the errors and the ending stay. Only when that is not enough does the model write notes: the goal, what is done, what it found and what comes next. Later notes update the earlier ones instead of starting over. The app adds what it knows for certain: what you said, the files that changed, and how the last commands ended. The newest steps stay word for word.

**What you may know from Claude Code** works here too: 38 commands such as `/plan`, `/review`, `/compact`, `/rewind` and `/loop`, `@file` and `!command`, to-do lists, helper agents, background commands, web search, MCP servers, hooks, skills, permission rules, and `AGENTS.md` or `CLAUDE.md` instructions. It reads the same `.claude` folder.

**It has accessories**: programs by others that you can add on the **Accessories** page. The first one is [OpenClaw](https://openclaw.ai), an assistant that does tasks by itself and that you talk to in your browser. Nothing is downloaded or started until you choose it. It thinks with the model you picked in Patchling Code, so no cloud account is needed. It runs in the sandbox: it can only change its own folder, cannot read your projects or the rest of your home folder, and has no internet unless you switch that on. Your own chats go first when both want the model. It takes about 1 GB of disk space and up to 2 GB of memory while it runs, besides the model. Two others give your chats more tools, in the same kind of sandbox. **Context7** looks up current documentation of libraries: the question your model writes goes to Context7 and is stored there, your files do not. **Playwright** tests web pages in Google Chrome. It opens only pages on this Mac, unless you let it use the internet, and never anything on your home or company network. Both are off while the internet is blocked.

**In the terminal**, after `npm link` in this folder:

```bash
patchling-code "why does the login test fail?"
```

```bash
git diff | patchling-code -p "write a commit message"
```

**Not included:** anything that runs on Anthropic's servers (such as cloud sessions), the plugin marketplace, and MCP servers that need a sign-in. There is no virtual machine around it either: a Linux one could not run Swift or Xcode, and would take gigabytes of memory from the model.

Both apps can be open together. They share downloaded models and take turns, so only one model is in memory at a time.

## Model shop

**Models > LM Studio**, in both apps, lists [LM Studio's own collection](https://huggingface.co/lmstudio-community) on Hugging Face, most downloaded first. Each model shows its download size, the memory it needs, an estimated speed, and whether it fits your limit. Downloads are checked against their published fingerprint. You do not need LM Studio itself, and this project is not connected to it.

## The code

- `mac/`: Patchling's window in SwiftUI. `mac/code/`: Patchling Code's window.
- `mac/hands/`: the small helper that uses other apps. It is a program of its own, so nothing a model writes gets that right.
- `src/`: the engine, a small Node server without dependencies that each app starts on 127.0.0.1. `agent.js` runs the steps of a fix, `sandbox.js` contains commands, `model.js` manages memory, `shop.js` is the model shop.
- `src/code/`: Patchling Code's engine. `chat.js` runs a conversation, `map.js` makes the project map, `edits.js` applies edits, `snap.js` keeps snapshots, `git.js` and `hub.js` do git and GitHub, `accessories.js` adds programs such as OpenClaw and `door.js` lets them use the model, `cli.js` is the terminal version.
- `npm test` runs the tests. No model is needed for them.

## Thanks

We studied how others solved the same problems, and wrote our own version: [Aider](https://github.com/Aider-AI/aider) (a map of the project), [OpenCode](https://github.com/anomalyco/opencode) (planning apart from building, forgiving edits), [Cline](https://github.com/cline/cline) (approval for each step, snapshots) and [Codex](https://github.com/openai/codex) (a closed sandbox). Models run on [MLX](https://github.com/ml-explore/mlx-lm) and [llama.cpp](https://github.com/ggml-org/llama.cpp).

[MIT licence](LICENSE). Read every change before you use it: small models make mistakes, and so do large ones.
