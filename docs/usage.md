# VibeDiff guide

## Run the review in the authoring conversation

Invoke the [VibeDiff skill](../skills/vibediff/SKILL.md) in T3. By default, the same agent reviews the patch in context. For a second opinion, name an existing T3 review thread or a Codex model. Only that explicit choice starts a separate generation request. Sending a question in Story is a separate action.

The skill runs these operations on the harness.

1. `vibediff prepare --connect --callers --json` pins the caller supplied by T3, verifies it through `t3 thread show` and captures the diff. The output contains paths to a review request, a JSON Schema and a draft with the exact test identifiers.
2. The agent reads the request and fills the draft. One chapter owns the complete patch for one file. In mixed files the most consequential decision determines the category. Tests remain individually searchable across every category.
3. `vibediff finish SESSION --json` checks the digest, file coverage, critical explanations, test names and anchors, then saves a Story and a portable HTML copy. Fix validation errors in the draft and finish the same session again. Changing the code calls for a new snapshot.
4. The agent calls `vibediff_open` with the session. In the native [MCP App](https://modelcontextprotocol.io/docs/extensions/apps), the frame asks its own server for the report. The tool result shown to the model contains a compact summary. The HTML resource contains no repository data.

**Upgrading** — Repeat [setup](../README.md#setup) once for versions before 0.3. After that use `$vibediff update` in T3 or `vibediff update` in a terminal. Finished Stories can be reopened. For unfinished drafts from before 0.2, regenerate with `prepare` or supply `scenarios`, `intent`, `followUps` and the required Critical scenarios. Grouped comments over SSH require 0.2 or later on both machines.

The active thread can also review a draft prepared without `--connect`. In that case the Story saves local notes. Use `vibediff export SESSION --out review.html` for a fresh portable copy. The `--embedded` option fits the [T3 HTML viewer](https://github.com/pingdotgg/t3code/blob/main/docs/user/html-renders.md) for an offline fallback.

### Check intent and evidence

The invoking agent summarizes the original requests and agreed constraints from its own conversation. For a terminal review, add one `--goal 'Keep the existing response format'` per requirement. These summaries become part of the review prompt and portable file. Omit private details. VibeDiff does not fetch a chat transcript. If you choose a second reviewer, it receives the summaries along with the patch.

Expand **Intent vs. implementation** to see how the reviewer assessed each request, plus assumptions and unexpected changes. Source links jump to the decision and to individual test assertions. The validator checks file IDs, line numbers and test membership. The assessment itself is a reviewer judgment.

**Explore callers** uses the function links above a diff or the branch icon on a declaration. Use `vibediff --callers --open` for the private browser reader or `vibediff serve SESSION --open` for a saved session. A raw patch or portable copy only shows candidates visible in that patch. The extra excerpts stay out of portable files and reviewer prompts.

- Git searches tracked working files, the index or the selected commit. The search can include tracked callers outside the selected diff paths. Omit `--callers` for a patch-only review.
- GitHub searches the fork’s pinned head. For a complete tree up to 48 MB with more than six eligible files and up to 24 MB of eligible source, VibeDiff tries a pinned ZIP archive up to 16 MB. It reads selected entries in memory. Otherwise, or if the archive is unavailable, it samples at most 24 pinned blobs, preferring nearby modules and tests. Files over 256 KB are excluded from these additional reads.
- The reader shows the search scope and keeps short excerpts for up to 80 changed functions and eight references of each kind per function. Matches use names. The search can miss aliases, dynamic calls and unsupported declarations, or find a different function with the same name.

### Verify a behavior change

Critical chapters show a concrete input, predicted outputs, linked assertions and any missing test. A model cannot mark a case as executed. If you have a trusted local probe, expand **Verify scenario** to get the session and scenario number. For the bundled pagination review, run this from the checkout.

```sh
vibediff verify SESSION --scenario 1 -- node sample/replay-paging.mjs
```

The CLI starts the specified executable twice in your current directory, once per side. It sends JSON on stdin containing `snapshot`, `repo`, `base`, `head`, `patch`, `side` (`old` then `new`), `scenario` and `input`. The runner must load the right source for each side and write its observed output to stdout (16 KiB maximum). The example accepts only the bundled patch and its full-page input. A runner has your normal local permissions. Never run commands from an untrusted patch or model response.

VibeDiff records output only after both invocations succeed and produce text. Reopen the Story to compare observed values with predictions. Independent scenarios can run concurrently. The default HTML is refreshed. Export again for a new standalone copy. Recorded output is included in the file, so avoid sensitive output.

### Submit a review in one turn

Choose a comment type on a selection and use **Add to review**. Drafts stay in the current view until you submit them. In **Review drafts**, edit, reclassify or remove comments across files. For a test gap, **Write regression test** fills a draft from the scenario or finding. Long outputs are excerpted in the draft. The scenario retains the full output. Review the text before submitting.

One submission sends up to 30 comments in one T3 turn with one card write. **Question** and **Suggestion** request discussion only. **Request change** asks the agent to edit the checkout. **Write test** requests only the regression test. Edit requests include the canonical checkout root for a local diff and tell the agent to check the selected code before editing. For a PR or patch, the agent needs a checkout confirmed in the original conversation. It uses its own permissions and can ask for input. Replies are matched by ID, even out of order. A partial or malformed reply is flagged for inspection in T3. VibeDiff never automatically retries a send. Offline copies allow saving or copying the notes.

### Review since the previous pass

Ask `$vibediff review changes since SESSION` in the original conversation. The **Source & connection** dialog has a copyable request. In a terminal, use `vibediff prepare --since SESSION --json` or `vibediff review --since SESSION --model MODEL --no-serve`. Use the opaque session ID, not the snapshot digest.

This creates a new session, reusing the previous source and goals. For Git, the original base stays pinned across commits, so committing a fix does not make it disappear from the review. Supply explicit source flags to start a different comparison in the same checkout. Provide the source again for stdin or older captures. A new set of `--goal` options replaces the old goals. Connected sessions require the original T3 environment and thread. Save inline progress before starting another pass. The original Story is preserved.

The new draft reuses unchanged analysis where its anchors still match. The reviewer reassesses each previous finding as **Open**, **Addressed** or **Needs verification**. Addressed requires an explanation and a current line of evidence. Execution results never carry over. Updated files reopen for review. The blue gutter marks newly introduced patch lines. Very large rewrites are marked for whole-file review. A file absent from the new comparison may have fallen outside the selected scope.

Discussions move only when the selection and neighboring context match uniquely or the file is unchanged. **Notes** keeps unmatched and pending discussions as read-only history. Check pending replies in the original Story. Private conversation text, flags and progress stay out of exports.

## Send comments in the T3 browser

The inline card opens by default. [T3 asks for approval](https://github.com/pingdotgg/t3code/blob/v0.1.15/docs/user/html-renders.md#mcp-apps) when the card calls a tool that changes state, including sending a comment, replying or saving progress.

For one-click sends, ask in the invoking thread.

```text
$vibediff review the staged diff in the T3 browser
$vibediff open this Story in the T3 browser
```

For an existing review, click the thread name in the card header and copy the request under **One-click comments in the T3 browser**. It identifies the exact session when the conversation has several reviews. Save any pending progress before switching. Unsent drafts stay in the original view.

The [built-in browser](https://github.com/pingdotgg/t3code/blob/v0.1.15/docs/user/browser.md) uses the same snapshot, saved discussions and destination. **Send to T3** and **Send reply** each start a turn immediately. Progress saves automatically. Reopen the inline card to see the latest changes from the pane.

The agent runs `vibediff preview SESSION --json` on the harness and passes the returned `target` to T3's `preview_open`. T3 handles remote browser access. This mode needs T3 browser tools and a working browser on the host. The reader runs separately on loopback and stops after two hours without a request. Keep the target path private. To resume after expiry, ask to open the same Story again. To stop early, terminate the reader process identified by the returned `pid`.

## Choose the source

| Command | Comparison |
| --- | --- |
| `vibediff` | Tracked staged and unstaged changes against HEAD |
| `vibediff --staged` | Index against HEAD |
| `vibediff --untracked -- src tests` | Tracked and non-ignored new files under the selected paths |
| `vibediff --base origin/main` | Merge base through the working tree |
| `vibediff --base origin/main --head HEAD` | Committed changes since the merge base |
| `vibediff --repo /path/to/checkout -- src/page.ts` | A path relative to that Git root |
| `vibediff --patch change.diff` or `git diff \| vibediff --patch -` | A UTF-8 unified patch |
| `vibediff --pr owner/repo#123` | A PR on GitHub.com, also accepted as a URL or a number in a checkout |

All source options also apply to `prepare` and `review`. Local capture uses [Git diff](https://git-scm.com/docs/git-diff) with external diff and text conversion disabled. It does not stage files. Check new files before including them. GitHub capture reads the [pull request](https://docs.github.com/en/rest/pulls/pulls#get-a-pull-request) and its unified diff through `gh`, checks the head and base again and reconciles file and line counts. A changed revision or incomplete response fails capture. For large PRs use a checkout and scoped paths.

## Choose the reviewer and destination

| Option | What leaves the process |
| --- | --- |
| No reviewer | No model request. PR capture still reads GitHub. |
| `--model NAME` | The numbered patch and review instructions go to an ephemeral [Codex CLI](https://developers.openai.com/codex/noninteractive/) task in a temporary directory with a read-only sandbox and web search disabled. |
| `--review-thread ID` | The same review request goes to an existing T3 thread on the harness. This creates a turn there. |
| `--connect` | VibeDiff verifies `T3CODE_THREAD_ID`. Each explicit Send starts a turn in that conversation via the [T3 CLI](https://github.com/pingdotgg/t3code/blob/main/docs/user/outside-agents.md). |

For example, `vibediff review --pr owner/repo#42 --model MODEL --connect --no-serve --json` produces a connected session for the native reader. Omit `--no-serve` to start a private browser listener. The current T3 agent uses prepare and finish instead of waiting for its own turn. Outside a T3 shell, leave off `--connect`. An existing session can be served without resupplying the original thread.

**Questions** include the selected lines, snapshot and source identity, file path, line numbers and up to eight preceding answers in the same discussion. Replies are plain text. The browser cannot choose the recipient or supply replacement code. The harness rechecks the captured thread and its environment link before sending. A thread with pending input must be handled in T3 first. The recipient runs under its existing permissions. The prompt asks it to explain the change without editing files. T3 may request approval for app writes.

**Recover a generated review.** A completed reviewer response is saved to `review.json` before validation. If it misses a test or points to an invalid line, the CLI prints the draft location and the finish command. Correct the draft against the saved `request.md` and run `vibediff finish SESSION`. This consumes no additional model turn.

**Recover a discussion.** Use Notes to return to a question. A failed read leaves **Reconnect** visible. A failed progress save can be retried with **Save progress** even after dismissing the warning. If a turn is interrupted, check the invoking thread before sending again. Closing VibeDiff can stop it waiting for a reply that T3 has already started. Reloading a review never replays a turn. The native view needs an active provider session supporting MCP Apps. If the app is unavailable, use a connected browser session or export a portable copy.

## SSH and remote T3 environments

Install the CLI, skill and MCP server in the environment that runs T3. In the normal T3 UI, the frame gets its HTML and review data over T3. There is no browser request to the harness’s localhost. The credentialed GitHub reads and the thread connection remain on the harness.

For a browser outside T3, run the same [installer](../README.md#setup) on the reviewing computer as well. That computer only needs the CLI to open a remote review. Each installation updates independently.

```sh
curl -fsSL https://github.com/kimpers/vibediff/releases/latest/download/install.mjs | node
"$HOME/.local/bin/vibediff" doctor
```

In Story, click the thread name in the header to open **Source & connection**. Copy the SSH command and replace `HOST` with the SSH alias for your harness. The command includes the session ID returned by `finish`. The longer snapshot hash identifies the content and cannot open a session. Portable HTML exports omit the session.

```sh
# On the reviewing computer, with a configured non-interactive SSH alias
vibediff serve SESSION --ssh my-harness --open
```

The local CLI runs OpenSSH in batch mode and starts `vibediff mcp` over stdio on the remote account. Use your normal SSH config for identity, port and jump host. The remote command runs under `sh` and includes `~/.local/bin` on PATH. Use the same remote user and state directory that captured the review. Connected reviews need the T3 CLI in that login. For a local browser on the harness, omit `--ssh`.

The launcher remembers the absolute Node executable, including when a version manager supplies it. If you remove or move that executable, repeat the installer with the new Node version. Check the remote login with `ssh -T my-harness '~/.local/bin/vibediff doctor'`.

The listener binds to 127.0.0.1 with a random path and port. Use the exact printed URL and keep it private. `--port N` selects a local port. Ctrl+C closes the listener. On reconnect, refresh the page or check Notes. No remote HTTP service, public sharing URL or direct access to the remote checkout is needed.

## Installation and recovery

The installer and updater fetch the latest stable GitHub release. They verify the archive’s SHA-256 digest against GitHub’s release metadata and test the staged CLI before replacing the installed package in `~/.local/share/vibediff`. The launcher and skill keep the same paths. A checksum or startup failure leaves the previous package in place. If the installer reports an unrelated command or skill, inspect that path before moving anything.

- `vibediff update --check` reads release metadata without downloading the archive. Normal reviews never check for updates.
- `vibediff doctor --json` checks the local package, launcher and skill without network access. The `mcp` field supplies the command and arguments to T3. Registration is verified separately by `$vibediff setup`.
- To inspect the installer before running it, download `install.mjs` from the [latest release](https://github.com/kimpers/vibediff/releases/latest), read it and run `node install.mjs`. Rerun setup in T3 after a manual install. If an existing session still has the previous tool list, open a fresh session.

## Release a version

From a clean checkout of the intended release commit, check the version in `package.json` and its lockfile. Run `npm ci`, `npm test` and `npm run test:package`. Inspect the archive and the installer before publishing. Attach `dist/install.mjs` and `dist/vibediff-X.Y.Z.tgz` together to a stable GitHub release tagged `vX.Y.Z` at that commit. Verify both asset digests and test the [public setup command](../README.md#setup) in an empty home directory.

## Storage and limits

- Session data lives under `$XDG_STATE_HOME/vibediff/SESSION` or `~/.local/state/vibediff/SESSION`. It includes the original patch, metadata, review and any conversations. Files persist across restarts. Remove a session directory when you no longer need its data. This does not remove turns already sent to T3.
- A portable copy contains the raw patch, paths, revision identifiers and review text. Local notes in an exported file use browser storage when available. Restricted viewers may keep them only until the view closes.
- The input limit is 10 MiB. A model’s context limit can be smaller. Binary changes show metadata. Resolve conflicts before capture. Use UTF-8 unified patches without inline binary data.
- Test detection recognizes common literal declarations in JS/TS, Rust, Python, Go and several other languages. For body-only changes it can look up the enclosing test from the pinned source. Generated names and custom frameworks can require manual review. Raw patches expose only their supplied context. The reader never marks tests as passed based on their presence.
- Diagrams use the reviewed module names and edges. They illustrate the reviewer’s interpretation. They do not represent recorded runtime traces. Use **Mermaid source** and the module links to check the interpretation against the code.
