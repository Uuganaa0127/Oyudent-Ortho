# Oyudent-Ortho

CBCT Jaw Studio includes an offline browser viewer, Flutter integration and optional Windows x64 AI service. This is a research and teaching prototype. Guard exports are experimental drafts unsuitable for wear.

## Continue development on another PC

With Git installed, open PowerShell in a local projects folder outside cloud sync.

```powershell
git clone https://github.com/Uuganaa0127/Oyudent-Ortho.git
Set-Location Oyudent-Ortho
```

Open this folder in Codex. Read the [viewer guide](cbct-jaw-studio/README.md) and the [upgrade prompt](cbct-jaw-studio/UPGRADE-PROMPT.md) to resume work. The prompt lists possible future changes. The repository does not restore chat history, an open browser session or unsaved edits. The feedback and retraining workflow is still a proposal.

## Run the viewer

- **Browser demo** — Open `cbct-jaw-studio/index.html`. The synthetic examples and guard geometry run without installing AI.
- **Offline AI on Windows x64** — Copy `toothseg-semantic.npz` and `toothseg-instance.npz` from the `tooth-ai` folder in your separate `CBCT-Jaw-Studio-Transfer.zip` into the checkout's `tooth-ai` folder. The Git repository excludes these two converted model files. Their checksums are in the [model notice](tooth-ai/NOTICE.md). Run `Setup Offline AI.cmd` once with internet access and allow several GB for downloads. Then run `Start Offline AI.cmd` and keep the console open.
- **Transfer without Git** — Extract the entire transfer ZIP to a short writable local path such as `C:\Projects\Oyudent-Ortho`. It contains a snapshot of the code, synthetic examples and both AI models. Use the same setup and start commands.
- **Transfer Git history without GitHub** — Run `git clone .\CBCT-Jaw-Studio.bundle Oyudent-Ortho` from the directory containing the separate bundle. To reconnect, run `git -C Oyudent-Ortho remote set-url origin https://github.com/Uuganaa0127/Oyudent-Ortho.git` and then `git -C Oyudent-Ortho pull --ff-only`.

## Keep two PCs in sync

Run `git pull --ff-only` before editing a checkout. After editing, inspect `git status`, stage the intended source files, review `git diff --cached`, commit and push. Switch PCs after pushing. If a pull fails because the histories differ, keep both copies and review the changes before merging.

Keep patient data, exports, credentials and case logs outside this repository. The ignore list allows nine synthetic STL fixtures by name. Never replace them with patient files. New types of source files may need an explicit rule in `.gitignore`. Review every staged change, including edits to existing files.

With Node.js installed, run the test scripts from the viewer directory as described in the viewer guide. For example, run `node motion.test.js` from `cbct-jaw-studio` to check both synthetic motion drafts.

## Current software

The viewer includes DICOM import, MPR, panoramic and cross-sectional views, oral scan alignment, tooth and root review, simulated movements, and paired guard drafts with sampled forward and lateral positions. The [viewer guide](cbct-jaw-studio/README.md) explains the limitations and tests. The [model notice](tooth-ai/NOTICE.md) describes attribution and checksums.
