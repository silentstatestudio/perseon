import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import Ajv from 'ajv'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'
import * as root from '../index'
import * as pixiV8 from '../pixi-v8'
import * as pixiV7 from '../pixi-v7'
import * as pixiV6 from '../pixi-v6'
import * as phaser from '../phaser'
import * as webgl from '../webgl'
import * as dom from '../dom'
import * as authoring from '../authoring'
import * as testing from '../testing'
import { USAGE } from '../cli/main'
import { collectTextureSources } from '../core/serialization/collectTextureSources'
import { validateAnimationOptions } from '../core/serialization/validateAnimationOptions'
import type { SchemaNode } from '../schema/animationSchema'

/*
 * The agent skill the package ships (`skills/perseon/`): a guide an AI agent reads to write animation files.
 * What it says has to stay true as the format changes, so this test fails when:
 * - its frontmatter is not what agents read (a `name` equal to the folder, a short `description`), or the
 *   guide grows past what an agent loads at once;
 * - a recipe does not load, or does not pass the JSON Schema, or names textures the guide does not list;
 * - an identifier the guide writes in backticks is no longer a name of the format, of the package or of its
 *   command (a renamed or removed field), or a dotted path (`kinetics.velocity.angle`) is not a path of
 *   the format;
 * - a key of a JSON fragment of the guide (`"kill": { "regionId": ... }`) is not a key of the format;
 * - a TypeScript example imports a name that the entry point it names does not export;
 * - a relative link of the guide points at nothing.
 * The wrong names the guide shows on purpose are only allowed in its table of mistakes.
 */

const PACKAGE_ROOT = fileURLToPath(new URL('../../', import.meta.url))
const SKILL = join(PACKAGE_ROOT, 'skills', 'perseon')
const SKILL_FILE = join(SKILL, 'SKILL.md')
const RECIPES_FILE = join(SKILL, 'references', 'recipes.md')
const RECIPES = join(SKILL, 'references', 'recipes')
const RECIPE_SUFFIX = '.perseon-runtime.json'

const read = (path: string): string => readFileSync(path, 'utf8').replace(/\r\n/g, '\n')
const schema = JSON.parse(read(join(PACKAGE_ROOT, 'schema', 'perseon-animation.schema.json'))) as SchemaNode
const validateWithSchema = new Ajv({ allErrors: true }).compile(schema)

const recipeFiles = readdirSync(RECIPES).filter((file) => file.endsWith(RECIPE_SUFFIX))
const recipeName = (file: string): string => file.slice(0, -RECIPE_SUFFIX.length)
const readRecipe = (file: string): Record<string, unknown> =>
    JSON.parse(read(join(RECIPES, file))) as Record<string, unknown>

/** The guide's text without its fenced code blocks: only the prose is checked for names. */
const prose = (text: string): string => text.replace(/^```[^\n]*\n[\s\S]*?^```\s*$/gm, '')

/** Every inline code span of a Markdown text, outside fenced blocks. */
const codeSpans = (text: string): string[] => [...prose(text).matchAll(/`([^`\n]+)`/g)].map((match) => match[1])

/** The fenced code blocks of a Markdown text whose language is `language`, without their fences. */
const fencedBlocks = (text: string, language: string): string[] =>
    [...text.matchAll(/^```([^\n]*)\n([\s\S]*?)^```\s*$/gm)]
        .filter((match) => match[1].trim() === language)
        .map((match) => match[2])

/** A span that reads as a name or a dotted path (`kill.regionId`, `emitters[1].particles`, `stop()`). */
const IDENTIFIER = /^[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*|\[\d+\])*(?:\(\))?$/

/** A file name (`spark.png`), which reads like a dotted path and is not one. */
const FILE_NAME = /\.(?:png|jpe?g|webp|json|md|m?js|ts)$/

/** Whether a name-like span is a path of several parts (`kinetics.velocity`, `emitters[1]`), not one name. */
const isPath = (identifier: string): boolean => /[.[]/.test(identifier.replace(/\(\)$/, ''))

/** The parts of a dotted path, without indices and call parentheses. */
const segments = (identifier: string): string[] =>
    identifier
        .replace(/\(\)$/, '')
        .replace(/\[\d+\]/g, '')
        .split('.')

/** Every property name, definition name, enum value and constant of the schema. */
const schemaNames = (node: unknown, into = new Set<string>()): Set<string> => {
    if (Array.isArray(node)) {
        for (const item of node) schemaNames(item, into)
        return into
    }
    if (node === null || typeof node !== 'object') return into
    const record = node as Record<string, unknown>
    for (const key of ['properties', 'definitions']) {
        if (record[key] !== null && typeof record[key] === 'object') {
            for (const name of Object.keys(record[key] as object)) into.add(name)
        }
    }
    if (Array.isArray(record.enum)) for (const value of record.enum) into.add(String(value))
    if (typeof record.const === 'string') into.add(record.const)
    for (const value of Object.values(record)) schemaNames(value, into)
    return into
}

/** Every possible shape of a schema node: references resolved and the branches of its unions flattened. */
const shapesOf = (node: unknown, seen: Set<unknown> = new Set()): SchemaNode[] => {
    if (node === null || typeof node !== 'object' || seen.has(node)) return []
    seen.add(node)
    const record = node as SchemaNode
    const shapes: SchemaNode[] = []
    if (typeof record.$ref === 'string') {
        const name = record.$ref.replace('#/definitions/', '')
        shapes.push(...shapesOf((schema.definitions as Record<string, unknown>)[name], seen))
    }
    for (const keyword of ['anyOf', 'oneOf', 'allOf']) {
        if (Array.isArray(record[keyword])) for (const branch of record[keyword]) shapes.push(...shapesOf(branch, seen))
    }
    if (shapes.length === 0 || record.properties !== undefined || record.items !== undefined) shapes.push(record)
    return shapes
}

/** The schema nodes a step of a path leads to from `nodes`: a property by its name, or the items of a list. */
const step = (nodes: readonly SchemaNode[], part: string): SchemaNode[] =>
    nodes
        .flatMap((node) => shapesOf(node))
        .flatMap((shape): unknown[] => {
            if (part === '[]') return shape.items === undefined ? [] : [shape.items]
            const properties = shape.properties as Record<string, unknown> | undefined
            if (properties !== undefined && part in properties) return [properties[part]]
            // A map (event bindings, point force factors): any name leads to its values.
            const values = shape.additionalProperties
            return values !== null && typeof values === 'object' ? [values] : []
        }) as SchemaNode[]

/**
 * Whether a dotted path (`kinetics.velocity.angle`, `emitters[1].particles`) can be walked in the schema from
 * the root or from one of its definitions, as a whole route and not part by part.
 */
const isSchemaRoute = (identifier: string): boolean => {
    const parts = identifier
        .replace(/\(\)$/, '')
        .replace(/\[\d+\]/g, '.[]')
        .split('.')
    const starts = [schema, ...Object.values(schema.definitions as Record<string, SchemaNode>)]
    return starts.some((start) => parts.reduce<SchemaNode[]>((nodes, part) => step(nodes, part), [start]).length > 0)
}

/** Every key any object of the schema declares. */
const schemaKeys = (node: unknown, into = new Set<string>()): Set<string> => {
    if (Array.isArray(node)) for (const item of node) schemaKeys(item, into)
    else if (node !== null && typeof node === 'object') {
        const record = node as Record<string, unknown>
        if (record.properties !== null && typeof record.properties === 'object') {
            for (const key of Object.keys(record.properties)) into.add(key)
        }
        for (const value of Object.values(record)) schemaKeys(value, into)
    }
    return into
}

/** The keys (`"name":`) of every JSON written in a guide: its inline fragments and its ```json blocks. */
const jsonKeys = (text: string): { key: string; in: string }[] =>
    [...codeSpans(text), ...fencedBlocks(text, 'json')]
        .filter((fragment) => !NOT_AN_ANIMATION.some((pattern) => pattern.test(fragment)))
        .flatMap((fragment) =>
            [...fragment.matchAll(/"([^"\n]+)"\s*:/g)].map((match) => ({ key: match[1], in: fragment })),
        )
        // A placeholder for a name the file chooses (`"<id>": 1` in a map), as `<value>` is for a value.
        .filter(({ key }) => !/^<[^>]+>$/.test(key))

/** JSON fragments of the guide that are not part of an animation file, each with what they are. */
const NOT_AN_ANIMATION: readonly RegExp[] = [
    // A names-only atlas for `--atlas`: `{ "frames": { "spark.png": {} } }`.
    /^\{ "frames": /,
]

/** The source of each entry point of the package, by the specifier a game imports it with. */
const ENTRY_SOURCES: Readonly<Record<string, string>> = {
    '@silentstatestudio/perseon': 'src/index.ts',
    '@silentstatestudio/perseon/core': 'src/core/index.ts',
    '@silentstatestudio/perseon/pixi-v8': 'src/pixi-v8/index.ts',
    '@silentstatestudio/perseon/pixi-v7': 'src/pixi-v7/index.ts',
    '@silentstatestudio/perseon/pixi-v6': 'src/pixi-v6/index.ts',
    '@silentstatestudio/perseon/phaser': 'src/phaser/index.ts',
    '@silentstatestudio/perseon/webgl': 'src/webgl/index.ts',
    '@silentstatestudio/perseon/dom': 'src/dom/index.ts',
    '@silentstatestudio/perseon/authoring': 'src/authoring/index.ts',
    '@silentstatestudio/perseon/testing': 'src/testing/index.ts',
}

/** Every name (values and types) each entry point exports, read by the TypeScript compiler. */
const entryExports = (): Map<string, Set<string>> => {
    const files = Object.values(ENTRY_SOURCES).map((file) => join(PACKAGE_ROOT, file))
    const program = ts.createProgram(files, { strict: true, noEmit: true, skipLibCheck: true })
    const checker = program.getTypeChecker()
    const exports = new Map<string, Set<string>>()
    for (const [specifier, file] of Object.entries(ENTRY_SOURCES)) {
        const source = program.getSourceFile(join(PACKAGE_ROOT, file))
        const symbol = source === undefined ? undefined : checker.getSymbolAtLocation(source)
        exports.set(
            specifier,
            new Set(symbol === undefined ? [] : checker.getExportsOfModule(symbol).map((s) => s.name)),
        )
    }
    return exports
}

/** What each `import` of a TypeScript example takes from the package: `[specifier, name]`, `default` for a default import. */
const packageImports = (code: string): [string, string][] =>
    [...code.matchAll(/^import\s+(type\s+)?([^'"]*?)\s+from\s+'([^']+)'/gm)]
        .filter((match) => match[3].startsWith('@silentstatestudio/perseon'))
        .flatMap(([, , clause, specifier]) => {
            const named = /\{([^}]*)\}/.exec(clause)
            const names = (named?.[1] ?? '')
                .split(',')
                .map(
                    (part) =>
                        part
                            .trim()
                            .replace(/^type\s+/, '')
                            .split(/\s+as\s+/)[0],
                )
                .filter((part) => part.length > 0)
            const fallback = clause
                .replace(/\{[^}]*\}/, '')
                .replace(/,/g, '')
                .trim()
            return [...(fallback.length > 0 ? ['default'] : []), ...names].map((name): [string, string] => [
                specifier,
                name,
            ])
        })

/** The `id` of every part of the recipes (globals, regions), which the guide names. */
const recipeIds = (node: unknown, into = new Set<string>()): Set<string> => {
    if (Array.isArray(node)) for (const item of node) recipeIds(item, into)
    else if (node !== null && typeof node === 'object') {
        for (const [key, value] of Object.entries(node)) {
            if (key === 'id' && typeof value === 'string') into.add(value)
            else recipeIds(value, into)
        }
    }
    return into
}

/**
 * Names the guide uses that are none of the above, each with why. Keep it short: a name of the format belongs
 * in the schema, not here.
 */
const ALLOWED: Readonly<Record<string, string>> = {
    // Methods and members of the classes the package exports, which only their types declare.
    createAnimation: 'Perseon.createAnimation',
    setGlobalParameter: 'Perseon.setGlobalParameter',
    play: 'PerseonAnimation.play',
    stop: 'the playback handle',
    finished: 'the promise of a playback',
    parent: 'an option of play',
    // The validator's result and PixiJS.
    ok: 'AnimationValidationResult.ok',
    errors: 'AnimationValidationResult.errors',
    warnings: 'AnimationValidationResult.warnings',
    instancePath: 'where an error of Ajv points in the file',
    Assets: 'the asset cache of PixiJS',
    load: 'Assets.load of PixiJS',
}

const knownNames = (): Set<string> => {
    const names = schemaNames(schema)
    for (const entries of Object.values(authoring.OPTION_PATH_CATALOG)) {
        for (const entry of entries) {
            names.add(entry.path)
            for (const part of entry.path.split('.')) names.add(part)
        }
    }
    for (const sources of Object.values(authoring.LINKED_SOURCE_CATALOG))
        for (const source of sources) names.add(source)
    for (const module of [root, pixiV8, pixiV7, pixiV6, phaser, webgl, dom, authoring, testing])
        for (const name of Object.keys(module)) names.add(name)
    for (const option of USAGE.match(/(?<![\w-])--?[a-z][\w-]*/g) ?? []) names.add(option)
    names.add('perseon')
    names.add('validate')
    for (const file of recipeFiles) {
        names.add(recipeName(file))
        for (const id of recipeIds(readRecipe(file))) names.add(id)
    }
    for (const name of Object.keys(ALLOWED)) names.add(name)
    return names
}

/**
 * Wrong names the guide shows on purpose, to say what replaces them. They are only allowed in the section
 * of SKILL.md that lists mistakes: anywhere else a guide would be teaching them.
 */
const MISTAKES: Readonly<Record<string, string>> = {
    region: 'the key format 2 used on a layer, now `kill`',
    lifeTime: 'a typo of `lifetime`',
    speed: 'an invented key',
    colour: 'an invented key',
}

/** The heading of the section of SKILL.md where the wrong names of `MISTAKES` may appear. */
const MISTAKES_HEADING = '## Mistakes and their fix'

/** `text` without its section of mistakes, for the checks that allow none of them. */
const outsideMistakes = (text: string): string => {
    const start = text.indexOf(`\n${MISTAKES_HEADING}\n`)
    if (start < 0) return text
    const end = text.indexOf('\n## ', start + 1)
    return text.slice(0, start) + (end < 0 ? '' : text.slice(end))
}

/** The section of mistakes of `text`, or nothing. */
const mistakesOf = (text: string): string => {
    const start = text.indexOf(`\n${MISTAKES_HEADING}\n`)
    if (start < 0) return ''
    const end = text.indexOf('\n## ', start + 1)
    return text.slice(start, end < 0 ? undefined : end)
}

/** The names and paths of `text` that are not of the format, the package or its command. */
const unknownNames = (text: string, names: ReadonlySet<string>): string[] =>
    codeSpans(text)
        .filter((span) => IDENTIFIER.test(span) && !FILE_NAME.test(span))
        .filter((span) => (isPath(span) ? !isSchemaRoute(span) && !names.has(span) : !names.has(segments(span)[0])))

/** The keys of the JSON of `text` that no object of the format declares. */
const unknownJsonKeys = (text: string, allowed: ReadonlySet<string>): string[] =>
    jsonKeys(text)
        .filter(({ key }) => !allowed.has(key))
        .map(({ key, in: fragment }) => `${key} in ${fragment}`)

/** The anchor GitHub gives a heading. */
const slug = (heading: string): string =>
    heading
        .trim()
        .toLowerCase()
        .replace(/[^\p{L}\p{N}\s-]/gu, '')
        .replace(/\s/g, '-')

const anchorsOf = (text: string): Set<string> =>
    new Set(
        prose(text)
            .split('\n')
            .filter((line) => /^#{1,6} /.test(line))
            .map((line) => slug(line.replace(/^#+ /, ''))),
    )

const GUIDES = [SKILL_FILE, RECIPES_FILE]

describe('the agent skill', () => {
    const text = read(SKILL_FILE)

    it('has the frontmatter an agent reads: a name equal to its folder and a short description', () => {
        const frontmatter = /^---\n([\s\S]*?)\n---\n/.exec(text)
        expect(frontmatter).not.toBeNull()
        const fields = Object.fromEntries(
            (frontmatter as RegExpExecArray)[1].split('\n').map((line) => {
                const at = line.indexOf(': ')
                return [line.slice(0, at), line.slice(at + 2)]
            }),
        )
        expect(Object.keys(fields)).toEqual(['name', 'description'])
        expect(fields.name).toBe(basename(SKILL))
        expect(fields.description.length).toBeGreaterThan(100)
        expect(fields.description.length).toBeLessThanOrEqual(1024)
        expect(fields.description).not.toMatch(/[<>]/)
    })

    it('stays under 500 lines', () => {
        expect(text.split('\n').length).toBeLessThan(500)
    })

    it('has the twelve recipes, and the guide names each one', () => {
        expect(recipeFiles).toHaveLength(12)
        const recipes = read(RECIPES_FILE)
        for (const file of recipeFiles) {
            expect(recipes).toContain(`### ${recipeName(file)}`)
            expect(text).toContain(`\`${recipeName(file)}\``)
        }
    })

    it.each(recipeFiles)('recipe %s passes the JSON Schema', (file) => {
        expect(validateWithSchema(readRecipe(file)), JSON.stringify(validateWithSchema.errors, null, 2)).toBe(true)
    })

    it.each(recipeFiles)('recipe %s loads with no warning, and names the textures its section lists', (file) => {
        const result = validateAnimationOptions(read(join(RECIPES, file)))
        expect(result.ok ? [] : result.errors).toEqual([])
        if (!result.ok) return
        expect(result.warnings).toEqual([])

        const recipes = read(RECIPES_FILE)
        const start = recipes.indexOf(`### ${recipeName(file)}\n`)
        const end = recipes.indexOf('\n### ', start + 1)
        const section = recipes.slice(start, end < 0 ? undefined : end)
        const listed = codeSpans(section).filter((span) => span.startsWith('graphic.'))
        expect([...new Set(listed)].sort()).toEqual([...collectTextureSources(result.animation)].sort())
    })

    it.each(GUIDES.map((file) => [basename(file), file]))(
        '%s names only fields, paths, values and exports that exist',
        (_name, file) => {
            const names = knownNames()
            const withMistakes = new Set([...names, ...Object.keys(MISTAKES)])
            const guide = read(file)
            expect([
                ...unknownNames(outsideMistakes(guide), names),
                ...unknownNames(mistakesOf(guide), withMistakes),
            ]).toEqual([])
        },
    )

    it.each(GUIDES.map((file) => [basename(file), file]))(
        '%s writes JSON with keys of the format only',
        (_name, file) => {
            const keys = schemaKeys(schema)
            const withMistakes = new Set([...keys, ...Object.keys(MISTAKES)])
            const guide = read(file)
            expect(jsonKeys(guide).length).toBeGreaterThan(file === SKILL_FILE ? 10 : 0)
            expect([
                ...unknownJsonKeys(outsideMistakes(guide), keys),
                ...unknownJsonKeys(mistakesOf(guide), withMistakes),
            ]).toEqual([])
        },
    )

    it('the wrong names it shows on purpose are all in its section of mistakes', () => {
        const mistakes = mistakesOf(text)
        expect(mistakes.length).toBeGreaterThan(0)
        for (const name of Object.keys(MISTAKES)) expect(mistakes, MISTAKES[name]).toContain(`\`${name}\``)
    })

    it.each(GUIDES.map((file) => [basename(file), file]))(
        '%s imports in its TypeScript only what the package exports',
        (_name, file) => {
            const imports = fencedBlocks(read(file), 'ts').flatMap(packageImports)
            if (file === SKILL_FILE) expect(imports.length).toBeGreaterThan(3)
            const exports = entryExports()
            const manifest = JSON.parse(read(join(PACKAGE_ROOT, 'package.json'))) as {
                exports: Record<string, unknown>
            }
            const missing = imports.filter(([specifier, name]) => {
                const entry = exports.get(specifier)
                if (entry !== undefined) return !entry.has(name)
                // A file of the package exported as is (the schema): a default import of a declared subpath.
                const subpath = `.${specifier.slice('@silentstatestudio/perseon'.length)}`
                return name !== 'default' || !(subpath in manifest.exports)
            })
            expect(missing).toEqual([])
        },
    )

    it.each(GUIDES.map((file) => [basename(file), file]))('%s links only to what exists', (_name, file) => {
        const broken: string[] = []
        for (const [, target] of prose(read(file)).matchAll(/\]\(([^)\s]+)\)/g)) {
            if (/^[a-z]+:/.test(target)) continue
            const [path, anchor] = target.split('#')
            const resolved = path === '' ? file : resolve(dirname(file), path)
            if (!existsSync(resolved)) {
                broken.push(target)
                continue
            }
            if (anchor !== undefined && statSync(resolved).isFile() && !anchorsOf(read(resolved)).has(anchor)) {
                broken.push(target)
            }
        }
        expect(broken).toEqual([])
    })
})
