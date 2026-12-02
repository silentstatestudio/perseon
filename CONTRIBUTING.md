# Contributing to Perseon Engine

Thank you for taking the time to help. This document explains how this repository
works, what is in scope and under which terms contributions are accepted.

## How this repository works

Perseon Engine is developed in a private repository. This repository is a mirror
of it, synchronized from it. Issues and pull requests are welcome.

A pull request is not merged with the merge button. If it is accepted, the change
is applied in the private repository and reaches this repository in the next
synchronization, credited to you. The pull request is then closed with a note
saying so.

## Scope

This repository holds Perseon Engine, the `@silentstatestudio/perseon` package,
and nothing else.

- Problems with Perseon Particle Studio, the editor, are not handled here. See
  <https://perseon.dev/support/>.
- Questions about how to use the engine: start with the documentation at
  <https://perseon.dev>, and write to <contact@silentstatestudio.com> if it does
  not answer them.

## Reporting a bug

Open an issue with the bug report form. Give the version of Perseon, the version
of PixiJS or Phaser (or say that you use the plain WebGL entry, the DOM entry or neither), your
browser or environment, and the smallest config or code that reproduces the
problem. A reproduction that can be pasted and run is worth more than a long
description.

To report a security problem, do not open an issue: see [SECURITY.md](SECURITY.md).

## Proposing a change

Open an issue before a pull request that is not trivial, so that the idea can be
discussed before anyone spends time on it. A typo or a one-line fix does not need
one.

A change to the format of the config or to the public API is always discussed in an
issue first.

The engine never alters a library it runs on (PixiJS, Phaser, the browser): it does not
patch it, rewrite its tables or prototypes, replace one of its inner mechanisms or fix
its bugs from outside. Using the library the way it expects is fine, even when the
effect reaches the whole game (registering PixiJS's advanced blend modes, publishing a
texture in its cache), and so is anything the engine does to what it creates itself: an
instance it builds, or a class of its own that extends one of theirs. A problem that
comes from one of those libraries is documented as a known limit, not worked around.

## Working on the code

You need Node.js 22 or later and [pnpm](https://pnpm.io). That is for working on
the code: the published package runs on Node.js 18 or later.

```sh
pnpm install
pnpm build
pnpm test
pnpm test:dist
pnpm typecheck
pnpm lint
pnpm format:check
pnpm test:consumer
```

`pnpm test:dist` checks the built package, so it runs after `pnpm build`.

`pnpm test` runs the suite in several Vitest projects, so that each adapter is tested against
the renderer versions it supports: PixiJS 6, 7 and 8, and Phaser 3 and 4. `pnpm typecheck` and
`pnpm test:consumer` cover each of them too. To run one project:
`pnpm exec vitest run --project phaser-v3`.

The WebGL adapter in `src/webgl/` has no renderer library to test against: its tests run in
the default project, on a double of WebGL that stands in for the context, the canvas and the
animation frames (`src/webgl/webglTestSupport.ts`). That checks what the adapter sends to the
GPU, not how it looks, so a change to what it draws should also be tried in a browser with a GPU.

The DOM adapter in `src/dom/` runs in its own project, `dom`, on jsdom: it builds elements and writes
their inline styles, which jsdom handles, and `src/dom/domTestSupport.ts` stands in for what jsdom lacks
(layout, image decoding, `fetch`, `CSS.supports`). That checks what is written on each element, not how the
browser paints it or how fast, so a change to what it writes should also be tried in a browser. To run it:
`pnpm exec vitest run --project dom`.

Every pull request runs these same commands in CI. The tests that measure memory
allocations are only enforced on Node.js 26 and are skipped on other versions.

A few conventions:

- Everything the package exports has a TSDoc comment.
- The JSON Schema (`schema/`) and the field reference of the agent skill
  (`skills/perseon/references/format.md`) are generated from the types and their comments. After
  changing either, run `pnpm exec vitest run src/schema -u` and commit the result; a test fails
  when they differ.
- Comments, test titles and documents are in English and explain themselves: no
  references to things a reader of this repository cannot see. A test checks it.
- The characterization tests keep their case ids (`D01`, `H03`…) and the acceptance
  tests their scenario numbers; the README of each folder explains them.
- Tests in `src/characterization/` are not changed to make a check pass. If a change seems to need it, say so in the issue.
- Keep a pull request to one change, with its tests.

## Forks and the license

The license in [LICENSE.md](LICENSE.md) lets you fork, clone, modify and redistribute
Perseon Engine. Its main limit is that you may not offer others a product that
competes with Perseon Engine. You must also keep the license and its `Required
Notice` line with every copy you pass on. Read the license itself: it is short, and
it is what counts.

The license grants no rights to the Perseon name or logo. A modified version must
not be presented as the official Perseon Engine.

## Contribution terms

Perseon Engine is distributed under a single license ([LICENSE.md](LICENSE.md)), and
its copyright has a single holder. To keep it that way, by submitting a contribution (a
pull request or a patch) you agree to the following. "Silent State Studio" means
the person who trades under that name and is the copyright holder named in the
`Required Notice` line of LICENSE.md, and that person's successors and assignees.

1. **It is yours to give.** You wrote the contribution, or you have the right to
   submit it under these terms. It contains nothing covered by terms that
   conflict with them. If your employer has rights over what you write, you have
   its permission.
2. **Assignment.** You assign to Silent State Studio all right, title and
   interest in the contribution, including its copyright, for the whole world
   and the full term of protection, to the fullest extent the law allows.
3. **License where assignment is not possible.** To the extent the law does not
   allow that assignment, you grant Silent State Studio a perpetual, worldwide,
   irrevocable, royalty-free, transferable and sublicensable license to use,
   reproduce, modify, publish, distribute and relicense the contribution under
   any terms, including proprietary ones, and you agree not to assert against
   Silent State Studio or its licensees any right you keep over it.
4. **No obligation and no payment.** Silent State Studio may accept, change or
   decline a contribution, and owes no compensation for it. An accepted
   contribution is credited to you.
5. **As is.** Apart from what you state in point 1, you provide the contribution
   without warranty of any kind.

Code is contributed through a pull request, where these terms are accepted. Code
pasted in an issue is read as part of the report and is not incorporated.

Your name and the email address of your commits become public, for good, in the
history of this repository, as the credit of your contribution. A GitHub
`noreply` address is fine.

If you do not agree with these terms, please do not submit a contribution. You
can still report the problem in an issue, describing it in words.
