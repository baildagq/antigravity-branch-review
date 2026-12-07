# Branch Review for Antigravity

**English** | [简体中文](./README.zh-CN.md)

An interactive **MCP App** side-panel plugin for **Google Antigravity** that lets you review arbitrary Git branch, commit, or worktree diffs right next to your conversation — and send line-level or multi-line inline comments directly back to the agent.

## Screenshots

### Branch Diff, Directory Tree & Inline Comment Sync
![Branch diff with directory tree, inline comment, and conversation sync bar](./docs/screenshots/branch-diff-comment.png)

### Per-Commit History Browser & Uncommitted Scopes
![Searchable per-commit history popover for the current branch](./docs/screenshots/commit-history.png)

### Rich Markdown Preview Diff + KaTeX & Hover Actions
![Rendered Markdown rich diff with added/modified highlights and hover comment actions](./docs/screenshots/markdown-preview-diff.png)

## Why Branch Review?

Antigravity's built-in Review pane focuses on uncommitted working-tree edits or auto-detected default branches in the active project root. **Branch Review** fills the gap when you need to:

- Compare **any two branches, tags, or commit SHAs** (e.g. `feature/foo` vs `release/v2` instead of `origin/main`).
- Review changes across **multiple Git worktrees** (including worktrees created outside the main checkout).
- Leave GitHub PR-style **line and multi-line inline comments** and sync them straight into the active Antigravity conversation with one click.

## Features

- **Project & Worktree Aware**: Reads active Project folders via MCP `roots/list` and expands their `git worktree list`, plus a `+` button to add any local repository/worktree path.
- **Flexible Diff Scopes**:
  - **Working Tree (vs HEAD)**: Inspect **Uncommitted** (all), **Unstaged**, or **Staged** changes independently with live file counts.
  - **Per-Commit History (`Committed`)**: Browse and filter every commit on the current feature branch since `base`, inspect any single commit's diff, and step through commits with `Older` / `Newer` controls.
  - **Branch Comparison**: **PR Diff** (`base...head`), **Direct Diff** (`base..head`), and **Branch + Working** (`base → working`).
- **Searchable Branch & Ref Picker**: Filter local branches, remote branches, tags, or enter any commit SHA directly.
- **Directory Tree & Flat List Views**: Switch between a VS Code / GitHub-style compact folder tree (with collapse/expand all) and a flat file list, complete with filename filtering, `M/A/D/R/U` status badges, `+/-` stats, comment counters, and persistent **Viewed** checkmarks.
- **Rich Diff Viewer**:
  - **Unified** and **Split** (side-by-side) views
  - Intra-line word diff highlighting & lightweight syntax highlighting
  - Configurable & persisted default **Context Lines** (`3`, `10`, `20`, `50`, `Full file`, or custom count) plus a per-file one-click **Expand All / Fold** toggle
  - Expandable hidden lines (`+20` / `Expand all`) that seamlessly merge adjacent hunks
  - **In-File & Cross-File Diff Search**: Press `Cmd/Ctrl + F` to highlight and step through matches in the current file, or `Cmd/Ctrl + Shift + F` to search across all changed files and jump straight to any matching line
  - **Rich Markdown Preview Diff + KaTeX & Mermaid**: On `.md` / `.mdx` files, toggle between `<> Source` and `📄 Preview` to view rendered Markdown with KaTeX math formulas, Mermaid diagrams (with Before/After diagram diff), block-level added/deleted/modified indicators, CJK-aware word-level inline highlights, filter chips, Before/Diff paragraph toggling, and inline commenting mapped back to exact source line numbers
  - Ignore whitespace (`-w`) toggle, **Auto-Sync** (lightweight fingerprint polling + window-focus refresh without losing scroll position or draft comments), & one-click **Open** to view the full file in Antigravity's side pane
- **Native Conversation Sync**:
  - Click `+` or any line number to comment; **`Shift + Click`** another line number to select a multi-line range
  - **Attach to Chat** (`updateModelContext`): Attaches open comments as a context pill above your chat composer
  - **Send to Agent** (`sendMessage`): Posts structured feedback (repo path, diff range, file paths, line numbers, code snippets, and comments) straight into the current conversation
  - **Copy**: Copies formatted Markdown feedback to the clipboard
- **Automatic Theme & Locale**: Adapts seamlessly to Antigravity Light/Dark themes and host locale (English / 中文).

## Prerequisites

- **Git** installed and available in `PATH`
- **Google Antigravity App** (`v2.34.0+` for interactive MCP App side-panel UI; Antigravity CLI also works in plain-text tool mode)

## Installation

Pre-built self-contained bundles (`dist/server.mjs` and `dist/app.html`) are committed to this repository, so **no `npm install` or build step is required** to use the plugin.

### Option 1: Clone directly into Antigravity plugins (no restart required)

```bash
git clone https://github.com/baildagq/antigravity-branch-review ~/.gemini/config/plugins/branch-review
```

Antigravity discovers the plugin automatically. Open any conversation and click **`+` → Branch Review** in the side panel (or ask the agent to *"Open Branch Review"*).

### Option 2: Install via Antigravity CLI

```bash
git clone https://github.com/baildagq/antigravity-branch-review
agy plugin install ./antigravity-branch-review
```

## Privacy & Security

- **100% Local**: Runs as a local `stdio` MCP server on your machine — zero code, diffs, or review comments are ever sent to external servers.
- **Zero External Assets**: All UI code and KaTeX `.woff2` fonts are bundled inline into `dist/app.html`, running cleanly under Antigravity's default strict `default-src 'none'` CSP.
- **Safe Git Invocation**: All Git commands execute via `execFile` with explicit argument arrays (no shell interpolation).
- **Scoped Persistence**: Preferences, viewed-file state, and inline comments are stored locally under Antigravity's `${PLUGIN_DATA}` directory only.

## Development

Requirements: Node.js 20+ and Git.

```bash
npm install
npm run typecheck
npm run build
```

To rebuild and sync your local changes directly into `~/.gemini/config/plugins/branch-review`:

```bash
npm run sync:local
```

Then restart the `branch-review_branch-review` MCP server from **Customizations → Installed → Branch Review → MCP → Restart** (for server changes) or close and reopen the **Branch Review** side-panel tab (for UI-only changes).

## License

[MIT](./LICENSE)
