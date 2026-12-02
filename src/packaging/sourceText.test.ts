import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

/*
 * The source of the package is public: anyone can read it, fork it and send a change. Text that only
 * means something inside the project's own workspace (task codes, references to private documents or
 * to sibling folders, internal tools, people's names, Spanish) has to stay out of it.
 *
 * Walks the text files of the package with `node:fs` (never git, so it also works on an unpacked tarball)
 * and reports every line that matches one of the rules below, as `file:line` plus the matched text.
 * It reads the sources, not `dist`, so it runs with the ordinary `test` script.
 */

const PACKAGE_ROOT = fileURLToPath(new URL('../../', import.meta.url))

/** Directories that are never scanned, by name, at any depth. */
const SKIPPED_DIRECTORIES: ReadonlySet<string> = new Set(['node_modules', 'dist', 'coverage'])

/** Paths (relative to the package root, `/` separated) that are never scanned: the bench and the scripts live only in the private repo. */
const SKIPPED_PATHS: readonly string[] = ['src/bench', 'scripts', 'src/testSupport/scenes']

/** Files that are never scanned, by path: they hold the forbidden patterns on purpose, or are not authored text. */
const SKIPPED_FILES: ReadonlySet<string> = new Set([
    'CHANGELOG.md',
    'LICENSE.md',
    'src/packaging/sourceText.test.ts',
    'src/packaging/distComments.test.ts',
])

/** Extensions read as text. */
const TEXT_EXTENSIONS = /\.(?:ts|tsx|js|mjs|cjs|json|md|yml|yaml|html|css|txt)$/

/** Dotfiles at the root that are plain-text configuration. */
const CONFIG_DOTFILES: ReadonlySet<string> = new Set([
    '.prettierrc',
    '.prettierignore',
    '.gitignore',
    '.gitattributes',
    '.editorconfig',
    '.npmignore',
])

interface Rule {
    readonly name: string
    readonly pattern: RegExp
    readonly why: string
}

const RULES: readonly Rule[] = [
    {
        name: 'task codes',
        pattern: /\b(?:RT|RV|ED|REL|LIB|ECO|GPU|ARN|FUT|RK)-\d+[a-z]?\b|§/g,
        why: 'A code of the project’s own planning means nothing to an outside reader.',
    },
    {
        name: 'numbered decisions and review codes',
        pattern: /\bdecision \d+\b|\bR\d-[A-Z]\d+\b/gi,
        why: 'A numbered decision or a review item points at a document the reader does not have.',
    },
    {
        name: 'private documents and sibling folders',
        // Built from parts, so this file does not contain the names it forbids.
        pattern: new RegExp(
            [
                ['01', 'design'].join('-'),
                'docs\\/runtime-api',
                '_PLAN\\.md',
                'TODO\\.md',
                ...['editor', 'arena', 'site'].map((folder) => `perseon-${folder}`),
                '\\.\\.\\/\\.\\.\\/\\.\\.\\/docs',
            ].join('|'),
            'g',
        ),
        why: 'The public repo holds only this package; those paths do not exist there.',
    },
    {
        name: 'internal tools and people',
        pattern: /\bArena\b|\bparity\b|\bAstra\b|\bCodex\b|\bClaude\b|the author accepted/g,
        why: 'Internal tools and the names of who or what worked on the code are not part of the public text.',
    },
    {
        name: 'licensing wording',
        pattern: /open[ -]source/gi,
        why: 'The licence file says what the terms are; the text does not paraphrase it.',
    },
    {
        name: 'broken text encoding',
        // A capital A with circumflex before a non-ASCII character or a middle dot, or a capital A with tilde before a
        // C1 or Latin-1 symbol: UTF-8 text that was read as Latin-1 and saved again.
        pattern: /\u00C2[\u0080-\uFFFF]|\u00C3[\u0080-\u00BF]/g,
        why: 'Text with a broken encoding shows garbage to the reader; it has to be saved as UTF-8 again.',
    },
    {
        name: 'Spanish',
        pattern: /[áéíóúÁÉÍÓÚñÑ¿¡]/g,
        why: 'Everything is written in English.',
    },
]

/** Every text file to scan, relative to the package root with `/` separators. */
const textFiles = (directory = ''): string[] =>
    readdirSync(join(PACKAGE_ROOT, directory), { withFileTypes: true }).flatMap((entry) => {
        const path = directory === '' ? entry.name : `${directory}/${entry.name}`
        if (entry.isDirectory()) {
            if (SKIPPED_DIRECTORIES.has(entry.name) || SKIPPED_PATHS.includes(path)) return []
            return textFiles(path)
        }
        if (SKIPPED_FILES.has(path)) return []
        const isRootDotfile = directory === '' && CONFIG_DOTFILES.has(entry.name)
        const isGithubFile = directory === '.github' || directory.startsWith('.github/')
        return TEXT_EXTENSIONS.test(entry.name) || isRootDotfile || isGithubFile ? [path] : []
    })

/** A line that matched a rule: where, and what. */
interface Finding {
    readonly location: string
    readonly matched: string
}

/** The `Required Notice:` line of the license, the one line copied verbatim, holder's name included. */
const REQUIRED_NOTICE = readFileSync(join(PACKAGE_ROOT, 'LICENSE.md'), 'utf8')
    .split(/\r?\n/)
    .filter((line) => line.startsWith('Required Notice:'))

/** Whether `line` is the license's notice, as a comment may hold it (after spaces and `*`), and nothing else. */
const isRequiredNotice = (line: string): boolean =>
    REQUIRED_NOTICE.length === 1 && line.replace(/^[\s*]*/, '').trimEnd() === REQUIRED_NOTICE[0]

/** Every match of `rule` in `text`, as `file:line` and the matched text. */
const findings = (rule: Rule, file: string, text: string): Finding[] =>
    text.split(/\r?\n/).flatMap((line, index) =>
        isRequiredNotice(line)
            ? []
            : Array.from(line.matchAll(rule.pattern)).map((match) => ({
                  location: `${file}:${index + 1}`,
                  matched: `${match[0]}  | ${line.trim().slice(0, 140)}`,
              })),
    )

describe('source text of the package', () => {
    const files = textFiles()
    const sources = files.map((file) => ({ file, text: readFileSync(join(PACKAGE_ROOT, file), 'utf8') }))

    it('finds the files it is meant to scan', () => {
        expect(files.length).toBeGreaterThan(50)
        expect(files).toContain('README.md')
        expect(files).toContain('package.json')
        expect(files.some((file) => file.startsWith('src/core/'))).toBe(true)
        expect(files.some((file) => file.startsWith('consumer/'))).toBe(true)
        expect(files.some((file) => file.startsWith('src/bench/'))).toBe(false)
        expect(files.some((file) => file.startsWith('node_modules/'))).toBe(false)
        expect(relative(PACKAGE_ROOT, join(PACKAGE_ROOT, 'src'))).toBe('src')
    })

    it('lets through the license notice only as the license writes it', () => {
        expect(REQUIRED_NOTICE).toHaveLength(1)
        const spanish = RULES.find((rule) => rule.name === 'Spanish') as Rule
        expect(findings(spanish, 'a.ts', ` * ${REQUIRED_NOTICE[0]}`)).toEqual([])
        expect(findings(spanish, 'a.ts', ` * ${REQUIRED_NOTICE[0]} and more`).length).toBeGreaterThan(0)
        expect(findings(spanish, 'a.ts', ' * Required Notice: ñandú')).toHaveLength(2)
    })

    it.each(RULES.map((rule) => [rule.name, rule] as const))('has no %s', (_name, rule) => {
        const found = sources.flatMap(({ file, text }) => findings(rule, file, text))
        expect(
            found.map((item) => `${item.location}  ${item.matched}`),
            rule.why,
        ).toEqual([])
    })
})
