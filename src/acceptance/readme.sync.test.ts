import { readFileSync } from 'node:fs'
import { describe, expect, test } from 'vitest'

/**
 * The README and `readme.acceptance.test.ts` cannot drift apart.
 *
 * The acceptance test runs the code of the README: each fragment sits between a `// ── README ──` and a
 * `// ── end ──` line, with the names it assumes declared above it. The section on the DOM entry is run by
 * `src/dom/readme.test.ts` instead, because it needs the page of jsdom, and is read here with the first. This test
 * reads the README and those files and checks that every code block of the README is one of those fragments, and
 * every fragment one of those blocks.
 *
 * What is compared is each side **normalized**, and nothing else is forgiven:
 * 1. `import` statements are dropped (the test imports at the top of the file). What they import is checked
 *    apart: every name a README block imports, the acceptance test imports from the same entry point, so
 *    its typecheck proves the name exists there (`@silentstatestudio/perseon/x` is `../x` in the test).
 * 2. Lines that are only a `//` comment are dropped: they are the prose of a block. A comment after code on
 *    the same line stays, and must be the same on both sides.
 * 3. Blank lines are dropped, the indentation common to the block is removed, and trailing spaces trimmed.
 * Any other difference fails: a name, a value, an argument, a line break or an indentation inside the block.
 * The README's blocks are written as Prettier formats the test.
 *
 * A README block may be split across consecutive fragments of the test, so that the test can act between
 * two of its lines; joined, they must be the block. Each fragment belongs to exactly one block.
 *
 * Only ```ts and ```js blocks are code to compare. A block that is deliberately not run (a shell command, a
 * diff, a formula) says so in an HTML comment on the line above it, `<!-- readme-sync: not-tested (why) -->`,
 * and a fenced block of any other language without that comment fails. Their number is fixed below, so a
 * new one is a decision and not an accident.
 */

const README = new URL('../../README.md', import.meta.url)
const ACCEPTANCE = new URL('./readme.acceptance.test.ts', import.meta.url)
const DOM_ACCEPTANCE = new URL('../dom/readme.test.ts', import.meta.url)

/** The blocks the README deliberately does not run. */
const NOT_TESTED = 6

const NOT_TESTED_MARK = /^<!-- readme-sync: not-tested \((.+)\) -->$/
const CODE_LANGUAGES = new Set(['ts', 'js'])
const FRAGMENT_START = /^\s*\/\/ ── README ──\s*$/
const FRAGMENT_END = /^\s*\/\/ ── end ──\s*$/
const IMPORT = /^\s*import\s+(type\s+)?\{([^}]*)\}\s+from\s+'([^']+)'/

interface Block {
    /** Line of the README (or the test) where the code starts, from 1. */
    line: number
    lines: string[]
    /** The test file the fragment is in. */
    file?: string
}

interface ReadmeBlock extends Block {
    language: string
    notTested?: string
}

const linesOf = (url: URL) => readFileSync(url, 'utf8').split(/\r?\n/)

/** Every fenced block of a Markdown file, with its language and its not-tested mark. */
const fencedBlocks = (lines: string[]): ReadmeBlock[] => {
    const blocks: ReadmeBlock[] = []
    for (let index = 0; index < lines.length; index++) {
        const open = /^```(\S*)\s*$/.exec(lines[index])
        if (!open) continue
        const close = lines.findIndex((line, at) => at > index && /^```\s*$/.test(line))
        if (close < 0) throw new Error(`README.md:${index + 1}: a code block that never closes`)
        let above = index - 1
        while (above >= 0 && lines[above].trim() === '') above--
        const mark = above >= 0 ? NOT_TESTED_MARK.exec(lines[above].trim()) : null
        blocks.push({
            line: index + 2,
            language: open[1],
            lines: lines.slice(index + 1, close),
            ...(mark ? { notTested: mark[1] } : {}),
        })
        index = close
    }
    return blocks
}

/** Every fragment of the acceptance test, between its marks. */
const fragments = (lines: string[], file: string): Block[] => {
    const found: Block[] = []
    let start: number | undefined
    lines.forEach((line, index) => {
        if (FRAGMENT_START.test(line)) {
            if (start !== undefined) throw new Error(`acceptance:${index + 1}: a README mark inside a fragment`)
            start = index
        } else if (FRAGMENT_END.test(line)) {
            if (start === undefined) throw new Error(`acceptance:${index + 1}: an end mark with no fragment open`)
            found.push({ line: start + 2, lines: lines.slice(start + 1, index), file })
            start = undefined
        }
    })
    if (start !== undefined) throw new Error(`acceptance:${start + 1}: a fragment that never ends`)
    return found
}

/** Drop the `import` statements, single-line or not. */
const withoutImports = (lines: string[]): string[] => {
    const kept: string[] = []
    let inImport = false
    for (const line of lines) {
        if (!inImport && /^\s*import\s/.test(line)) inImport = true
        if (inImport) {
            if (/\sfrom\s+'[^']+'\s*$|^\s*import\s+'[^']+'\s*$/.test(line)) inImport = false
            continue
        }
        kept.push(line)
    }
    return kept
}

/** The normalization the header describes. */
const normalize = (lines: string[]): string[] => {
    const code = withoutImports(lines)
        .map((line) => line.trimEnd())
        .filter((line) => line !== '' && !/^\s*\/\//.test(line))
    const indent = Math.min(...code.map((line) => /^ */.exec(line)![0].length))
    return code.map((line) => line.slice(indent))
}

/** The names a piece of code imports, by module and by whether it is a value or only a type. */
const importsOf = (lines: string[]): { module: string; name: string; typeOnly: boolean }[] => {
    const text = lines.join('\n').replace(/\{[^}]*\}/g, (braces) => braces.replace(/\s+/g, ' '))
    return text.split('\n').flatMap((line) => {
        const match = IMPORT.exec(line)
        if (!match) return []
        const [, allTypes, names, module] = match
        return names
            .split(',')
            .map((name) => name.trim())
            .filter((name) => name !== '')
            .map((name) => {
                const typeOnly = Boolean(allTypes) || name.startsWith('type ')
                return { module, name: name.replace(/^type\s+/, '').replace(/\s+as\s+.*$/, ''), typeOnly }
            })
    })
}

/** Where the acceptance test imports what the README imports from the package. */
const inTheTest = (module: string): string =>
    module === '@silentstatestudio/perseon'
        ? '../index'
        : module.startsWith('@silentstatestudio/perseon/')
          ? `../${module.slice('@silentstatestudio/perseon/'.length)}`
          : module

const same = (a: string[], b: string[]) => a.length === b.length && a.every((line, index) => line === b[index])

/**
 * The first run of consecutive, unused fragments that joins into `block`, as their indices; or `undefined`.
 */
const matchOf = (block: string[], pieces: string[][], used: Set<number>): number[] | undefined => {
    for (let first = 0; first < pieces.length; first++) {
        const joined: string[] = []
        for (let last = first; last < pieces.length && !used.has(last); last++) {
            joined.push(...pieces[last])
            if (!same(joined, block.slice(0, joined.length))) break
            if (joined.length === block.length) return Array.from({ length: last - first + 1 }, (_, k) => first + k)
        }
    }
    return undefined
}

/** How alike two texts are, from 0 to 1: the share of their character pairs in common (Dice). */
const likeness = (a: string, b: string) => {
    const pairs = (text: string) => Array.from({ length: Math.max(0, text.length - 1) }, (_, i) => text.slice(i, i + 2))
    const left = pairs(a)
    const right = pairs(b)
    const pool = new Map<string, number>()
    right.forEach((pair) => pool.set(pair, (pool.get(pair) ?? 0) + 1))
    let shared = 0
    for (const pair of left) {
        const count = pool.get(pair) ?? 0
        if (count > 0) {
            shared++
            pool.set(pair, count - 1)
        }
    }
    return left.length + right.length === 0 ? 1 : (2 * shared) / (left.length + right.length)
}

/** For a failure message: the fragment most like `block`, and the first line where they part. */
const nearest = (block: string[], pieces: Block[], normalized: string[][]) => {
    if (normalized.length === 0) return 'no fragment in the acceptance test'
    let best = { at: 0, score: -1 }
    normalized.forEach((piece, at) => {
        const score = likeness(piece.join('\n'), block.join('\n'))
        if (score > best.score) best = { at, score }
    })
    const piece = normalized[best.at]
    let common = 0
    while (common < Math.min(piece.length, block.length) && piece[common] === block[common]) common++
    return (
        `nearest fragment at ${pieces[best.at].file}:${pieces[best.at].line}, which parts at its line ${common + 1}:\n` +
        `  README: ${block[common] ?? '(block ends)'}\n` +
        `  test:   ${piece[common] ?? '(fragment ends)'}`
    )
}

describe('the normalization', () => {
    test('drops imports, whole-line comments, blank lines and the common indentation, and keeps the rest', () => {
        const block = [
            "    import { Perseon } from '@silentstatestudio/perseon/pixi-v8'",
            '    import {',
            '        FakeTicker,',
            "    } from '@silentstatestudio/perseon/testing'",
            '',
            '    // prose',
            '    pb.start() // a result   ',
            '    if (a) {',
            '        b()',
            '    }',
        ]
        expect(normalize(block)).toEqual(['pb.start() // a result', 'if (a) {', '    b()', '}'])
    })

    test('reads the names of an import, a type import and an inline type', () => {
        const names = importsOf([
            "import { Perseon, type PerseonPlayback } from '@silentstatestudio/perseon/pixi-v8'",
            "import type { ITicker } from '@silentstatestudio/perseon/pixi-v8'",
            'import {',
            '    FakeTicker,',
            "} from '../testing'",
        ])
        expect(names).toEqual([
            { module: '@silentstatestudio/perseon/pixi-v8', name: 'Perseon', typeOnly: false },
            { module: '@silentstatestudio/perseon/pixi-v8', name: 'PerseonPlayback', typeOnly: true },
            { module: '@silentstatestudio/perseon/pixi-v8', name: 'ITicker', typeOnly: true },
            { module: '../testing', name: 'FakeTicker', typeOnly: false },
        ])
    })
})

describe('README.md and readme.acceptance.test.ts', () => {
    const readme = fencedBlocks(linesOf(README))
    const acceptanceLines = [...linesOf(ACCEPTANCE), ...linesOf(DOM_ACCEPTANCE)]
    const pieces = [
        ...fragments(linesOf(ACCEPTANCE), 'readme.acceptance.test.ts'),
        ...fragments(linesOf(DOM_ACCEPTANCE), 'dom/readme.test.ts'),
    ]
    const normalizedPieces = pieces.map((piece) => normalize(piece.lines))
    const code = readme.filter((block) => CODE_LANGUAGES.has(block.language) && block.notTested === undefined)

    test('a block that is not code to run is marked as such, and there are as many as decided', () => {
        const unmarked = readme.filter((block) => !CODE_LANGUAGES.has(block.language) && block.notTested === undefined)
        expect(
            unmarked.map((block) => `README.md:${block.line} (${block.language || 'no language'})`),
            'mark it with <!-- readme-sync: not-tested (why) --> or make it a ts block the acceptance test runs',
        ).toEqual([])
        const notTested = readme.filter((block) => block.notTested !== undefined)
        expect(
            notTested.map((block) => `README.md:${block.line}: ${block.notTested}`),
            `the README has ${notTested.length} blocks it does not run; update NOT_TESTED if that is deliberate`,
        ).toHaveLength(NOT_TESTED)
    })

    test('every code block of the README is a fragment of the acceptance test, and every fragment a block', () => {
        expect(code.length).toBeGreaterThan(0)
        const used = new Set<number>()
        const unmatched: string[] = []
        for (const block of code) {
            const normalized = normalize(block.lines)
            const match = matchOf(normalized, normalizedPieces, used)
            if (match) match.forEach((index) => used.add(index))
            else unmatched.push(`README.md:${block.line}: ${nearest(normalized, pieces, normalizedPieces)}`)
        }
        expect(unmatched, 'a README block the acceptance test does not run as it is written').toEqual([])
        const orphans = pieces.filter((_, index) => !used.has(index))
        expect(
            orphans.map((piece) => `${piece.file}:${piece.line}`),
            'a fragment no README block has',
        ).toEqual([])
    })

    test('what a README block imports, the acceptance test imports from the same entry point', () => {
        const ofTheTest = importsOf(acceptanceLines)
        const missing = code.flatMap((block) =>
            importsOf(block.lines)
                .filter(
                    ({ module, name, typeOnly }) =>
                        !ofTheTest.some(
                            (imported) =>
                                imported.module === inTheTest(module) &&
                                imported.name === name &&
                                (typeOnly || !imported.typeOnly),
                        ),
                )
                .map(
                    ({ module, name, typeOnly }) =>
                        `README.md:${block.line}: ${typeOnly ? 'type ' : ''}${name} from '${module}'`,
                ),
        )
        expect(missing).toEqual([])
    })
})
