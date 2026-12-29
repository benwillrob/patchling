# To do

Goal: slow fixes 10 times faster, by having the app do the searching and the model only work on small pieces of code.

## Speed

Done, being measured:

- [x] Limit thinking: none while inspecting, once before solving, and never thrown away
- [x] Scan for known causes before the model starts
- [x] Stop rereading: once a cause is named, the model must answer
- [x] Send functions, not files: the suspect function, what it calls and who calls it
- [x] No loops: look-ups are refused after the fifth while solving, and the step ends if it keeps asking
- [x] Ask multiple choice: "which of these 8 functions is it?", with the slower way as a fallback
- [x] After a failed check, choose a different piece instead of improving the same change
- [x] The model writes only the new function, and the app puts it in place, runs the tests and sends back the error
- [x] Real file names up front, and a wrong guess leads to the real file
- [x] Understand says first whether an issue is in scope: small bug fixes only
- [x] Thinking can be turned off for models that always think, such as LFM2.5

- [x] Show the code around a piece as read-only, and let the model change only the piece
- [x] Make the bug happen before the fix, and require it to be gone after

- [x] Offer code between the functions of a big component, and favour names the report quotes. On 75 fixed issues from public projects the right piece is now offered for 60, up from 48
- [x] Finish a fix that is only partly done instead of starting over somewhere else

Next, in this order:

- [x] Change two places in one fix, such as where something is saved and where it is loaded
- [ ] Run the project's type check on a fix

- [ ] **Offer the right function more often.** Replaying 40 past Homebrew fixes from their titles alone, the changed function was among the 8 for 20 of them.
- [ ] **Test the new steps with more real bugs.** On four practice bugs with gpt-oss-20b, three were fixed and the bug check confirmed them. The fourth got a partial fix that was accepted.
- [x] Hold a fix when a test the model wrote for the issue fails with it, even if its review says yes
- [ ] Update a test that expects the faulty behaviour, instead of only reporting it

Later:

- [ ] Index repositories while the Mac is idle
- [ ] Check recently changed lines first
- [ ] Try LFM2.5 8B on real bugs: estimated 5 times faster than Ornith here, quality unknown
- [ ] Try a tiny helper model to speed up writing

## App

- [x] Coloured code, dimmed line numbers, and changes in green and red
- [x] Random online fixes in their own section, and only bugs whose tests can run here
- [x] Skip random projects that do not accept AI-written changes
- [x] A disk image (DMG): `sh mac/dmg.sh`, open it, drag Patchling Fixit to Applications
- [ ] Attach the disk image to each GitHub release
- [ ] Sign it with an Apple Developer ID, so macOS opens it without a warning
- [ ] Include Node and the model runner, so nothing else has to be installed first

## Not tested yet

- [ ] A real pull request on GitHub, on an own repository and on someone else's
- [ ] The issue that asks for private files, with a real model on the staged design
- [ ] A real Hugging Face token
- [x] Check projects without tests by building them
- [x] Use the newest Python that fits, and say which tool is missing
- [x] Roll another random issue when its tests cannot run here
- [ ] Builds that download fonts cannot run in the sandbox (Atbatlabs-11)
