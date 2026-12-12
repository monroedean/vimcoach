# Changelog

## 0.1.4 (2026-12-12)

- Patch cached document lines incrementally on text edits instead of re-reading and copying the entire file on every keystroke and cursor move.
- Slice navigation analysis context lazily around the moved line range and stop copying full line arrays per step.
- Evict cached document state when files close or change in the background, and short-circuit disabled languages before scanning lines.

## 0.1.3 (2026-11-30)

- Run as a local UI extension (`extensionKind: ["ui"]`) so `VSCodeVim` is detected in WSL, SSH, and other remote workspaces.
- Fix status bar hints being overwritten immediately by idle status updates.
- Fix the `vscode-neovim` setup documentation link anchor.

## 0.1.2 (2026-11-23)

- Prompt to install `VSCodeVim` if neither `VSCodeVim` nor `vscode-neovim` is installed.
- Show a setup banner in the sidebar dashboard when `VSCodeVim` is missing or `vscode-neovim` is detected.

## 0.1.1 (2026-11-23)

- Update extension description.

## 0.1.0 (2026-11-23)

- Initial release for `VSCodeVim` (`vscodevim.vim`).
- Catches inefficient motions across text objects, navigation, editing combos, repetition, and insert mode.
- Shows hints inline at the end of the line (hover for details) and in the status bar.
- Adds a sidebar dashboard to track fluency, habits, and recent tips.
- Supports `coach`, `adaptive`, and `strict` modes.
- Detects `vscodevim.vim` automatically and stays quiet if you're using `vscode-neovim` instead.
