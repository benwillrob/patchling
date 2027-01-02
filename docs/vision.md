# The future is hybrid

[Back to the README](../README.md)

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

## What we believe

1. **Better questions beat bigger models.** A small model gets lost in a whole repository, but does well when it is shown the right function. In one real bug that was 1,800 tokens to read instead of 13,400. Ordinary code can find that function; no model is needed for it.
2. **Proof beats confidence.** Do not ask a model whether it is right. Make the bug happen, apply the fix, and see that it is gone. That works the same for a small model and a large one.
3. **The cloud is a specialist, not a landlord.** You call one in for the hard part. It does not need the keys to the whole house.
4. **Your code stays home by default.** Sending something out is a decision you make, and you should see what goes.
5. **An assistant should be a good guest.** It takes the memory you give it, gives it back when it is idle, and never freezes the Mac you are working on.

Local models get better every few months, on the same laptop. Each time they do, more of the work moves to the left side of that table.

## Where we are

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
