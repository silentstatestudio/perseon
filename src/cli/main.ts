import { validateAnimationOptions } from '../core/serialization/validateAnimationOptions'
import type { AnimationValidationIssue } from '../core/serialization/validateAnimationOptions'
import { unknownKeys } from './unknownKeys'

/**
 * What the command needs from the machine it runs on. The real implementation lives in `index.ts`;
 * a test passes its own, so the command is exercised without files, streams or a build.
 */
export interface CliIo {
    /** The text of a file, decoded as UTF-8. Rejects when it cannot be read; an error with a `code` (`ENOENT`, `EISDIR`...) is described by it. */
    readFile(path: string): Promise<string>
    /** Writes to the standard output, as given (no newline is added). */
    stdout(text: string): void
    /** Writes to the standard error, as given (no newline is added). */
    stderr(text: string): void
    /**
     * The text of the JSON Schema the package ships, which names the keys a file may hold. Absent, or
     * rejecting, the command gives no warning about unknown keys and carries on.
     */
    readSchema?(): Promise<string>
}

/** The animation loads. */
export const EXIT_OK = 0
/** The animation file does not load. */
export const EXIT_INVALID = 1
/** The command was used wrongly, or a file it was given could not be read. */
export const EXIT_USAGE = 2

/** The text `--help` prints, and what a wrong use points at. */
export const USAGE = `Usage: perseon validate <animation.json> [--atlas <atlas.json>]... [--json]

Checks an animation file the way the engine checks it when it loads it,
without a browser or a renderer. It reads the file from its path, not from
the standard input. A key the format does not have (a misspelled name) is
reported as a warning: the engine ignores it.

Options:
  --atlas <file>  A PixiJS atlas (JSON). Its frame names are the textures the
                  host provides: a texture the animation names that no atlas
                  has is reported as a warning. Repeat it to add more atlases.
  --json          Print the result as JSON instead of text.
  -h, --help      Print this help and exit.

Exit codes:
  0  the animation loads (warnings do not change this)
  1  the animation does not load
  2  wrong use of the command, or a file that could not be read
`

/** What `--json` prints: the validator's result without the parsed animation, with every key always present. */
export interface ValidateReport {
    /** Whether the animation loads. */
    readonly ok: boolean
    /** Why it does not load; empty when it does. */
    readonly errors: readonly AnimationValidationIssue[]
    /** Problems that do not stop it from loading. */
    readonly warnings: readonly AnimationValidationIssue[]
    /** The texture ids the animation names; empty when the file does not load. */
    readonly textures: readonly string[]
}

interface ValidateArguments {
    readonly file: string
    readonly atlases: readonly string[]
    readonly json: boolean
}

/** A mistake in how the command was used. */
class UsageError extends Error {}

/**
 * Runs the command and resolves with its exit code; it never throws. Reports go to `io.stdout`,
 * mistakes of use and unreadable files to `io.stderr`.
 * @param argv The arguments after the program name.
 */
export async function main(argv: readonly string[], io: CliIo): Promise<number> {
    try {
        if (argv.length === 0) {
            io.stderr(USAGE)
            return EXIT_USAGE
        }
        if (argv.includes('--help') || argv.includes('-h')) {
            io.stdout(USAGE)
            return EXIT_OK
        }
        const [command, ...rest] = argv
        if (command !== 'validate') throw new UsageError(`unknown command '${command}'`)
        return await validate(parseValidateArguments(rest), io)
    } catch (error) {
        if (error instanceof UsageError) {
            io.stderr(`perseon: ${error.message}\nRun 'perseon --help' for the usage.\n`)
        } else {
            io.stderr(`perseon: ${describeError(error)}\n`)
        }
        return EXIT_USAGE
    }
}

const parseValidateArguments = (args: readonly string[]): ValidateArguments => {
    const positional: string[] = []
    const atlases: string[] = []
    let json = false
    for (let index = 0; index < args.length; index++) {
        const arg = args[index]
        if (arg === '--') {
            positional.push(...args.slice(index + 1))
            break
        }
        if (arg === '--json') {
            json = true
        } else if (arg === '--atlas' || arg.startsWith('--atlas=')) {
            const inline = arg.startsWith('--atlas=')
            const value = inline ? arg.slice('--atlas='.length) : args[++index]
            if (value === undefined || value === '' || (!inline && value.startsWith('--'))) {
                throw new UsageError("'--atlas' needs the path of an atlas file")
            }
            atlases.push(value)
        } else if (arg.startsWith('-') && arg !== '-') {
            throw new UsageError(`unknown option '${arg}'`)
        } else {
            positional.push(arg)
        }
    }
    if (positional.length === 0) throw new UsageError('no animation file given')
    if (positional.length > 1) throw new UsageError(`expected one animation file, got ${positional.length}`)
    return { file: positional[0], atlases, json }
}

const validate = async ({ file, atlases, json }: ValidateArguments, io: CliIo): Promise<number> => {
    const text = await readText(file, 'animation file', io)
    let textures: string[] | undefined
    if (atlases.length > 0) {
        textures = []
        for (const atlas of atlases) textures.push(...atlasFrames(atlas, await readText(atlas, 'atlas', io)))
    }

    const result = validateAnimationOptions(text, textures === undefined ? undefined : { textures })
    const warnings = [...result.warnings, ...(await unknownKeysOf(text, io))]
    const report: ValidateReport = result.ok
        ? { ok: true, errors: [], warnings, textures: result.textures }
        : { ok: false, errors: result.errors, warnings, textures: [] }

    io.stdout(json ? `${JSON.stringify(report, null, 2)}\n` : formatReport(report, file))
    return report.ok ? EXIT_OK : EXIT_INVALID
}

/** A warning per key of the file the schema does not know; none when the file or the schema cannot be read. */
const unknownKeysOf = async (text: string, io: CliIo): Promise<AnimationValidationIssue[]> => {
    if (io.readSchema === undefined) return []
    let schema: unknown
    let file: unknown
    try {
        schema = JSON.parse(await io.readSchema())
        file = JSON.parse(text)
    } catch {
        return []
    }
    return unknownKeys(file, schema)
}

/** The mark some editors write at the start of a UTF-8 file, which `JSON.parse` rejects. */
const BYTE_ORDER_MARK = new RegExp(`^${String.fromCharCode(0xfeff)}`)

/** The text of a file, without a byte order mark, or a message that names the file and what went wrong. */
const readText = async (path: string, what: string, io: CliIo): Promise<string> => {
    try {
        return (await io.readFile(path)).replace(BYTE_ORDER_MARK, '')
    } catch (error) {
        throw new Error(`cannot read the ${what} '${path}': ${describeReadError(error)}`, { cause: error })
    }
}

/** The names of the frames of a PixiJS atlas: the keys of its `frames` object. */
const atlasFrames = (path: string, text: string): string[] => {
    let atlas: unknown
    try {
        atlas = JSON.parse(text)
    } catch (error) {
        throw new Error(`the atlas '${path}' is not valid JSON: ${describeError(error)}`, { cause: error })
    }
    const frames = isRecord(atlas) ? atlas.frames : undefined
    if (!isRecord(frames)) throw new Error(`the atlas '${path}' has no 'frames' object`)
    return Object.keys(frames)
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value)

/** One line per problem (`warning <path> <message>`, `error <path> <message>`), warnings first, then a summary. */
const formatReport = (report: ValidateReport, file: string): string => {
    const lines = [
        ...report.warnings.map((issue) => `warning ${issue.path} ${withoutPath(issue)}`),
        ...report.errors.map((issue) => `error ${issue.path} ${withoutPath(issue)}`),
    ]
    const counts = `${count(report.errors.length, 'error')}, ${count(report.warnings.length, 'warning')}`
    lines.push(report.ok ? `ok: ${file} loads (${counts})` : `failed: ${file} does not load (${counts})`)
    return `${lines.join('\n')}\n`
}

const count = (amount: number, noun: string): string => `${amount} ${noun}${amount === 1 ? '' : 's'}`

const READ_ERRORS: Readonly<Record<string, string>> = {
    ENOENT: 'no such file',
    EISDIR: 'it is a folder',
    EACCES: 'permission denied',
    EPERM: 'permission denied',
}

const describeReadError = (error: unknown): string => {
    const code = isRecord(error) && typeof error.code === 'string' ? error.code : undefined
    return (code !== undefined ? READ_ERRORS[code] : undefined) ?? describeError(error)
}

/** The message without its own path in front: many messages of the engine already begin with it. */
const withoutPath = (issue: { path: string; message: string }): string =>
    issue.message.startsWith(`${issue.path}: `) ? issue.message.slice(issue.path.length + 2) : issue.message

const describeError = (error: unknown): string => (error instanceof Error ? error.message : String(error))
