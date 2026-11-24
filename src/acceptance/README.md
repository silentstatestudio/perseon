# Acceptance tests

Complete usage scenarios of the public API, from start to finish: what a game or a tool
would actually do with the engine, written the way a host would write it. Each scenario
builds an animation config, plays it on a stage that drives the engine with a fake ticker,
and checks what the renderer would show frame by frame. Nothing here reaches into
internals.

## Layout

- `En.acceptance.test.ts`: one numbered scenario per file (`E1`, `E2`, …). The header
  comment of each file says what the scenario is and what it pins down. The numbering has
  gaps; the numbers are stable identifiers and are not reused.
- `support.ts`: what the scenarios share: helpers that declare the local parameters an
  artist would name (`continuous`, `linkTo`) and that read the particles of a trace
  (`lastIdOf`, `bornAfter`).
- `readme.acceptance.test.ts`: runs the code of the package `README.md`. Each test holds
  one fragment of the README between `── README ──` and `── end ──` comments, with the
  names it assumes declared above it.
- `readme.sync.test.ts`: checks that every code block of the README is, line by line, one
  of those fragments, and the other way round, so the README cannot drift from the code
  that runs it.

## Rules

- Configs and traces come from `../characterization/fixtures` and `../characterization/harness`.
- A scenario that has to change to stay green is a change of behavior of the public API:
  it needs to be deliberate and visible in the diff.
