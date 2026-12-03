---
name: branch-review
description: >-
  Open the interactive Branch Review side panel in Antigravity to compare any
  two Git branches, commits, or worktree changes and collect inline review
  comments. Use when the user asks to open branch review, compare a feature
  branch against another branch, inspect a worktree diff, or address pending
  Branch Review comments.
---

# Branch Review

Use the `branch-review_branch-review` MCP server tools to open the interactive
Branch Review side panel or read pending inline review comments.

## Opening Branch Review for the current workspace or worktree

1. Determine the Git repository or worktree path the user is currently working
   on in this conversation (if the user named a specific worktree path, use
   that; otherwise use the active workspace root).
2. Call `open_branch_review` with `repoPath` set to that absolute path, plus
   `baseRef`, `headRef`, and `diffMode` (`"three-dot"`, `"two-dot"`, or
   `"working"`) when the user specifies them.
   - Omit `baseRef` / `headRef` if unspecified so Branch Review auto-detects
     the closest base branch or restores the repository's last selection.
3. Remind the user they can leave line or multi-line (`Shift+Click`) comments
   in the side panel and click **Attach to Chat** or **Send to Agent**.

## Addressing pending review comments

When the user asks to read or address their Branch Review comments without
clicking **Send to Agent**, call `get_review_comments` (optionally passing
`repoPath`) to retrieve all open comments with file paths, line numbers, and
code snippets, then apply the requested edits in that repository/worktree.
