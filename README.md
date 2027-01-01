# <img src="assets/icon.svg" width="32" height="32" alt=""> VibeDiff

Turn a local diff or GitHub pull request into an interactive code review. **Story** opens inline in T3 Code, explains what changed and shows which tests cover it. Select lines to ask a question in the thread that launched the review.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/story-t3-dark.png">
  <img src="assets/story-t3.png" alt="VibeDiff inline in T3 Code. The same four-item example returns next 4 instead of null. The review links the missing full-page test to the highlighted comparison on line 6.">
</picture>

**The missed case is a full last page.** With four items and a page size of two, the new `>=` check returns `next: 4` instead of `null`. A client following that cursor makes an extra request. All three tests miss it. [Run this example locally](#try-the-example).

## Setup

Paste this into a T3 thread in each environment where you run agents.

```text
Install the latest VibeDiff release for all my T3 projects using https://github.com/kimpers/vibediff#setup
```

**For the T3 agent**, run the installer below on the harness, then `"$HOME/.local/bin/vibediff" doctor --json`. Follow [Setup and updates](skills/vibediff/SKILL.md#setup-and-updates) in the installed `~/.agents/skills/vibediff/SKILL.md` to register and verify the environment-wide MCP server.

**From a terminal** on macOS or Linux with Node.js 22.18+, curl and tar, run the same installer.

```sh
curl -fsSL https://github.com/kimpers/vibediff/releases/latest/download/install.mjs | node
```

The [installer](scripts/install-local.mjs) verifies the release and installs the CLI and skill. Starting in 0.4 it also installs [sem and diffr](docs/usage.md#semantic-and-structural-diffs) on the harness. Put `~/.local/bin` on your `PATH`. To enable inline reviews after a terminal install, send `$vibediff setup` in T3. Local reviews use Git. PRs require an authenticated `gh` CLI.

Update with `$vibediff update` in T3 or `vibediff update` in a terminal. When upgrading from 0.3, run `vibediff engines --install` once after the update. For earlier versions, repeat setup. Saved reviews stay in place.

## Start in T3

Ask in the conversation that should receive your comments.

```text
$vibediff review my local changes
$vibediff review https://github.com/Ataraxy-Labs/sem/pull/542
$vibediff compare this branch with origin/main
$vibediff review changes since the last Story
```

- **Start with the risk.** Critical diffs open beside the rationale, alternatives and trade-offs. Expand wiring and test helpers when you need the details.
- **Follow a change.** Jump from a renamed function to its edited lines. [sem](https://github.com/Ataraxy-Labs/sem) traces static callers and paths from tests. [diffr](https://dev.fast/blog/diffr/) highlights changed tokens and lets you fold code blocks. Git line numbers stay fixed.
- **Check the evidence.** Compare predictions with [recorded runs](docs/usage.md#verify-a-behavior-change), explore callers or press `/` to find a test by its exact name, such as `it_renders_all_items`.
- **Ask on the diff.** Drag over line numbers or Shift-click a range. Send a question or [group comments into one turn](docs/usage.md#submit-a-review-in-one-turn). Replies appear inline. Comments go to the invoking thread, even if a different reviewer wrote the Story. Nothing posts to GitHub.

T3 asks for confirmation on inline writes. For one-click comments, ask `$vibediff open this Story in the T3 browser`. **Save progress** before switching. Both views work with [remote harnesses over SSH](docs/usage.md#ssh-and-remote-t3-environments).

## Other harnesses

Outside T3, the agent in your current conversation writes the review and returns a standalone HTML file. Open it in your browser to explore diffs, search tests and save notes. Copy questions back into the conversation for a reply. Automatic replies require a connected T3 review.

After [terminal setup](#setup), start a new session in your repository.

| Harness | Skill setup | Ask the agent |
| --- | --- | --- |
| [Claude Code](https://code.claude.com/docs/en/skills) | Link the skill once with the commands below | `/vibediff review my staged changes as local HTML` |
| [Pi](https://github.com/earendil-works/pi/blob/main/packages/coding-agent/docs/skills.md) | Reads `~/.agents/skills` | `/skill:vibediff review my staged changes as local HTML` |
| [Codex CLI](https://developers.openai.com/codex/skills/) | Reads `~/.agents/skills` | `$vibediff review my staged changes as local HTML` |

For Claude Code, link the installed skill so updates carry through.

```sh
mkdir -p "$HOME/.claude/skills"
ln -s "$HOME/.agents/skills/vibediff" "$HOME/.claude/skills/"
```

Any agent with shell and file access can use [the same two commands](docs/usage.md#use-another-agent). From a terminal, `vibediff --open` gives you the diff and test inventory without a model. To generate an explanation with Codex CLI, use `vibediff review --model MODEL --open`.

## Try the example

From a checkout, run `npm ci` and `npm run example`. Open `dist/example.html` and follow **A full final page** to line 6. The example uses a [saved review](sample/paging.review.json) and [runs both sides](sample/replay-paging.mjs) of the [pagination patch](sample/paging.diff) locally. It needs no model or T3 account.

## Development

After `npm ci`, install OpenSSH and Chromium (or run `npx playwright install chromium`). Run `npm test` for type checks, builds, isolated integration tests and browser tests. GitHub, T3 and Codex use local stand-ins. Run `npm run test:package` to check the installer and upgrades in temporary homes. `npm run install:local` installs your checkout.

To exercise both real analysis tools in an inline T3 fixture, run `node dist/cli.mjs engines --install` after building, then `npm run test:engines`.

For a quick edit loop with Bun 1.5, use `bun check --no-script` and, after building, `bun test ./tests/*.test.mjs`. Rebuild when changing the CLI or reader. The installer and distributed CLI use Node. Both Story views are bundled once at build time.

See the [guide](docs/usage.md) for sources, reviewer options, remote access, privacy and recovery.
