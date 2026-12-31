# VibeDiff design decisions

## Production Story

The reviewer chose **Story** after trying the [five prototypes](prototypes.md). The main job is to notice a subtle behavior change that the tests miss. The [pagination example](../sample/paging.review.json) pairs the suspect comparison with a concrete counterexample and the exact names of the nearby tests. Search and copy use the source spelling, including underscores.

- **Snapshot and review.** The CLI owns the Git or GitHub patch and the test inventory. A reviewer can explain a line or call out a missing test. Only the captured patch supplies the code shown at that line. The validator requires coverage of every file and every indexed test. Semantic judgments still need human review.
- **One chapter per file.** The chapter keeps related explanations, tests and the full diff together. A mixed file with a consequential change starts expanded. An explanation can distinguish several decisions within that file. The test index spans all chapters.
- **One destination per launch.** The harness stores a private session with the invoking T3 thread. Choosing a second reviewer leaves the destination unchanged. The reader submits a question and a range. The session recovers the code from the original rows and records the answer against the same discussion.
- **One reader across environments.** The native MCP App and the browser share navigation, diff rendering and discussions. The host handles T3 access. OpenSSH carries the same operations for a browser on another computer. A portable copy leaves the recipient and discussion history behind.

See the [operating guide](usage.md) for setup, limits and recovery. The record below describes the earlier design study.

## Prototype brief

## Decision surface

**Confirmed** — Five interactive local web prototypes will use the same realistic review. GitHub, models, and T3 will be simulated. Selection, discussion, and progress are real local interactions. Nothing is published. The user will choose a direction after trying them.

**Confirmed** — Comments and follow-ups go to the T3 thread that launched the review. A reviewer can request a walkthrough from another model or thread and still ask the invoking thread for the context it already has.

**Observed** — The initial project contained the project name, a README and a V icon. It had no clients, schemas, tests, language configuration or rendering code. See the [source review](prior-art.md) and [glossary](../CONTEXT.md).

| Unknowns | What matters here | How to resolve it |
| --- | --- | --- |
| Known knowns | Each critical decision needs its complete diff, rationale and trade-off. Each test needs a name and motivation. Glue and helpers need concise explanations and an expansion control. | Exercise the same cases in all five designs. |
| Known unknowns | Whether to read real repositories or contact a provider. Which review failure matters most. | The user chose a local simulation and prioritized catching subtle behavior changes missed by tests. |
| Unknown knowns | How much guidance, density, sequence, and spatial context make review faster or more trustworthy. | Compare a continuous read, file workbench, map, decision queue, and scenario view. Keep the underlying evidence fixed. |
| Unknown unknowns | A hidden policy change in wiring, a stale line after a push, dynamic dispatch missed by analysis, or a missing test mistaken for passing coverage. | Keep a recoverable patch, name the snapshot and recipient, and distinguish test assertions from untested claims. |

## Blindspot pass

| Risk | Evidence and impact | Cheap check | Owner |
| --- | --- | --- | --- |
| High | A generated explanation can omit the one line that changes behavior. [Fowlcon](https://github.com/block/fowlcon) accounts for patch hunks. | Compare displayed changes with a real patch. Fold only supporting material. | Prototype |
| High | Replies can point at a different edit if a branch moves. [Hunk](https://github.com/modem-dev/hunk/blob/main/packages/hunk/src/core/review/noteReanchoring.ts) requires matching landmarks. | Anchor a deleted line, navigate away, then return to the same range. Isolate each source snapshot. | Prototype |
| High | A live question can disclose code or steer a busy agent. [T3 access](https://github.com/pingdotgg/t3code/blob/main/docs/user/outside-agents.md) depends on the host grant. | Show the intended recipient before sending. Keep all demonstration data local. | User before live integration |
| Medium | A static path or relevant test does not prove runtime behavior. [sem](https://github.com/Ataraxy-Labs/sem/blob/main/crates/sem-cli/src/commands/certify.rs) documents limits. | Include a missing case, label the path's provenance, and exercise the sample independently. | Prototype |

## Scope and verification

1. Reuse the project identity, real patch data, syntax highlighting, and Mermaid rendering. Use one shared review state so presenting a change five ways cannot alter its content. Keep the five navigation models independent.
2. Give the reviewer a way to switch source and walkthrough generator, inspect every category, see the architecture and its boundaries, select lines, ask the invoking thread a question, follow up, resolve, and revisit.
3. Exercise realistic tasks in a local browser at narrow and wide widths, including keyboard input, inline range comments, persistence, and progress. Check the portable HTML separately from the development source.
4. Record assumptions, surprises, test results, and a short comparison checklist. A local presentation detail can change after inspection. A live connection, publication, or commitment to a production architecture requires a new decision.

The prototype phase deferred storage, provider transport and moving PRs to the production design.

## Implementation notes

**Decision** — Use one offline artifact with five entry points. The layouts own different review tasks. The patch, progress, and selection logic stay together so a question about a deleted line means the same thing in every layout. The project had no review code to reuse. Preact handles view state, jsdiff builds the full patch, Prism highlights the fixed source, and beautiful-mermaid renders the fixed diagrams at build time. No build tools or external assets are needed at viewing time.

**Decision** — Capture the simulated invoking thread once on launch. The default launch has the context of the implementation. The alternate launch uses the context of a separate review request. Only these two fictional contexts are available. The composer, replies, review notes, and copied text all use the same destination. The thread and snapshot identify the saved session, with separate progress for the local and GitHub sources. A live integration would need trusted launch metadata from T3. The sample URL parameter only selects a fixed local example.

**Observed in the sample** — The six changed files contain 101 additions and 12 deletions. The original cache records an asset version before rendering and compares it before writing. The proposed coordinator checks ownership when removing a pending promise. That check protects a different map. The new image write is unconditional. See [the old guard](../sample/base/src/thumbnail-cache.ts), [the new write](../sample/head/src/thumbnail-cache.ts), and [the cleanup check](../sample/head/src/single-flight.ts).

**Observed in local runs** — The [four submitted tests](../sample/head/test/thumbnails.test.ts) pass. The last one completes old work first and checks what the fresh caller received. [A separate replay](../sample/replay.ts) makes a third read after both jobs settle.

| Finish order after the edit | Original next read | Proposed next read |
| --- | --- | --- |
| Old A, then fresh B | White, fresh | White, fresh |
| Fresh B, then old A | White, fresh | Orange, stale |

The exact test displayed under **Proposed regression test** passed against the original service and failed against the new one with `'orange' !== 'white'`. This is a deliberately constructed example. It demonstrates how a passing test suite can miss a change in behavior.

**Inferred** — The clearest repair in the example would be to keep the version check on the image write while sharing pending promises. The prototype leaves the regression intact to give reviewers a concrete decision.

**Changes during verification** — The phone graph uses a vertical layout after the horizontal version clipped the final module. Split view keeps a selection on the chosen side, even across replacements. This applies to the highlighted code, the question, and the exported note. Shift–Arrow extends a keyboard range and Enter opens its composer. The embedded viewer blocked native form submission, so the send button now calls the local discussion action directly. With clipboard access blocked, the viewer offers the text for manual copying.

**Observed in a restricted browser frame** — With only scripts enabled, I asked why the version check disappeared, expanded the earlier T3 task, and replied from a 344-pixel-wide view. The exported notes contained the selected lines, question, and both replies from the invoking thread. The browser made zero HTTP requests. The standalone and embedded builds each include three fonts, both diagrams, the patch, and their own script.

**Observed in the final local run** — `npm test` type-checked the project, built both HTML files, and passed all five Node tests and eleven Chromium tests. The [browser scenarios](../tests/review.spec.ts) reconstruct both sides of every file, exercise the five designs, verify separate launches and sources, and cover mouse, keyboard, touch and sandbox behavior. The four submitted tests and [independent replay](../tests/sample.test.mjs) make up the five Node tests. The proposed regression test above was run separately.

**Unverified** — No provider has classified an arbitrary patch. The scripts have no knowledge of other repositories or conversations. The model and T3 choices demonstrate walkthrough generation. This prototype does not measure real review quality, sync across devices, or carry comments across edits. Browsers without local storage keep only the open session.

## Comparing the designs

**Inferred** — Start with **Lab** for the stated priority. It shows how changing a single condition reverses the result. Then use **Files** to challenge the explanation against the exact deleted code. These are design judgments, with no user performance data yet.

| Design | How to investigate the stale read | What to watch for |
| --- | --- | --- |
| Story | Read the call trace, follow the link to the removed check, then open the last test. | A convincing narrative can make it tempting to accept the conclusion without checking the assertion. |
| Files | Compare the old guard and the new write in split view. Select the removed lines to question the reviewer. | The reason the last test passes spans two files. The reader has to connect them. |
| Map | Trace **Asset edit** from the service into the cache and the coordinator. Inspect which state each owns. | The map explains ownership. Open the replay to see which job completes last. |
| Queue | Flag the write, review the test question next, then return to both from the summary. | A reviewed decision can still have an unresolved discussion. Check the counts separately. |
| Lab | Switch finish order, compare the third read, and inspect the existing assertions alongside the missing case. | This sample has an executable replay. A real walkthrough would need to say when a proposed scenario has never been run. |

All five share the same finding. The useful comparison is whether you can independently explain and verify it in each view. Repeating this patch cannot measure how quickly a new reviewer would discover the bug.

## Comparison checklist

- Can you find the deleted guard and the write it protected without trusting the headline?
- Can you tell why the promise cleanup is correct even when the cache read is wrong?
- Which design makes it easiest to distinguish a passing test from an untested ordering?
- Can you expand a helper, comment on a range, switch designs, and get back to that exact discussion?
- Does changing the walkthrough reviewer leave the destination visible and unchanged when you reply?
- Use **Compare** to record the preferred design and any specific interaction worth keeping from another one.
