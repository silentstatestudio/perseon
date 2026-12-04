import { readdirSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { EXIT_INVALID, EXIT_OK, EXIT_USAGE, USAGE, main } from './main'
import type { CliIo } from './main'

const scene = readFileSync(
    fileURLToPath(new URL('../testSupport/scenes/runtime-play-burst.perseon-runtime.json', import.meta.url)),
    'utf8',
)

/** A small valid animation naming two textures. */
const animation = JSON.stringify({
    formatVersion: 3,
    emitters: [
        {
            id: 'sparks',
            emission: { rate: 10 },
            particles: {
                texture: { selectionMode: 'random', values: [{ value: 'spark' }, { value: 'ember' }] },
                lifetime: 1,
            },
        },
    ],
})

/** An animation of the old format, which does not load. */
const oldFormat = JSON.stringify({ formatVersion: 2, emitters: [] })

interface Run {
    readonly code: number
    readonly out: string
    readonly err: string
    readonly reads: readonly string[]
}

/** The JSON Schema the package ships. */
const schemaText = readFileSync(
    fileURLToPath(new URL('../../schema/perseon-animation.schema.json', import.meta.url)),
    'utf8',
)

/**
 * Runs the command over an in-memory set of files. A file whose content is an `Error` fails to read.
 * `schema` is what the io gives as the shipped schema: its text, an `Error` to reject, or nothing.
 */
const run = async (
    argv: string[],
    files: Record<string, string | Error> = {},
    schema?: string | Error,
): Promise<Run> => {
    let out = ''
    let err = ''
    const reads: string[] = []
    const io: CliIo = {
        readFile: (path) => {
            reads.push(path)
            const content = files[path]
            if (content === undefined) {
                return Promise.reject(
                    Object.assign(new Error(`ENOENT: no such file or directory, open '${path}'`), { code: 'ENOENT' }),
                )
            }
            return content instanceof Error ? Promise.reject(content) : Promise.resolve(content)
        },
        stdout: (text) => {
            out += text
        },
        stderr: (text) => {
            err += text
        },
        ...(schema === undefined
            ? {}
            : { readSchema: () => (schema instanceof Error ? Promise.reject(schema) : Promise.resolve(schema)) }),
    }
    const code = await main(argv, io)
    return { code, out, err, reads }
}

const atlasOf = (...names: string[]): string =>
    JSON.stringify({ frames: Object.fromEntries(names.map((name) => [name, { frame: { x: 0, y: 0, w: 1, h: 1 } }])) })

describe('the exit codes', () => {
    it('are 0 when the animation loads, 1 when it does not and 2 for a wrong use', () => {
        expect([EXIT_OK, EXIT_INVALID, EXIT_USAGE]).toEqual([0, 1, 2])
    })
})

describe('perseon --help', () => {
    it('prints the usage to the standard output and exits 0', async () => {
        const result = await run(['--help'])
        expect(result).toMatchObject({ code: 0, out: USAGE, err: '' })
        expect(result.out).toContain('perseon validate <animation.json>')
    })

    it('also answers -h, and wherever it stands', async () => {
        expect((await run(['-h'])).code).toBe(0)
        const result = await run(['validate', 'a.json', '--help'])
        expect(result).toMatchObject({ code: 0, out: USAGE })
        expect(result.reads).toEqual([])
    })
})

describe('perseon with no arguments', () => {
    it('prints the usage to the standard error and exits 2', async () => {
        expect(await run([])).toEqual({ code: 2, out: '', err: USAGE, reads: [] })
    })
})

describe('perseon validate, in text', () => {
    it('exits 0 and prints the summary for an animation that loads', async () => {
        const result = await run(['validate', 'fx.json'], { 'fx.json': animation })
        expect(result).toMatchObject({ code: 0, out: 'ok: fx.json loads (0 errors, 0 warnings)\n', err: '' })
    })

    it('loads a real scene', async () => {
        const result = await run(['validate', 'scene.json'], { 'scene.json': scene })
        expect(result.code).toBe(0)
        expect(result.out).toBe('ok: scene.json loads (0 errors, 0 warnings)\n')
    })

    it('exits 1 with one error line and a summary for an animation that does not load', async () => {
        const result = await run(['validate', 'old.json'], { 'old.json': oldFormat })
        expect(result.code).toBe(1)
        expect(result.err).toBe('')
        const lines = result.out.trimEnd().split('\n')
        expect(lines).toHaveLength(2)
        expect(lines[0]).toMatch(/^error \S+ \S/)
        expect(lines[1]).toBe('failed: old.json does not load (1 error, 0 warnings)')
    })

    it('does not repeat the path when the message already begins with it', async () => {
        // The engine writes this message as `emitters[1].id: the id 'a' is used by another emitter`.
        const twice = JSON.stringify({
            formatVersion: 3,
            emitters: [
                { id: 'a', particles: { texture: 'spark' } },
                { id: 'a', particles: { texture: 'spark' } },
            ],
        })
        const result = await run(['validate', 'twice.json'], { 'twice.json': twice })
        expect(result.code).toBe(1)
        expect(result.out.split('\n')[0]).toBe("error emitters[1].id the id 'a' is used by another emitter")
    })

    it('reports a file that is not JSON as an animation that does not load', async () => {
        const result = await run(['validate', 'bad.json'], { 'bad.json': '{ not json' })
        expect(result.code).toBe(1)
        expect(result.out).toMatch(/^error /)
    })

    it('ignores a byte order mark', async () => {
        const result = await run(['validate', 'fx.json'], { 'fx.json': `${String.fromCharCode(0xfeff)}${animation}` })
        expect(result.code).toBe(0)
    })

    it('reports a texture no atlas has as a warning and still exits 0', async () => {
        const result = await run(['validate', 'fx.json', '--atlas', 'a.json'], {
            'fx.json': animation,
            'a.json': atlasOf('spark'),
        })
        expect(result.code).toBe(0)
        const lines = result.out.trimEnd().split('\n')
        expect(lines).toHaveLength(2)
        expect(lines[0]).toMatch(/^warning \S+ .*'ember'/)
        expect(lines[1]).toBe('ok: fx.json loads (0 errors, 1 warning)')
    })

    it('adds the frames of several atlases, with --atlas before or after the file', async () => {
        const files = { 'fx.json': animation, 'a.json': atlasOf('spark'), 'b.json': atlasOf('ember') }
        for (const argv of [
            ['validate', 'fx.json', '--atlas', 'a.json', '--atlas', 'b.json'],
            ['validate', '--atlas', 'a.json', '--atlas=b.json', 'fx.json'],
        ]) {
            const result = await run(argv, files)
            expect(result).toMatchObject({ code: 0, out: 'ok: fx.json loads (0 errors, 0 warnings)\n' })
        }
    })

    it('does not check textures without an atlas', async () => {
        const result = await run(['validate', 'fx.json'], { 'fx.json': animation })
        expect(result.out).toBe('ok: fx.json loads (0 errors, 0 warnings)\n')
    })

    it('exits 1 for a file that does not load even when an atlas is given', async () => {
        const result = await run(['validate', 'old.json', '--atlas', 'a.json'], {
            'old.json': oldFormat,
            'a.json': atlasOf(),
        })
        expect(result.code).toBe(1)
        expect(result.out).toMatch(/^error /)
    })
})

describe('perseon validate --json', () => {
    it('prints a parseable result without the animation, with every key present, for a file that loads', async () => {
        const result = await run(['validate', 'fx.json', '--atlas', 'a.json', '--json'], {
            'fx.json': animation,
            'a.json': atlasOf('spark'),
        })
        expect(result.code).toBe(0)
        expect(result.out.endsWith('\n')).toBe(true)
        const report = JSON.parse(result.out) as Record<string, unknown>
        expect(Object.keys(report)).toEqual(['ok', 'errors', 'warnings', 'textures'])
        expect(report).toMatchObject({ ok: true, errors: [], textures: ['spark', 'ember'] })
        expect(report.warnings).toEqual([{ path: expect.any(String), message: expect.stringContaining("'ember'") }])
    })

    it('prints the same keys for a file that does not load, and exits 1', async () => {
        const result = await run(['validate', 'old.json', '--json'], { 'old.json': oldFormat })
        expect(result.code).toBe(1)
        const report = JSON.parse(result.out) as Record<string, unknown>
        expect(Object.keys(report)).toEqual(['ok', 'errors', 'warnings', 'textures'])
        expect(report).toMatchObject({ ok: false, warnings: [], textures: [] })
        expect(report.errors).toEqual([{ path: expect.any(String), message: expect.any(String) }])
    })

    it('prints nothing to the standard output when a file cannot be read', async () => {
        const result = await run(['validate', 'missing.json', '--json'])
        expect(result).toMatchObject({ code: 2, out: '' })
    })
})

describe('perseon validate, wrong use and unreadable files', () => {
    it('exits 2 with a message and a pointer to --help, and no stack trace', async () => {
        for (const argv of [
            ['frobnicate'],
            ['validate'],
            ['validate', 'a.json', 'b.json'],
            ['validate', 'a.json', '--nope'],
            ['validate', 'a.json', '--atlas'],
            ['validate', 'a.json', '--atlas', '--json'],
            ['validate', 'a.json', '--atlas='],
        ]) {
            const result = await run(argv, { 'a.json': animation })
            expect(result.code, argv.join(' ')).toBe(2)
            expect(result.out).toBe('')
            expect(result.err).toMatch(/^perseon: .+\nRun 'perseon --help' for the usage\.\n$/)
            expect(result.err).not.toMatch(/\n\s+at /)
        }
    })

    it('names what is wrong', async () => {
        expect((await run(['frobnicate'])).err).toContain("unknown command 'frobnicate'")
        expect((await run(['validate'])).err).toContain('no animation file given')
        expect((await run(['validate', '--nope', 'a.json'])).err).toContain("unknown option '--nope'")
        expect((await run(['validate', 'a.json', 'b.json'])).err).toContain('expected one animation file, got 2')
    })

    it('takes what follows -- as the file', async () => {
        const result = await run(['validate', '--', '--odd.json'], { '--odd.json': animation })
        expect(result.code).toBe(0)
    })

    it('exits 2 when the animation file does not exist', async () => {
        const result = await run(['validate', 'nope.json'])
        expect(result).toEqual({
            code: 2,
            out: '',
            err: "perseon: cannot read the animation file 'nope.json': no such file\n",
            reads: ['nope.json'],
        })
    })

    it('exits 2 when an atlas does not exist, is not JSON or has no frames', async () => {
        const files = { 'fx.json': animation, 'text.json': 'nope', 'plain.json': '{}', 'list.json': '{"frames":[]}' }
        const missing = await run(['validate', 'fx.json', '--atlas', 'gone.json'], files)
        expect(missing).toMatchObject({ code: 2, out: '' })
        expect(missing.err).toBe("perseon: cannot read the atlas 'gone.json': no such file\n")
        expect((await run(['validate', 'fx.json', '--atlas', 'text.json'], files)).err).toMatch(
            /^perseon: the atlas 'text\.json' is not valid JSON: /,
        )
        for (const atlas of ['plain.json', 'list.json']) {
            const result = await run(['validate', 'fx.json', '--atlas', atlas], files)
            expect(result).toMatchObject({
                code: 2,
                out: '',
                err: `perseon: the atlas '${atlas}' has no 'frames' object\n`,
            })
        }
    })

    it('describes the common read failures, and any other by its own message', async () => {
        const failing = (code: string, message: string) => Object.assign(new Error(message), { code })
        const cases: [Error, string][] = [
            [failing('EISDIR', 'EISDIR: illegal operation on a directory, read'), 'it is a folder'],
            [failing('EACCES', 'EACCES: permission denied, open'), 'permission denied'],
            [new Error('disk on fire'), 'disk on fire'],
        ]
        for (const [error, text] of cases) {
            const result = await run(['validate', 'fx.json'], { 'fx.json': error })
            expect(result).toMatchObject({
                code: 2,
                err: `perseon: cannot read the animation file 'fx.json': ${text}\n`,
            })
        }
    })

    it('never throws, even when the io does', async () => {
        const io: CliIo = {
            readFile: () => Promise.resolve(animation),
            stdout: () => {
                throw new Error('stdout closed')
            },
            stderr: () => undefined,
        }
        await expect(main(['validate', 'fx.json'], io)).resolves.toBe(2)
    })
})

describe('perseon validate, keys the format does not have', () => {
    type Json = Record<string, any>
    const file = (change: (animation: Json) => void): string => {
        const parsed = JSON.parse(animation) as Json
        change(parsed)
        return JSON.stringify(parsed)
    }
    const warningsOf = async (text: string) => {
        const result = await run(['validate', 'fx.json', '--json'], { 'fx.json': text }, schemaText)
        expect(result.code, result.out).toBe(0)
        return (JSON.parse(result.out) as { warnings: { path: string; message: string }[] }).warnings
    }

    it('warns about a misspelled key, says what was meant, and still exits 0', async () => {
        const text = file((a) => {
            const layer = a.emitters[0].particles
            layer.lifeTime = layer.lifetime
            delete layer.lifetime
        })
        const result = await run(['validate', 'fx.json'], { 'fx.json': text }, schemaText)
        expect(result.code).toBe(0)
        expect(result.out).toBe(
            "warning emitters[0].particles.lifeTime unknown key 'lifeTime': the engine ignores it; did you mean 'lifetime'?\n" +
                'ok: fx.json loads (0 errors, 1 warning)\n',
        )
    })

    it('reports them in --json, with the same shape as the other warnings', async () => {
        expect(await warningsOf(file((a) => (a.emitters[0].particles.lifeTime = 1)))).toEqual([
            {
                path: 'emitters[0].particles.lifeTime',
                message: "unknown key 'lifeTime': the engine ignores it; did you mean 'lifetime'?",
            },
        ])
    })

    it('names a key invented at the root, with no hint when nothing is close', async () => {
        expect(await warningsOf(file((a) => (a.backgroundMusic = 'loud')))).toEqual([
            { path: 'backgroundMusic', message: "unknown key 'backgroundMusic': the engine ignores it" },
        ])
    })

    it('names a key invented in an emitter and in a layer', async () => {
        const warnings = await warningsOf(
            file((a) => {
                a.emitters[0].speed = 3
                a.emitters[0].particles.colour = 0xffffff
            }),
        )
        expect(warnings.map((warning) => warning.path)).toEqual(['emitters[0].particles.colour', 'emitters[0].speed'])
        expect(warnings[0].message).toBe("unknown key 'colour': the engine ignores it; did you mean 'color'?")
    })

    it('looks inside a random list', async () => {
        const warnings = await warningsOf(
            file((a) => {
                a.emitters[0].particles.texture.values[1].wieght = 2
            }),
        )
        expect(warnings).toEqual([
            {
                path: 'emitters[0].particles.texture.values[1].wieght',
                message: "unknown key 'wieght': the engine ignores it; did you mean 'weight'?",
            },
        ])
    })

    it('looks inside the locals and inside a map of event bindings', async () => {
        const warnings = await warningsOf(
            file((a) => {
                a.localParameters = [
                    {
                        id: 'heat',
                        type: 'continuous',
                        label: 'Heat',
                        domain: { min: 0, max: 1 },
                        value: 0.5,
                        sampleScop: 'emitter',
                    },
                ]
                a.events = ['hit']
                a.emitters[0].eventBindings = { hit: { emitterTrigger: 'onEmitStart', delay: 1 } }
            }),
        )
        expect(warnings.map((warning) => warning.path)).toEqual([
            "emitters[0].eventBindings['hit'].delay",
            'localParameters[0].sampleScop',
        ])
        expect(warnings[1].message).toMatch(/did you mean 'sampleScope'\?$/)
    })

    it('does not warn about $schema at the root', async () => {
        expect(await warningsOf(file((a) => (a.$schema = 'https://perseon.dev/schema/x.json')))).toEqual([])
    })

    it('warns also when the file does not load, next to the error', async () => {
        const text = file((a) => {
            a.emitters[0].partcles = a.emitters[0].particles
            delete a.emitters[0].particles
        })
        const result = await run(['validate', 'fx.json', '--json'], { 'fx.json': text }, schemaText)
        expect(result.code).toBe(1)
        expect(JSON.parse(result.out).warnings).toEqual([
            {
                path: 'emitters[0].partcles',
                message: "unknown key 'partcles': the engine ignores it; did you mean 'particles'?",
            },
        ])
    })

    it('carries on without these warnings when the schema cannot be read or parsed', async () => {
        const text = file((a) => (a.emitters[0].particles.lifeTime = 1))
        for (const schema of [new Error('ENOENT'), 'not json', undefined]) {
            const result = await run(['validate', 'fx.json'], { 'fx.json': text }, schema)
            expect(result).toMatchObject({ code: 0, out: 'ok: fx.json loads (0 errors, 0 warnings)\n', err: '' })
        }
    })

    const folder = (relative: string): [string, string][] => {
        const directory = fileURLToPath(new URL(relative, import.meta.url))
        return readdirSync(directory)
            .filter((name) => name.endsWith('.perseon-runtime.json'))
            .map((name): [string, string] => [name, readFileSync(`${directory}${name}`, 'utf8')])
    }
    const scenes = folder('../testSupport/scenes/')
    const recipes = folder('../../skills/perseon/references/recipes/')

    it('finds the seven test scenes and the twelve recipes of the skill', () => {
        expect([scenes.length, recipes.length]).toEqual([7, 12])
    })

    it.each([...scenes, ...recipes])('gives no warning for %s', async (_, text) => {
        expect(await warningsOf(text)).toEqual([])
    })
})
