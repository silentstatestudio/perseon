import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'
import { describeDist, distPath as dist, expectedLicenseNotice } from './distSupport'

/*
 * The package ships its JavaScript unminified and its `.d.ts` with the comments, so what the source
 * comments say reaches the person who installs it. A comment that cites a document, a decision or a task
 * of the project's own planning, or that is written in Spanish, means nothing to that reader: it has to
 * stand on its own, in English.
 *
 * Reads the COMMENTS of every built file (never its strings or its code) and the package's `README.md`
 * and `CHANGELOG.md`. Reads `dist`, so it runs only under `pnpm test:dist`.
 */

/**
 * A name this file must be able to look for without containing it: the source of the package is
 * itself checked for these names, this file included.
 */
const named = (...parts: string[]): string => parts.join('-')

/** References to the project's internal documents and plans, and the accented characters of Spanish. */
const DOCUMENT_PATTERNS: readonly RegExp[] = [
    new RegExp(named('01', 'design')),
    /00-inventory/,
    /04-smoke/,
    /§/,
    /\bdecisions? \d/i,
    /\b(?:RT|ED|REL|LIB|CORR|GPU|ARN|FUT|RK)-\d/,
    /\bR\d-G\d/,
    /\bDX\d/,
    /\bQM\d/,
]

/** The characters Spanish adds to English; no English comment of the package has one. */
const SPANISH_CHARACTERS = /[áéíóúñ¿¡«»]/

/**
 * Short codes (a letter and a number) that named a point of a plan or a scenario of the project's own tests. A generic
 * pattern would flag a formula or a variable, so each code that was found in a built comment is listed here
 * (`E2`, `D24`, `M5`...). A new one means a new internal reference; if it is something legitimate, it goes
 * in the list on purpose, with the reason.
 */
const SHORT_CODES: readonly string[] = ['D22', 'D23', 'D24', 'E1', 'E2', 'E4', 'E9', 'E20', 'E27', 'G2', 'M5', 'N1']

const SHORT_CODE_PATTERN = new RegExp(`\\b(?:${SHORT_CODES.join('|')})\\b`)

/** A code of a plan or a task: capital letters, a hyphen and a number (`E-56`, `LIB-14`). */
const HYPHEN_CODE_PATTERN = /\b[A-Z]{1,4}-\d+\b/g

/** Codes of that shape that are not the project's own: standards and encodings a comment may name. */
const STANDARD_CODES: ReadonlySet<string> = new Set(['ES-2022', 'UTF-8', 'UTF-16', 'ISO-8601'])

/**
 * The comment as one line of text: a reference split over two lines of a block (`decision\n * 51`) or of
 * a run of `//` comments is still one reference.
 */
const flatten = (comment: string): string => comment.replace(/\s*\n\s*(?:\*|\/\/)?\s*/g, ' ')

/** Every `.js`, `.cjs`, `.d.ts` and `.d.cts` under `dist`, relative to it. */
const builtFiles = (directory = ''): string[] =>
    readdirSync(dist(directory), { withFileTypes: true }).flatMap((entry) => {
        const relative = directory === '' ? entry.name : `${directory}/${entry.name}`
        if (entry.isDirectory()) return builtFiles(relative)
        return /\.(?:js|cjs|d\.ts|d\.cts)$/.test(entry.name) ? [relative] : []
    })

/**
 * The text of every comment in `source`. It walks the tokens of a parsed file and takes the trivia that
 * leads and trails each one, so a `//` or a `/*` inside a string, a template or a regular expression is never taken
 * for a comment.
 */
const commentsOf = (fileName: string, source: string): string[] => {
    const file = ts.createSourceFile(fileName, source, ts.ScriptTarget.ES2022, false)
    const starts = new Set<number>()
    const comments: string[] = []
    const visit = (node: ts.Node): void => {
        const children = node.getChildren(file)
        if (children.length === 0) {
            // The trivia a token owns: what leads it and, on the same line, what trails it.
            const ranges = [
                ...(ts.getLeadingCommentRanges(source, node.pos) ?? []),
                ...(ts.getTrailingCommentRanges(source, node.end) ?? []),
            ]
            for (const range of ranges) {
                if (starts.has(range.pos)) continue
                starts.add(range.pos)
                comments.push(source.slice(range.pos, range.end))
            }
            return
        }
        children.forEach(visit)
    }
    visit(file)
    return comments
}

/** The comments that carry something a reader of the package cannot follow, each with what it carries. */
const offenders = (comments: readonly string[], checkSpanish: boolean): string[] =>
    comments.flatMap((raw) => {
        const comment = flatten(raw)
        const patterns = [...DOCUMENT_PATTERNS, SHORT_CODE_PATTERN]
        if (checkSpanish) patterns.push(SPANISH_CHARACTERS)
        const hits = patterns.flatMap((pattern) => {
            const found = comment.match(new RegExp(pattern.source, pattern.flags.replace('g', '') + 'g'))
            return found ?? []
        })
        hits.push(...(comment.match(HYPHEN_CODE_PATTERN) ?? []).filter((code) => !STANDARD_CODES.has(code)))
        return hits.length === 0 ? [] : [`${JSON.stringify(hits)} in ${JSON.stringify(comment.slice(0, 160))}`]
    })

/**
 * The one comment the build adds to every file: the license notice, whose holder's name carries accents.
 * Only a comment identical to the expected notice is left out, so a similar one is still checked.
 */
const exceptNotice = (comments: readonly string[], notice: string): string[] =>
    comments.filter((comment) => comment !== notice)

describe('commentsOf', () => {
    it('takes the comments and leaves the strings that look like them', () => {
        const source = [
            '// line one',
            "const a = '// not a comment'",
            'const b = `/* not either */`',
            'const c = /\\/\\/x/',
            '/** block */',
            'export const d = 1 // trailing',
            '',
        ].join('\n')
        expect(commentsOf('probe.js', source)).toEqual(['// line one', '/** block */', '// trailing'])
    })

    it('finds a comment at the end of the file and in a declaration file', () => {
        expect(commentsOf('probe.d.ts', 'export declare const a: number\n// the end\n')).toEqual(['// the end'])
        expect(commentsOf('probe.d.ts', '/** Doc. */\nexport declare const a: number\n')).toEqual(['/** Doc. */'])
    })

    it('flags what a reader of the package cannot follow', () => {
        expect(offenders([`// see ${named('01', 'design')} §5.5, decision 12`], true)).toHaveLength(1)
        expect(offenders(['// «Vuelta al pool» in RT-37'], true)).toHaveLength(1)
        expect(offenders(['// The handle dies with its instance.'], true)).toEqual([])
    })

    it('flags a reference split over two lines of the comment', () => {
        expect(offenders(['/**\n * (decision\n * 51)\n */'], true)).toHaveLength(1)
        expect(offenders(['// decision\n// 51'], true)).toHaveLength(1)
        expect(offenders(['/**\n * the one that\n * follows, 51 of them\n */'], true)).toEqual([])
    })

    it('leaves out the license notice and nothing that only looks like it', () => {
        const notice = ['/*!', ' * Required Notice: Copyright 2026 José', ' */'].join('\n')
        const similar = ['/*!', ' * Required Notice: Copyright 2026 José ', ' */'].join('\n')
        expect(offenders([notice], true)).toHaveLength(1)
        expect(offenders(exceptNotice([notice], notice), true)).toEqual([])
        expect(offenders(exceptNotice([similar], notice), true)).toHaveLength(1)
        expect(offenders(exceptNotice([notice, '// José'], notice), true)).toHaveLength(1)
    })

    it('flags the codes of a plan and lets a standard through', () => {
        expect(offenders(['// the noise repeats each cycle (E-56)'], true)).toHaveLength(1)
        expect(offenders(['// fixed in LIB-14'], true)).toHaveLength(1)
        expect(offenders(['// an ES-2022 target, read as UTF-8'], true)).toEqual([])
    })
})

describeDist('the comments of the built package', { timeout: 120_000 }, () => {
    const files = builtFiles()

    it('finds the built files', () => {
        expect(files.length).toBeGreaterThan(0)
    })

    for (const file of files) {
        it(`${file} has no internal reference and no Spanish in its comments`, () => {
            const source = readFileSync(dist(file), 'utf8')
            expect(offenders(exceptNotice(commentsOf(file, source), expectedLicenseNotice()), true)).toEqual([])
        })
    }

    for (const file of ['README.md', 'CHANGELOG.md']) {
        it(`${file} has no reference to the project's internal documents or plans`, () => {
            const text = readFileSync(join(dist(''), '..', file), 'utf8')
            expect(offenders([text], false)).toEqual([])
        })
    }
})
