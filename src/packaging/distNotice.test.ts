import { readdirSync, readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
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
