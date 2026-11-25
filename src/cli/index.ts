import { readFile } from 'node:fs/promises'
import { main } from './main'
import type { CliIo } from './main'

export { main, USAGE, EXIT_OK, EXIT_INVALID, EXIT_USAGE } from './main'
export type { CliIo, ValidateReport } from './main'

/** The machine the command runs on: the file system and the process streams. */
const nodeIo = (schema: URL | string | undefined): CliIo => ({
    readFile: (path) => readFile(path, 'utf8'),
    ...(schema === undefined ? {} : { readSchema: () => readFile(schema, 'utf8') }),
    stdout: (text) => void process.stdout.write(text),
    stderr: (text) => void process.stderr.write(text),
})

/**
 * Runs the command with the arguments of this process and resolves with its exit code, which the caller
 * sets on `process.exitCode` so the output is written out before the process ends.
 * @param argv The arguments after the program name.
 * @param schema Where the JSON Schema the package ships is, for the warnings about unknown keys. The `bin`
 *   gives it, next to itself; without it the command gives no such warning.
 */
export const run = (argv: readonly string[] = process.argv.slice(2), schema?: URL | string): Promise<number> =>
    main(argv, nodeIo(schema))
