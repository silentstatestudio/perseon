import { readdirSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { describeDist, distPath as dist, expectedLicenseNotice } from './distSupport'

/*
 * The license asks that whoever receives a copy of any part of the software also receives its terms and
 * the `Required Notice:` line. A bundle of the engine is such a copy, so every built JavaScript file
 * starts with that notice in a `/*!` comment, the form that bundlers and minifiers keep. Reads `dist`, so
 * it runs only under `pnpm test:dist`.
 */

/** Every `.js` and `.cjs` under `dist`, relative to it. */
const scripts = (directory = ''): string[] =>
    readdirSync(dist(directory), { withFileTypes: true }).flatMap((entry) => {
        const relative = directory === '' ? entry.name : `${directory}/${entry.name}`
        if (entry.isDirectory()) return scripts(relative)
        return /\.c?js$/.test(entry.name) ? [relative] : []
    })

describeDist('the license notice of the built package', { timeout: 30_000 }, () => {
    const files = scripts()
    const notice = expectedLicenseNotice()

    it('finds the built files', () => {
        expect(files.length).toBeGreaterThan(0)
    })

    it('carries the required notice, the version and the license URL', () => {
        const license = readFileSync(dist('../LICENSE.md'), 'utf8')
        const required = license.split(/\r?\n/).filter((line) => line.startsWith('Required Notice:'))
        const { version } = JSON.parse(readFileSync(dist('../package.json'), 'utf8')) as { version: string }
        expect(required).toHaveLength(1)
        expect(notice).toContain(required[0])
        expect(notice).toContain(`v${version}`)
        expect(notice).toContain('https://polyformproject.org/licenses/perimeter/')
    })

    for (const file of files) {
        it(`${file} starts with the license notice`, () => {
            expect(readFileSync(dist(file), 'utf8').startsWith(`${notice}\n`)).toBe(true)
        })
    }
})

/*
 * The command line is not built: `bin/perseon.mjs` is written by hand, so the notice the build prepends cannot
 * reach it, and a shebang has to be the first line. It carries the same notice right below the shebang, except
 * for the version in its first line, which a hand-written file would have to repeat at every release. Reads
 * source files only, so it runs with the ordinary `test` script.
 */
describe('the license notice of the command line', () => {
    const bin = readFileSync(new URL('../../bin/perseon.mjs', import.meta.url), 'utf8')
    const { name } = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')) as {
        name: string
    }
    const [open, , ...rest] = expectedLicenseNotice().split('\n')
    const notice = [open, ` * ${name}`, ...rest].join('\n')

    it('starts with the shebang, and the notice follows on the next line', () => {
        expect(bin.startsWith(`#!/usr/bin/env node\n${notice}\n`)).toBe(true)
    })
})
