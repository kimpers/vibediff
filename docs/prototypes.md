<img src="../assets/icon.svg" width="44" height="44" alt="">

# VibeDiff prototype archive

Five interactive ways to review the same agent-written change. Open [the local review](../dist/vibediff.html) in a browser. The entire prototype fits in one offline file, including fonts, code, and diagrams.

**Demo boundary** — The repository, pull request, model choices, and T3 recipients are fictional or simulated. The diff comes from the TypeScript files in [sample](../sample). Questions get local, scripted answers. Nothing contacts a provider, posts to GitHub, or edits a checkout.

## Try the review

Start in **Lab**. Change the finish order from **Fresh first** to **Old first** and compare the next read. Select **Inspect write**, drag across lines 20–23, and ask why the version check disappeared. Use **Notes** to find the discussion in another design.

| Key | Design | Review task |
| --- | --- | --- |
| 1 | [Story](../dist/vibediff.html#story) | Follow the explanation, open the call trace, and compare deep and shallow modules. |
| 2 | [Files](../dist/vibediff.html#files) | Filter the tree by path or category, inspect a split diff, and question deleted code. |
| 3 | [Map](../dist/vibediff.html#map) | Follow the asset edit across interfaces. Open the write at the end of that path. |
| 4 | [Queue](../dist/vibediff.html#queue) | Review one decision at a time. Flag the unresolved ones and revisit them from the summary. |
| 5 | [Lab](../dist/vibediff.html#lab) | Replay a missing test case, then open each existing test and its assertions. |

## Where a question goes

The T3 thread that opened the review receives every line comment and follow-up. The reviewer control independently chooses the model or thread that generates the walkthrough. The composer shows the destination. Expand **Earlier in this T3 thread** beside a reply to see its simulated context.

Try two launches of the same PR. [Image service](../dist/vibediff.html#files) starts from the implementation task. [Second opinion](../dist/vibediff.html?from=second-opinion#files) starts from an independent review request. Ask about the removed check in each. These two launch contexts have separate discussions even if you choose the same walkthrough model.

Viewed files, flags, and discussions are shared across designs and separate per source and invoking thread. The repository control switches between GitHub and working-tree samples. **Compare** saves a favorite and notes for each design. **Copy feedback** is the only handoff for those notes.

The standalone file uses browser storage where available. An embedded or restricted viewer can keep progress only for the current session. Use the same tab to switch designs. **Reset progress** in the source dialog only clears the selected source after confirmation.

Press **?** for shortcuts. Click a line, drag over the numbers, or Shift-click to extend a selection. With a line number focused, use the arrow keys and Shift to extend the range, then Enter to comment. Ctrl/⌘ + Enter submits.

## Build and verify

Use Node.js 22.18+ and npm. No web server is needed.

```sh
npm ci
npm run build
npm test
```

The test runner uses system Chromium at `/usr/bin/chromium` when present. On another machine install the Playwright browser with `npx playwright install chromium` before running the tests.

The build constructs full-context patches from [both snapshots](../sample), verifies reconstruction of both sides, renders Mermaid locally and records [two deterministic render orders](../sample/replay.ts). The tests exercise the four scenarios in the fictional PR, the independent replay and the actual bundled UI. The stale write in the sample is intentional.

See the [prototype brief and verification notes](design.md), [comparison of prior art](prior-art.md), and [glossary](../CONTEXT.md).
