# VibeDiff guide

## Run the review in the authoring conversation

Invoke the [VibeDiff skill](../skills/vibediff/SKILL.md) in T3. By default, the same agent reviews the patch in context. For a second opinion, name an existing T3 review thread or a Codex model. Only that explicit choice starts a separate generation request. Sending a question in Story is a separate action.

The skill runs these operations on the harness.

1. `vibediff prepare --connect --json` pins the caller supplied by T3, verifies it through `t3 thread show` and captures the diff. The output contains paths to a review request, a JSON Schema and a draft with the exact test identifiers.
2. The agent reads the request and fills the draft. One chapter owns the complete patch for one file. In mixed files the most consequential decision determines the category. Tests remain individually searchable across every category.
3. `vibediff finish SESSION --json` checks the digest, file coverage, critical explanations, test names and anchors, then saves a Story and a portable HTML copy. Fix validation errors in the draft and finish the same session again. Changing the code calls for a new snapshot.
4. The agent calls `vibediff_open` with the session. In the native [MCP App](https://modelcontextprotocol.io/docs/extensions/apps), the frame asks its own server for the report. The tool result shown to the model contains a compact summary. The HTML resource contains no repository data.

The active thread can also review a draft prepared without `--connect`. In that case the Story saves local notes. Use `vibediff export SESSION --out review.html` for a fresh portable copy. The `--embedded` option fits the [T3 HTML viewer](https://github.com/pingdotgg/t3code/blob/main/docs/user/html-renders.md) for an offline fallback.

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

For a browser outside T3, install the CLI on the reviewing computer as well. A checkout on that computer is unnecessary. Copy the tarball from `npm run package` to the target and run the following from its directory if installing without a source tree.

```sh
npm install --global --prefix "$HOME/.local" --ignore-scripts ./vibediff-0.1.0.tgz
export PATH="$HOME/.local/bin:$PATH"
vibediff --version
```

That installs the CLI only. For a harness installed from a tarball, link `$HOME/.local/lib/node_modules/vibediff/skills/vibediff` into your agent’s skills directory. Register the absolute Node executable (`node -p process.execPath`) as the MCP command with the expanded absolute path to `$HOME/.local/lib/node_modules/vibediff/dist/cli.mjs` and `mcp` as its two arguments. Use one installation method on each machine.

In Story, click the thread name in the header to open **Source & connection**. Copy the SSH command and replace `HOST` with the SSH alias for your harness. The command includes the session ID returned by `finish`. The longer snapshot hash identifies the content and cannot open a session. Portable HTML exports omit the session.

```sh
# On the reviewing computer, with a configured non-interactive SSH alias
vibediff serve SESSION --ssh my-harness --open
```

The local CLI runs OpenSSH in batch mode and starts `vibediff mcp` over stdio on the remote account. Use your normal SSH config for identity, port and jump host. The remote command runs under `sh` and includes `~/.local/bin` on PATH. Use the same remote user and state directory that captured the review. Connected reviews need the T3 CLI in that login. For a local browser on the harness, omit `--ssh`.

For a version-managed Node installation, prefer `npm run install:local` on the harness. Its launcher remembers the absolute Node executable. Re-run it after removing or moving that Node version. The global npm tarball installation requires Node on the non-interactive SSH PATH. To check the remote login, run `ssh -T my-harness '~/.local/bin/vibediff --version'`.

The listener binds to 127.0.0.1 with a random path and port. Use the exact printed URL and keep it private. `--port N` selects a local port. Ctrl+C closes the listener. On reconnect, refresh the page or check Notes. No remote HTTP service, public sharing URL or direct access to the remote checkout is needed.

## Storage and limits

- Session data lives under `$XDG_STATE_HOME/vibediff/SESSION` or `~/.local/state/vibediff/SESSION`. It includes the original patch, metadata, review and any conversations. Files persist across restarts. Remove a session directory when you no longer need its data. This does not remove turns already sent to T3.
- A portable copy contains the raw patch, paths, revision identifiers and review text. Local notes in an exported file use browser storage when available. Restricted viewers may keep them only until the view closes.
- The input limit is 10 MiB. A model’s context limit can be smaller. Binary changes show metadata. Resolve conflicts before capture. Use UTF-8 unified patches without inline binary data.
- Test detection recognizes common literal declarations in JS/TS, Rust, Python, Go and several other languages. For body-only changes it can look up the enclosing test from the pinned source. Generated names and custom frameworks can require manual review. Raw patches expose only their supplied context. The reader never marks tests as passed based on their presence.
- Diagrams use the reviewed module names and edges. They illustrate the reviewer’s interpretation. They do not represent recorded runtime traces. Use **Mermaid source** and the module links to check the interpretation against the code.
