<img src="assets/icon.svg" width="44" height="44" alt="">

# VibeDiff

Review agent-written changes as an interactive Story inside **T3 Code**. The thread that launched the review already knows why the work was done. Select a line or a range and ask that thread a question without losing your place in the diff.

## Start in T3

After [setup](#setup), send one of these requests in the conversation where you want questions to land.

```text
$vibediff review my local changes
$vibediff review the staged diff
$vibediff review https://github.com/Ataraxy-Labs/sem/pull/542
$vibediff compare this branch with origin/main
$vibediff review changes since the last Story
$vibediff open this Story in the T3 browser
```

The active agent captures a snapshot, writes a structured review and opens the native Story. You can explicitly choose another model or an existing T3 thread to generate the explanation. **Send to T3** always targets the original conversation. Nothing is posted to GitHub.

**One-click comments** — The inline card is the default. [T3 confirms each write from a card](https://github.com/pingdotgg/t3code/blob/v0.1.15/docs/user/html-renders.md#mcp-apps). For a longer discussion, ask for the **T3 browser** when starting a review or copy the request under **Source & connection** into the same thread. The browser pane opens the same Story. Send and Reply go straight to the invoking thread without a second prompt.

- Read the behavior change and inspect any missing test from the overview. Follow a finding to the exact old or new line.
- Expand **Intent vs. implementation** to compare agreed requirements, assumptions and unexpected scope with the implementation and its assertions.
- Check **Before** and **After** for the same input. Predictions stay separate from [recorded runs](docs/usage.md#verify-a-behavior-change). **Write regression test** prepares an editable request, ready for review.
- Use [**Explore callers**](docs/usage.md#check-intent-and-evidence) beside a changed function to see the surrounding source, likely callers, related types and dependent tests. These are name-based candidates.
- Review critical decisions with their diffs open, including the motivation, alternative and trade-off. Expand glue and test helpers as needed.
- Press **/** to search by exact test name, file or behavior. Names like `it_renders_all_items` are visible and copyable while the diff is folded. Follow them to the changed lines.
- Drag over line numbers or Shift-click for a range. Ask a question, follow up inline, then resolve the discussion. **Notes** collects conversations and flagged files.
- Choose **Add to review** across files, then **Review drafts**. One submission sends all comments to the invoking thread in a single turn. Questions and suggestions ask for discussion. **Request change** and **Write test** explicitly request local edits.
- After a fix, ask for another pass. VibeDiff highlights new lines, keeps unchanged files reviewed and shows what happened to earlier findings. Unmatched discussions stay in **Notes**.
- Use **Save progress** in the inline card to persist reviewed files, flags and resolutions before switching views. The browser saves these automatically. Press **?** for shortcuts.

## Setup

Use Node.js 22.18 or newer and npm on the machine running the harness. You need Git for local comparisons, an authenticated GitHub CLI for PRs and the T3 CLI for connected reviews. A separate model account is optional.

```sh
npm ci
npm run install:local
```

This installs the packaged CLI at `~/.local/bin/vibediff` and the [skill](skills/vibediff/SKILL.md) at `~/.agents/skills/vibediff`. Include `~/.local/bin` in PATH. The installer prints the exact Node command and arguments to register as an environment-wide **stdio** MCP server named `vibediff`. Ask your T3 agent to register that command using T3’s MCP server update tool, then start a fresh provider session if the tool list is cached.

## Remote reviews

Run the skill and MCP server on the **harness**. The T3 client on your computer renders the Story and passes actions back through the same environment. No shared filesystem or forwarded HTTP port is needed. For a separate browser, install the CLI on both machines and run the following on your computer with your SSH alias and review session.

```sh
vibediff serve SESSION --ssh my-harness --open
```

See [the guide](docs/usage.md) for distribution, connection details and recovery.

## Terminal and offline use

```sh
vibediff --open
vibediff --callers --open
vibediff --staged --out staged.html
git diff origin/main...HEAD | vibediff --patch - --open
vibediff --pr owner/repo#42 --model MODEL --open
vibediff prepare --callers --goal 'Keep existing response fields' --json
vibediff prepare --since SESSION --json
```

Without a reviewer, the CLI builds a source inventory with local notes. A model-generated explanation requires an explicit reviewer or the active agent through the skill. Portable HTML includes the source diff. It excludes the live connection and private conversations. Treat the file as sensitive source material.

## Try a small review

Run `npm run example` and open [the pagination Story](dist/example.html). The example pairs [a saved review](sample/paging.review.json) with a [local probe](sample/replay-paging.mjs) of both sides of [the patch](sample/paging.diff). With four items, the final page returns offset 4 instead of null. Follow the nearby assertions to see why the three tests miss it.

## Development

Run `npm test` for TypeScript checks, builds, isolated Git, provider and SSH scenarios, and the Chromium suite. Install OpenSSH and use system Chromium or run `npx playwright install chromium`. The tests use a loopback SSH endpoint and stand-ins for GitHub, T3 and Codex. They require no personal credentials. `npm run package` produces a local installable tarball in `dist/`. Run `npm run test:package` to install that package in a temporary home and exercise the CLI, skill and MCP App without development dependencies.

The [original five prototypes](docs/prototypes.md) remain a separate, simulated design study. See [design decisions](docs/design.md), [prior art](docs/prior-art.md) and [terminology](CONTEXT.md).
