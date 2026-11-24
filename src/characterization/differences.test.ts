import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, test } from 'vitest'

/**
 * Register of behavior differences (see the "Rules" in this folder's README):
 * every id below has exactly one characterization file in this folder, and
 * every file declares its `status`.
 *
 * The list is fixed. An id is never removed and its file is never deleted: the
 * change that introduces a difference edits the expectation, sets
 * `status = 'changed'` and leaves the old value in a comment.
 */

/** The characterized behavior differences, D01–D28. */
const DIFFERENCES = Array.from({ length: 28 }, (_, i) => `D${String(i + 1).padStart(2, '0')}`)

/** Gaps that had no test, H01–H13. */
const GAPS = Array.from({ length: 13 }, (_, i) => `H${String(i + 1).padStart(2, '0')}`)

/** Differences found outside the D list, DX1–DX5. */
const UNLISTED = Array.from({ length: 5 }, (_, i) => `DX${i + 1}`)

const IDS = [...DIFFERENCES, ...GAPS, ...UNLISTED]

/**
 * Lets a missing file be a `todo` instead of a failure, to keep the repo green
 * while files are being written in parallel. Every id has its file now: a
 * missing one fails.
 */
const ALLOW_MISSING = false

const SUFFIX = '.characterization.test.ts'
const FILE_NAME = /^(D\d{2}|H\d{2}|DX\d)-[a-z0-9]+(?:-[a-z0-9]+)*\.characterization\.test\.ts$/
/** Anything that looks like a characterization file by its name, whatever it ends in. */
const LOOKS_LIKE_ONE = /^(?:d\d{2}|h\d{2}|dx\d)[-_.]/i
const STATUS = /^export const status(?:: Status)? = '(as-is|changed)'(?:\s*\/\/.*)?$/m
/** `.skip(`, `.todo(`, `.only(` and their conditional forms, on `test`, `it` or `describe`. */
const DISABLED = /\.(?:skip|todo|only|skipIf|runIf|fails)\s*\(/
/** `test.each`, `it.concurrent`…: titles this register cannot read, so plain calls only. */
const MODIFIED_TEST = /(?<![\w.$])(?:test|it)\.\w+/
/** Every `test(` / `it(` call. */
const TEST_CALL = /(?<![\w.$])(?:test|it)\s*\(/g
/** A `test(` / `it(` call whose title is a string literal, capturing the title. */
const TITLED_TEST = /(?<![\w.$])(?:test|it)\s*\(\s*(['"`])((?:\\.|(?!\1)[\s\S])*)\1/g
/** A comment, or a whole string literal (so a `//` inside a string is not a comment). */
const COMMENT_OR_STRING = /\/\*[\s\S]*?\*\/|\/\/[^\n]*|(['"`])(?:\\[\s\S]|(?!\1)[^\\])*\1/g
const ASSERTIONS_FOR_EVERY_TEST = /beforeEach\(\s*\(\)\s*=>\s*\{?\s*expect\.hasAssertions\(\)/
const ASSERTIONS_IN_ONE_TEST = /expect\.(?:hasAssertions\(\)|assertions\()/g

const folder = dirname(fileURLToPath(import.meta.url))
const entries = readdirSync(folder)
const files = entries.filter((name) => name.endsWith(SUFFIX))

/** The id a file name starts with: everything before the first `-`. */
const idOf = (name: string): string => name.slice(0, name.indexOf('-'))

/**
 * The source with its comments blanked out and, optionally, the insides of its
 * string literals too. A `test (` in a comment or a title is prose, not a call.
 */
const blank = (source: string, strings: boolean): string =>
    source.replace(COMMENT_OR_STRING, (match, quote: string | undefined) =>
        quote === undefined ? ' '.repeat(match.length) : strings ? quote + ' '.repeat(match.length - 2) + quote : match,
    )

/** What is wrong with one characterization file's source, if anything. */
const problemsOf = (id: string, source: string): string[] => {
    const problems: string[] = []
    const code = blank(source, true)
    const withTitles = blank(source, false)
    if (!STATUS.test(source)) problems.push(`must export const status: Status = 'as-is' | 'changed'`)
    if (DISABLED.test(code))
        problems.push('must not skip, todo, only or expect failure: a characterization always runs')
    if (MODIFIED_TEST.test(code)) problems.push('must use plain test(…) / it(…), so every title can be checked')

    const calls = code.match(TEST_CALL)?.length ?? 0
    const titles = [...withTitles.matchAll(TITLED_TEST)].map((match) => match[2])
    if (calls === 0) problems.push('has no tests')
    if (titles.length !== calls) problems.push('every test(…) / it(…) must have a string-literal title')
    titles
        .filter((title) => !title.includes(`[${id}]`))
        .forEach((title) => problems.push(`test "${title}" must be titled [${id}] …`))

    const everyTest = ASSERTIONS_FOR_EVERY_TEST.test(code)
    const perTest = code.match(ASSERTIONS_IN_ONE_TEST)?.length ?? 0
    if (!everyTest && perTest < calls) {
        problems.push('must require assertions: beforeEach(() => expect.hasAssertions()), or one per test')
    }
    return problems
}

describe('characterization register', () => {
    test('every characterization file is named `<id>-<kebab-name>.characterization.test.ts` with a listed id', () => {
        const misnamed = files.filter((name) => !FILE_NAME.test(name) || !IDS.includes(idOf(name)))
        expect(misnamed).toEqual([])
    })

    test('nothing named like a characterization is left out of the run by its extension', () => {
        const stray = entries.filter((name) => LOOKS_LIKE_ONE.test(name) && !name.endsWith(SUFFIX))
        expect(stray).toEqual([])
    })

    test('no id has more than one file', () => {
        const duplicated = IDS.filter((id) => files.filter((name) => idOf(name) === id).length > 1)
        expect(duplicated).toEqual([])
    })

    if (ALLOW_MISSING) {
        const missing = IDS.filter((id) => !files.some((name) => idOf(name) === id))
        // Listed in one place too, so the run's summary says what is left.
        if (missing.length > 0) test.todo(`ids without a file yet: ${missing.join(', ')}`)
    }

    IDS.forEach((id) => {
        const file = files.find((name) => idOf(name) === id)

        if (!file) {
            if (ALLOW_MISSING) {
                test.todo(`[${id}] has its characterization file`)
            } else {
                test(`[${id}] has its characterization file`, () => {
                    expect.fail(`no ${id}-<name>${SUFFIX} in src/characterization/`)
                })
            }
            return
        }

        test(`[${id}] ${file} declares its status, runs every test, asserts and titles them [${id}]`, () => {
            const source = readFileSync(join(folder, file), 'utf8').replace(/\r\n/g, '\n')
            expect(problemsOf(id, source)).toEqual([])
        })
    })
})
