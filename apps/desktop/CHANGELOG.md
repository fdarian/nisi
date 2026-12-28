# @repo/desktop

## 0.7.0

### Minor Changes

- 794791d: Chat now has a model picker and a reasoning-effort control next to the composer, with ⌘⇧I and ⌘⇧E shortcuts.
- 743e296: Cmd+P opens the open pull request palette directly on the repository picker, so you can filter projects without going through Cmd+T first.
- acdcbab: The files sidebar header is compact and can collapse to a slim rail, and its search filter now opens on demand instead of sitting open above the list. The Tree/Flat and Hide reviewed options moved from the diff toolbar's menu into the sidebar.
- d84465f: The Filter Project picker in the open pull request palette can search GitHub for repositories by name.
- 2c6885e: Guides now stay with their branch, so they show up whichever worktree they were written in and survive worktree cleanup.
- 9249642: In the Guide tab, `j` and `k` move through the changed files, `r` marks the current one Reviewed and moves on, and `u` undoes the last change.
- 066ad07: Liquid glass is now a simple switch, with advanced controls for how see-through the window frame and panel are, per light or dark theme.
- 51afa28: On macOS the window uses the system's liquid glass material behind the app chrome, so the window background shows through where the app has no opaque surface.
- 96e7778: The open pull request palette matches your search against head branch names too, and shows the matched branch on each row.
- 2ce3b6d: You can now open nisi from any browser, such as your phone, through a private link (experimental, behind a feature flag).
- e4eae3c: The open pull request palette can filter to pull requests closed in the last 7 days: type "closed" or "merged", or pick the Recently closed row, and closed PRs show with a closed icon.
- d84465f: The open pull request palette's Recently closed filter has a Show more row that widens the window to the last 30 days, then to any time.
- 15b1e9e: The file tree now marks renamed files and sets apart pure moves, which have nothing to read, from renames with edits.

### Patch Changes

- 3e45c90: Update ai-sandbox-local to 0.1.1.
- 589ad27: Walkthrough and chat agents now run through the `ai-sandbox-local` package, with their CLI installs kept under `~/.nisi/harness-home`. The first walkthrough per harness reinstalls its CLI there (roughly 13–28s); after that it is warm. The agent no longer sees your own dotfiles such as `~/.gitconfig`. If you ran an earlier version, `~/.nisi/harness-sandbox` is left over and can be deleted.
- a990c98: Marking a folder as Reviewed no longer makes its files flash back before they disappear.
- 2cd5af4: The chat panel's minimize button hides the popup, and its X button closes the chat. The minimize-to-strip collapse is gone.
- 52c6eec: The chat panel stays inside the window when its saved size is larger than the window, and resizing it past the window edge no longer saves a size that doesn't fit.
- 794791d: Ctrl+P no longer opens the repository filter on macOS; only Cmd+P does.
- 32640dc: Update to Electron 45, @pierre/diffs 1.6.1, and the latest AI SDK harness, pi, and TanStack releases.
- 300da3b: With window glass on, the files sidebar, in both tree and flat view, now shares one hover highlight that glides between rows instead of each row lighting up on its own.
- 3999c05: The files sidebar rail no longer stays half-visible over the open panel when the sidebar mounts while hidden.
- 1d7e431: Opening, merging, or checking a PR in a fork no longer picks up the upstream repository's PR with the same number.
- 4c780ec: The pull request you're viewing now picks up reviews, comments, pushes and merges from GitHub almost immediately.
- b0b57d2: With window glass on, the PR tabs and the settings sidebar share one hover highlight that glides between items instead of each item lighting up on its own.
- 9581bcd: The Panel translucency slider now also applies to the settings page, and Reset shows whenever translucency is changed.
- d37f27d: In the Guide tab, `r` now acts on the file under the pointer even after scrolling, and only that row is highlighted.
- a801abe: The Guide's diff pane toolbar now shows the refresh button when the PR has new commits.
- 55bfed4: A session keeps showing the diff it had loaded until you click Refresh, so a push or a worktree commit no longer changes the files under you mid-review.
- 300da3b: The shared hover highlight now stays on its item while a list scrolls, moving with the content, and only jumps to another item when the pointer moves.
- ccd54c7: The merge button no longer stays stuck on "Merge unavailable" after a brief network outage.
- 6750cc4: The PR header shows the PR author and its base and head branches on a meta row, and a branch review shows its base branch there too.
- 231f5f6: The PR header is now two rows: the PR number sits muted after the title, and the repository leads the author/branch line underneath instead of a separate breadcrumb row.
- dda4ba4: The sidecar no longer re-reads every watched session's git state every 2 seconds: it now reacts to changes in the repo's HEAD and branch refs, and only polls when uncommitted changes are included or the repo can't be watched.
- 03dfa95: Opening a PR from a repository that was renamed or transferred on GitHub now offers to update your clone's stale `origin` instead of refusing to open it.
- fb2249d: The selection toolbar in the diff now appears where you release the mouse, once you finish selecting.
- c4f610e: Long repository and session lists in settings scroll with the page instead of squashing their rows to fit the window.
- edef555: An open PR in a stack now diffs against its new base once the PR beneath it merges, instead of showing the merged parent's changes.
- 7653114: The inner frame and the pinned diff file header now show the window's liquid glass through them, and the header no longer paints a square behind its rounded corners.
- 15b1e9e: Files with long names no longer lose their Reviewed check or changed-after-review dot in the file tree.
- e9ada18: The merge button no longer warns that already-pushed commits won't be merged, and pushing from that warning always goes to the pull request's branch.

## 0.6.1

### Patch Changes

- 33bd857: The PR header's merge button sizes to its label again instead of holding a fixed minimum width.

## 0.6.0

### Minor Changes

- 7993e43: Pull requests whose GitHub Actions workflows are waiting for maintainer approval now show that in the CI status, and you can approve them from nisi.
- 9f676eb: GitHub Actions logs for a PR's checks now open inside nisi, where you can copy the errors or re-run the job.
- d30ac38: Opening a pull request while nisi is already running is now about 4–6× faster, from the `nisi` command or a `nisi://` link.

  | Opening a PR nisi hasn't shown yet           | Before   | After     |
  | -------------------------------------------- | -------- | --------- |
  | `nisi` in the PR's worktree                  | 2.2–2.5s | 0.5–0.7s  |
  | `nisi://open?url=…`, worktree already exists | 3.0–3.7s | 0.5–0.65s |
  | A PR created moments ago                     | 2.2–2.5s | 1.2–1.3s  |

  Times are until the first diff is on screen, measured on open vercel/ai and openai/codex pull requests.

- 9f43d8b: You can now mark just part of a file's diff as reviewed by selecting lines in Files Changed.
- 05832a7: Optional system notifications for auto-merge outcomes while nisi is in the background.
- bb40e38: Filter the open pull request palette by one or more repositories.
- af2295d: You can now schedule a pull request to auto-merge once its checks pass, and cancel it again.

### Patch Changes

- 3f879ec: The desktop app uses Chromium for its interface.
- 71675b6: Cmd+K palette now supports Ctrl+N/P navigation to move between items.
- edc47c3: Files Changed no longer shows changes already merged upstream when your local base branch is behind the remote.
- a45819b: Files Changed tab now shows a skeleton animation while loading instead of a spinner, with the UI chrome disabled and data fading in once the first diff card renders.
- b0599d1: Chat and walkthroughs recover on their own when an agent's installed dependencies were deleted, and failed requests now show the actual error instead of "Internal Server Error".
- 665f127: Fixed PRs loading forever and tabs refusing to switch when several PRs were open.
- d548f2a: Right-clicking a file in Files Changed or the tab strip no longer freezes the app.
- 530d6e5: The diff selection toolbar no longer floats outside the diff view when the selection scrolls out of bounds.
- f62077b: Harness settings load promptly even when a coding agent's model discovery is slow or interrupted.
- 7572cfc: Files Changed diff pane now focuses the file under the mouse pointer. When the pointer moves outside the pane, focus reverts to the current scroll position.
- 9ce70e0: Returning from Settings keeps the PR you had open and your place in its diff.
- 09b7382: Failed merges now show a reason and copyable details, and bottom-of-stack pull requests can merge successfully.
- aef029b: The model picker now supports Ctrl+N and Ctrl+P to move through results.
- aac8ad9: Fix Pi harness walkthrough failures when npm is not on the default PATH.
- c39684c: The pull request icon in tabs and the pull request search now shows whether a PR is ready to merge, has conflicts, is a draft, or is still running CI.
- 22146fd: Closing a PR tab no longer causes it to briefly reappear before disappearing.
- 9b93d3c: The Files Changed tree no longer adds a dark outline to the selected file.
- 4d11c26: When opening a PR via `nisi` or "Switch to PR", any existing review state on the branch is now carried over instead of discarded.
- db4ce4f: Opening a PR through a deep link or "Open Pull Request" reuses its existing tab and matching branch review state instead of starting fresh.
- 0f0205c: A file edited again after you reviewed it now shows the changes since your review, instead of comparing against the original base for lines you had already seen change.
- 8e9066a: Dragging a line or text selection past the selection toolbar no longer stops the selection or highlights the toolbar.
- a8fec86: The selection toolbar no longer blocks scrolling, and it glides smoothly to follow your selection as you drag or scroll.
- efcf61d: Settings is now in the nisi menu, with its ⌘, shortcut shown next to it.
- 9617018: Opening a PR now shows a single loading screen instead of two back-to-back.
- 561a56b: Expanding fully reviewed files no longer causes the diff view to fail.
- 76375ed: Update the native desktop runtime.
- dbc7930: PR tabs no longer change the mouse cursor on hover or while dragging.
- 159a04c: When there are more tabs than fit, the tab strip now fades at its edges and the new-tab button stays in view.
- 9fcf707: Reviewed walkthrough blocks now collapse to their header, and show "No changes since your last pass" when expanded, instead of the red drift error.

## 0.5.0

### Minor Changes

- d7cb661: ⌘⇧[ and ⌘⇧] now cycle through your open chats while the chat is open, instead of switching PR tabs.
- bd47343: You can now choose the syntax theme the diff is rendered with, picking separately for light and dark mode.
- c8368df: A new Overview tab shows the pull request's description next to its commits, each with its short hash and CI status.
- 57267d7: nisi can now be opened directly from a GitHub pull request link — a companion Chrome extension hands the page straight to the app instead of you having to find and open the repo by hand.
- af34477: PR tabs now show their status at a glance — the tab icon turns green once a pull request is ready to merge, pulses amber while CI is running, and switches to a purple merged icon after it lands.
- 3d1aae6: Support GitHub stacked pull requests. PRs in a stack now show their position in the header badge (e.g. "2/2") with a layers icon; clicking opens a popover listing the stack. Merging a PR with unmerged PRs below it merges the whole stack atomically.
- 150f2c1: You can now open a file in full alongside the diff, instead of only seeing the changed lines.

### Patch Changes

- 5bd469d: You can now ask a chat about lines selected in a diff, with several selections attached at once.
- 9153947: Clicking "Ask" on a diff selection now puts the cursor straight in the chat box
- 6ac68c6: Navigate PR views with ⌘[ and ⌘] back/forward shortcuts within each tab.
- 6e07899: Long code blocks and URLs in chat replies now wrap inside the panel instead of running off the edge.
- 53cbc7f: Text in the chat panel is now selectable.
- 8445c19: The CI status now picks up a fresh push instead of waiting for the next refresh.
- a10ad7e: Claude Code now works as a harness in the installed app — enabling it lists its models instead of silently offering none.
- c8f9712: ⌘W now closes the last tab instead of quitting the whole window.
- 7bdba77: Pressing Escape in the chat composer now returns focus to the file list, so `j`/`k` immediately work to cycle files again. A second Escape closes the chat panel, and ⌘J now refocuses the composer instead of closing the panel when it's open but unfocused.
- 8089ecb: Dragging a line selection past the top or bottom of the diff now scrolls to keep selecting.
- 3f12248: Cycle full-file tabs with ⌘⇧[ and ⌘⇧]. When a full-file view is active, these shortcuts step through its open files; the chat popup still takes priority if it's open.
- 868e554: Harness model discovery no longer leaks a `claude`, `codex`, or `opencode` subprocess on every probe, and discovered models are now cached on disk for a day and served stale-while-revalidating instead of re-probing every few minutes.
- d592782: PR header CI status, merge button, and overview commit list now stay refreshed while the tab is watched instead of going stale after settling
- aeeee28: Add markdown file preview support in the file view with GitHub-flavored markdown syntax and proper styling.
- 55fbee3: The merge button now defaults to the merge method you last used in that repository.
- 7c617f3: Merging a pull request now changes the button to Merged without briefly restoring the merge action.
- bb41025: ⌘⇧J now always starts a new chat thread, alongside ⌘J's existing open/close toggle.
- 483e91e: PR tabs now close immediately instead of waiting for agent teardown.
- 217780f: Chat now starts on the model you last sent a message with, instead of an empty picker every time.
- 4b7e2cc: The chat panel is now resizable — drag its left edge, top edge, or top-left corner. The size you pick sticks across restarts.
- 697d576: Shift+R now marks the selected file reviewed and moves to the previous file, mirroring r's move to the next.
- 5415ce3: Switching a branch review to its pull request now keeps your reviewed files and walkthrough instead of starting over.
- d7cb661: ⌘1–⌘9 now switch PR tabs even while the cursor is in a text field.
- 322801c: Use faster cn https://github.com/shadcn-ui/cn
- 6f8430e: Opening a file in Zed now opens it inside the repo, instead of on its own with no project.

## 0.4.0

### Minor Changes

- a3aefd9: You can now chat with your coding agent about the pull request you're reviewing.

### Patch Changes

- d0f731f: Select lines in a diff and copy a reference to them
- 36196e6: Long lines in a diff can now wrap instead of running off the side.
- f15ee17: "Restart to update" now installs the new version instead of relaunching the old one and offering the same update again.

## 0.3.2

### Patch Changes

- a91cf41: The collapsed-hunk control between diff hunks is now a full-width band you can click anywhere to expand, instead of a small button that could sit off-screen on files with long lines.
- dff44cb: Copy the current branch name from the ⌘K command palette or the PR header's more menu.
- 57a01b4: PR tabs can now be dragged to reorder them.
- 16d364d: Step back and forward through recently focused files in the Files Changed pane with ⌘[ and ⌘].
- 0a440e2: Fix jumping to a file while its diff is still streaming in landing at the wrong scroll position and jittering on subsequent scrolls.
- 261d00e: Marking the last file as reviewed no longer clears the selection — focus falls back to the previous file.
- a2740db: Add `o` then `e` to open the selected file in your preferred editor, and `o` then `g` to open the pull request in GitHub — set a preferred editor from Settings (⌘,) or the first press of `o e` will offer to pick one.
- ffca752: Sync the selected file to the diff pane's scroll position, so the tree highlight and `r` (mark reviewed) follow whichever file is on screen while scrolling, not just `j`/`k`/click.
- e4ef8b5: Switch a branch diff session to its pull request from the ⌘K command palette.
- 9064cd8: Show a placeholder instead of silently dropping a file from the diff pane when its diff fails to parse.
- 8ffaa47: Copy a changed file or folder's relative or absolute path.
- e8eadb7: Fix files in a brand-new, entirely untracked folder showing "Couldn't load this file's diff." instead of their content, with "Include uncommitted" on.

## 0.3.1

### Patch Changes

- 1f1a77c: Fixed the diff pane's scroll position collapsing to the top when you clicked a file in the sidebar and immediately ticked its Reviewed checkbox with "Hide Reviewed" on.

## 0.3.0

### Minor Changes

- 1bedb06: nisi can now update itself when it was installed via Homebrew.

### Patch Changes

- 7646c91: The CI status dropdown now opens a check's run on GitHub when you click it.
- 9b61c6a: Scrolling through a diff no longer jitters.
- 2cec4fc: The PR merge button no longer has a visible border or shadow outline.
- b63d1bf: Right-clicking a PR tab now offers "Close other tabs" (⌘⌥W), alongside a shortcut hint for the existing "Close" (⌘W).
- 6afb377: `nisi` no longer brings the production app forward when pointed at a dev sandbox via `NISI_DATA_DIR`.

## 0.2.4

### Patch Changes

- fcd25ba: Switch the walkthrough agent's buffer from a JSON string to a markdown document, and add a `read_walkthrough` tool so the agent can re-sync before editing.

## 0.2.3

### Patch Changes

- ec6a4cf: `nisi diff <base>..<head>` reviews two branches against each other, neither of which has to be checked out. `a..b` and `a...b` both mean what `head` added since diverging from `base`.
- b79671f: The walkthrough tab's diff now renders as bordered cards matching the Files Changed tab.
- ec6a4cf: Fix ticking Reviewed snapshotting the wrong branch's content when the session's head isn't the checked-out branch. The bad snapshot survived reopens.
- e68112e: The walkthrough agent narrates only what matters instead of linking every changed hunk, and explores the worktree itself rather than working from a pre-truncated patch dump. Files it skipped are listed under the walkthrough — click one to see its hunks.
- e68112e: Regenerating a walkthrough no longer requires waiting for the files to drift — the control sits at the bottom of the narrative pane at all times.

## 0.2.2

### Patch Changes

- c445d8e: Fix Files Changed stuttering and jumping while scrolling. The file-contents query was returning a new Map identity on every render, forcing every visible diff card to rebuild, and placeholder cards (generated, binary, error, and already-reviewed files) were rebuilding their annotation objects each render — discarding the measured heights `@pierre/diffs` relies on to hold your scroll position.
- e3722f2: Fix walkthrough generation failing with ERR_PNPM_ABORTED_REMOVE_MODULES_DIR_NO_TTY when the reviewed repo sits inside a pnpm workspace — the claude-code, codex, and opencode harnesses now bootstrap their CLI install under ~/.nisi/harness-sandbox instead of the repo's parent directory.
- d8552ed: The "About nisi" menu item now opens a native-styled About window instead of the plain macOS panel, showing the app version and the exact commit the build was produced from, linked to its page on GitHub.
- 60461d2: A PR tab left in the background for 5 minutes now suspends, freeing its diff content from memory — selecting it again resumes right where you left off. Suspended tabs show a leaf icon, and right-clicking any tab lets you suspend it immediately instead of waiting out the timer.
- 4c3451d: Fix the diff pane sometimes showing stale file content that only cleared on app relaunch.
- 777b878: Closing a PR tab now releases its diff content from memory. A leak in `@pierre/diffs` kept every file view of a closed tab subscribed to a global worker-pool singleton, pinning its diff text for the lifetime of the app.

## 0.2.1

### Patch Changes

- 1b6f515: Running `nisi` while the app is already open now brings the window to front and switches to the newly opened tab, instead of leaving both untouched.

## 0.2.0

### Minor Changes

- d24d09c: Initial release
