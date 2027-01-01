# VibeDiff guide

[Setup](../README.md#setup) · [T3](#run-the-review-in-the-authoring-conversation) · [Other agents](#use-another-agent) · [CLI options](#choose-the-source) · [SSH](#ssh-and-remote-t3-environments) · [Recovery](#installation-and-recovery)

## Run the review in the authoring conversation

Ask `$vibediff review my changes` in T3. The [skill](../skills/vibediff/SKILL.md) captures a **snapshot** of the diff, asks the current agent to explain it and opens the Story inline. The CLI supplies the code and test names. It validates file coverage, names and line references before publishing. The explanations and any diagrams are the reviewer’s interpretation.

Each file gets one chapter. A behavior change takes priority over wiring in a mixed file. Critical chapters open with the decision, alternative and trade-off. Glue and test helpers start folded. Press `/` to find an exact test name across all chapters, or `?` for keyboard shortcuts.

A **session** holds the snapshot, discussion and progress on the harness. Two threads can review the same diff independently. Click the thread name for **Source & connection**. Use the session ID to reopen a review. The longer snapshot digest identifies its contents.

### Check intent and evidence

The agent summarizes the original requirements from the conversation. Terminal users can add `--goal 'Keep the existing response format'` once per requirement. Omit private details. The review request and HTML include these summaries. VibeDiff does not retrieve the chat transcript.

Open **Intent vs. implementation** to check the evidence for each goal, assumption or unexpected change. Follow the links to implementation lines and test assertions. **Module depth** explains how much complexity each interface hides from its callers. **Mermaid source** shows how the reviewer connected the modules.

### Semantic and structural diffs

On a Git or GitHub review, expand **changed symbols** above a diff to see the functions, methods and other declarations that [sem](https://github.com/Ataraxy-Labs/sem) matched. Select one to jump to an edited line. Renames show both spellings. Check the code even when the structure looks unchanged.

[diffr](https://dev.fast/blog/diffr/) adds file tags and highlights changed tokens within a line. **Fold** collapses eligible regions, including test bodies. Expand an individual block or use **Unfold** to restore the whole diff. Critical changes start fully expanded. Findings, comments, drafts and revised lines remain visible. Both layouts keep the original Git lines for selections.

**Explore callers** opens from a function above the diff or the branch icon beside its declaration. With `--callers`, sem can follow aliased imports and show a path from a test through intermediate functions. **Static calls** diagrams link changed declarations across files. These are inferred relationships. A reachable test might still miss the behavior under review. **Possible matches** and related types use names. Name matching also works without a graph, but may miss aliases or match unrelated symbols.

- With `--callers`, Git searches the tracked working tree, index or selected commit, including files outside the diff paths. For a graph, VibeDiff reads up to 24 MB of Git search output and 1,500 additional files. Larger repositories fall back to a targeted name search and a graph of the available complete files. The inspector reports scope, with up to 80 changed functions and eight results per kind.
- For GitHub, search uses the pinned head. With more than six eligible files, a complete tree up to 48 MB and at most 24 MB of eligible source, VibeDiff tries a ZIP up to 16 MB in memory. Otherwise, or on failure, it samples up to 24 blobs, preferring nearby modules and tests. These reads skip files over 256 KB.
- Only the card and private reader (`vibediff serve SESSION --open`) include extra caller excerpts and test paths. Portable files and review requests can include changed declarations, tags and links between changed functions. Omit `--callers` to limit caller search to visible patch lines.

**Source & connection** shows the engine versions and how many eligible files were supplied. VibeDiff reconstructs both sides of changed files from the patch and a pinned Git blob or PR head. Engine input is bounded to 128 files, 48 extra context reads and 12 MB combined. Story shows up to 80 changed symbols per file, 800 per review and 12 cross-file call links. Standalone patches (`--patch`), unsupported files and unavailable tools fall back to the original diff. Use `--no-engines` for line diffs and name matching. A follow-up that reuses this source keeps the setting.

The installer and updater fetch pinned CLI archives for sem 0.30.1 and diffr 0.1.27 on macOS and Linux (x64 or arm64), verify their SHA-256 digests and store the executables under `~/.local/share/vibediff/engines`. Only the harness needs them. Capture runs the tools locally in temporary directories and never installs them.

- `vibediff engines` checks availability offline. `vibediff engines --install` retries missing downloads. The core review still works if installation fails.
- Set `VIBEDIFF_ENGINES=off` in the install or review environment to skip both tools. For an existing installation, the pinned versions on `PATH` also work. To use a different compatible build, set `VIBEDIFF_SEM` or `VIBEDIFF_DIFFR` to a trusted absolute executable path.

### Verify a behavior change

A **Before** and **After** pair starts as a prediction. Follow the assertion links to see which cases the tests cover. To measure the behavior, expand **Verify scenario** and choose a trusted runner.

Try the [pagination example](../sample/paging.review.json) from a checkout with the CLI installed. This example runner uses Bun. Replace `SESSION` with the ID from the first command.

```sh
vibediff prepare --patch sample/paging.diff --json
vibediff finish SESSION --analysis sample/paging.review.json
vibediff verify SESSION --scenario 1 -- bun sample/replay-paging.mjs
vibediff export SESSION --open
```

The runner executes twice in your working directory with your local permissions. Use only commands you trust. It reads JSON on stdin with `snapshot`, `repo`, `base`, `head`, `patch`, `side` (`old` then `new`), `scenario` and `input`. It must load the correct source and write the result to stdout (up to 16 KiB per side). The bundled runner accepts only the sample patch and input.

Both runs must succeed and produce text. Reopen the Story to compare recorded results with predictions. Verification refreshes the default HTML. Export again to update a separate copy. Recorded outputs are included, so avoid sensitive data.

### Submit a review in one turn

Select a line or drag over the gutter. Use **Send to T3** for a question, or **Add to review** to collect up to 30 comments. **Write regression test** drafts a request from a finding or scenario. In **Review drafts**, edit or remove items before submitting. Unsent drafts stay in that view.

| Comment | What you ask the agent to do |
| --- | --- |
| Question or Suggestion | Discuss the selected lines. |
| Request change | Edit the captured checkout after checking the code still matches. |
| Write test | Add the requested regression test only. |

One submission starts one turn in the invoking T3 thread. For a PR or raw patch, confirm a checkout in that thread before requesting edits. The agent uses its existing permissions. Replies attach by comment ID. Check the thread for missing or interrupted replies before sending again. VibeDiff never automatically retries a send.

### Review since the previous pass

Ask `$vibediff review changes since the last Story` or run `vibediff prepare --since SESSION --json`. Save inline progress first. Connected reviews require the original T3 environment and thread.

Each pass creates a new session. Git keeps the original base across commits. To change scope, supply source options in the same checkout. Supply stdin patches again. New `--goal` values replace the old set.

The blue gutter marks new patch lines. Large rewrites can require a whole-file review. Unchanged files retain progress and eligible explanations. Recorded runs never carry over. The reviewer must reassess each previous finding and cite the current fix to mark it **Addressed**. A file can disappear just because the comparison changed.

Discussions follow unchanged files or uniquely matching lines and surrounding context. **Notes** preserves ambiguous and pending discussions as read-only history. Check pending replies in the original Story.

## Send comments in the T3 browser

[T3 confirms writes from inline cards](https://github.com/pingdotgg/t3code/blob/v0.1.15/docs/user/html-renders.md#mcp-apps), including comments and **Save progress**. For one-click sends, save first and ask in the same conversation.

```text
$vibediff open this Story in the T3 browser
```

The [browser pane](https://github.com/pingdotgg/t3code/blob/v0.1.15/docs/user/browser.md) shares the session and saves progress automatically. **Send** and **Reply** go directly to the original thread. If you have several Stories, copy the exact request from **Source & connection**.

The skill runs `vibediff preview SESSION --json` on the harness and opens the returned `target` in T3. Keep the path private. The reader stops after two idle hours. Reopen the session to resume, or terminate the returned `pid` to stop early.

## Use another agent

[Claude Code, Pi and Codex CLI](../README.md#other-harnesses) can use the same skill. In a standalone session the agent writes the explanation itself. No T3 account, MCP server or separate reviewer is required.

For another agent that can run commands and edit files, paste this request from your repository.

```text
Run vibediff prepare --staged --json. Read the returned request and schema
files, review the numbered diff and fill in the JSON file at analysis.
Keep the snapshot, file IDs and exact test names. Replace SESSION with
the returned session ID and run vibediff finish SESSION --json.
Fix any validation errors in the same draft. Give me the resulting HTML
file path and the session ID.
```

Open the returned `file` in your browser. Notes stay local. Copy feedback into your agent’s conversation manually. Reopen with `vibediff export SESSION --open`. To review unstaged changes alongside staged changes, omit `--staged`.

## Choose the source

| Command | Comparison |
| --- | --- |
| `vibediff` | Tracked changes against HEAD |
| `vibediff --staged` | Index against HEAD |
| `vibediff --untracked -- src tests` | Tracked and non-ignored new files under selected paths |
| `vibediff --base origin/main` | Merge base through the working tree |
| `vibediff --base origin/main --head HEAD` | Committed changes since the merge base |
| `vibediff --repo /path/to/checkout -- src/page.ts` | A path relative to the Git root |
| `vibediff --patch change.diff` or `git diff \| vibediff --patch -` | UTF-8 unified patch |
| `vibediff --pr owner/repo#123` | GitHub.com PR, also accepted as a URL or a number in a checkout |

Use the same source options with `prepare` and `review`. Capture never stages files. Inspect new files before including them. GitHub reads use `gh`, check both revisions again and reconcile file and line counts. For a large or incomplete PR diff, use a checkout with scoped paths.

## Choose the reviewer and destination

| Option | Effect |
| --- | --- |
| `vibediff --open` | Show the source inventory without a model request. |
| `--model NAME` | Send the numbered patch and review request to an ephemeral [Codex CLI](https://developers.openai.com/codex/noninteractive/) task with a read-only sandbox and web search disabled. |
| `--review-thread ID` | Send the review request to a different, existing T3 thread. This starts a turn there. |
| `--connect` | Verify and pin `T3CODE_THREAD_ID` at launch for follow-up questions and grouped comments. Use inside T3 only. |

For example, `vibediff review --pr owner/repo#42 --model MODEL --connect --no-serve --json` prepares a connected Story for `vibediff_open` in T3. Omit `--no-serve` to start a private reader. When the active agent writes the review, it runs `prepare --connect --callers --json` and `finish SESSION --json` instead.

Questions include the source, snapshot, path, selected lines and up to eight previous answers in that discussion. The harness reconstructs the excerpt from its saved patch and rechecks the original thread and environment before sending. The browser cannot choose a different recipient. Nothing is posted to GitHub.

## SSH and remote T3 environments

[Install VibeDiff](../README.md#setup) where the T3 harness runs. The inline card works on the reviewing computer through T3. GitHub access and the thread connection stay on the harness. No shared filesystem or manual port forwarding is needed.

For a separate browser, install the CLI on your computer too. Copy the command from **Source & connection** and replace `HOST` with a non-interactive SSH alias.

```sh
ssh -T my-harness '~/.local/bin/vibediff doctor'
vibediff serve SESSION --ssh my-harness --open
```

OpenSSH starts `vibediff mcp` over standard input and output using your SSH config. Use the remote account and state directory that captured the review. Connected reviews need `t3` available in that login. Update each machine independently.

The local reader binds to `127.0.0.1`. Keep its random URL private. Use `--port N` for a specific port and Ctrl+C to stop. For a browser on the harness, omit `--ssh`.

## Installation and recovery

- **Migrate from Node.** For versions before 0.5, repeat [setup](../README.md#setup) once. The old updater expects a different package format. The new installer recognizes earlier VibeDiff links, keeps the MCP command at `~/.local/bin/vibediff mcp` and leaves review data alone. Restart any T3 session using a cached server.
- **Check the installation.** `vibediff doctor --json` checks the executable, links, optional tools and installed skill offline. Its `mcp` field gives the T3 command and arguments. Run `$vibediff setup` in T3 to verify registration.
- **Update.** `vibediff update --check` downloads only release metadata. `vibediff update` verifies the platform archive against GitHub’s SHA-256 digest and tests the staged executable before switching `~/.local/share/vibediff/app`. You can inspect `install.sh` in the [latest release](https://github.com/kimpers/vibediff/releases/latest).
- **Repair a draft.** Correct `review.json` against `request.md` and run `vibediff finish SESSION` again. A validation error needs no new model turn. To use a different completed draft, add `--analysis FILE`.
- **Recover a discussion.** Use **Reconnect** after a failed read or **Save progress** after a failed save. Check T3 for pending requests. Closing the reader can stop it waiting for an answer while T3 continues the turn.

## Storage and limits

- Reviews live in `$XDG_STATE_HOME/vibediff/SESSION` or `~/.local/state/vibediff/SESSION`. Remove a session directory to delete that local copy. Existing T3 turns remain.
- `vibediff export SESSION --out review.html` writes a new file. It contains the raw patch, paths, revision IDs, goals, review and recorded outputs. Treat it as source code. It excludes the destination, saved conversations and progress. Use `--embedded` for a fixed-height viewer. Browser storage holds new local notes when available. Restricted viewers can keep them only until closed.
- Patches must be UTF-8 and at most 10 MiB. Resolve conflicts first. Binary changes show metadata only. Model context limits can be smaller.
- The test index recognizes common literal declarations in JS/TS, Rust, Python, Go and other languages. For body edits it can look up the enclosing test from pinned source. A reviewer can add names the index missed. Only indexed tests support assertion links. Listing a test never implies it ran.

## Release a version

Use the Bun version pinned in `package.json` and `.tool-versions`. When changing Bun, update `@types/bun` and the matching [runtime license](https://github.com/oven-sh/bun/blob/bun-v1.5.0/LICENSE.md) under `licenses/`. From a clean release commit, run `bun install --frozen-lockfile`, `bun run test` and `bun run test:engines` with the pinned tools.

Run `bun run package`. It cross-compiles for Linux and macOS on x64 and arm64. The Mac builds use ad hoc signatures. The Intel build needs a fresh signature after bundling. On macOS the build uses `codesign`. On Linux it downloads a checksum-pinned [rcodesign](https://github.com/indygreg/apple-platform-rs/releases/tag/apple-codesign%2F0.29.0) into the temporary build directory.

Each archive contains only `vibediff` and `THIRD_PARTY_NOTICES.txt`. Inspect the archives and verify the four SHA-256 digests in the generated installer. Attach `dist/release/install.sh` and the four `dist/release/vibediff-*.tar.gz` archives to the same GitHub release tagged `vX.Y.Z`. Verify the uploaded digests, then test [public setup](../README.md#setup) and `vibediff update --check` in an empty home.
