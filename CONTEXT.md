# VibeDiff

A reviewer follows an agent's changes back to the code and asks questions where the decisions were made.

**Story**

The production reader. One chapter keeps a file’s explanations, complete patch and discussions together. A mixed file uses its highest-risk category. Its tests also appear in the global inventory.

**Session**

A private saved launch on the harness, identified separately from the snapshot. Two threads can review the same code without sharing questions or progress.

## Language

**Review artifact**

A walkthrough of one snapshot, including its explanations, original diff, test inventory, and architecture notes.

**Snapshot**

The exact pair of states being compared. A moving branch name or a PR number alone cannot identify it.

**Change**

A reviewable decision or supporting edit, tied to one or more ranges of the patch. A file can contain multiple changes.

**Critical change**

A decision that alters behavior, a contract, or how failures are handled. Its explanation covers the need, the mechanism, an alternative, and the cost of the chosen approach.

**Glue**

Wiring that carries a decision between components. Wiring that makes a new policy decision belongs with the critical changes.

**Test**

A named scenario with an assertion and a reason that assertion matters. A test's presence alone says nothing about whether it ran.

**Test utility**

Setup, fixtures, or helpers that make a scenario possible. A utility that changes what an assertion can detect merits explicit scrutiny.

**Module depth**

A judgment about the complexity hidden behind a public interface relative to what callers must learn. A thin adapter can be justified by the boundary it serves.

**Invoking thread**

The T3 conversation that started the review. It supplies the context for questions and receives all line comments and follow-ups. It can be different from the thread that wrote the patch.

**Walkthrough reviewer**

The model or T3 thread selected to explain the snapshot. Changing this selection leaves the invoking thread unchanged.

**Discussion**

A question and its replies attached to a line or range in a snapshot. The discussion belongs to the invoking thread and is distinct from a public GitHub review comment.
