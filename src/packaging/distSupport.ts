import { existsSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, it } from 'vitest'

/*
 * Shared switch for the tests that read the built `dist` (`src/packaging/dist*.test.ts`).
 * They run only under `pnpm test:dist`, which the gate runs right after `build`; under `pnpm test`
 * they are skipped, so a stale `dist` from an earlier build never fails or passes the source suite.
 */

/** True only under `pnpm test:dist`. */
export const distRequired = process.env.npm_lifecycle_event === 'test:dist'

/** Absolute path of a file inside `dist`. */
export const distPath = (file: string): string => fileURLToPath(new URL(`../../dist/${file}`, import.meta.url))

/** True when `dist` has been built. */
export const distBuilt = existsSync(distPath('index.js'))

/** Like `describe`, but skipped unless run under `test:dist`. Put every test that reads `dist` inside it. */
export const describeDist = (name: string, options: { timeout?: number }, body: () => void): void => {
    describe.skipIf(!distRequired)(name, options, body)
}

/** Fails under `test:dist` when `dist` is missing, instead of letting the dist tests silently find nothing. */
export const itDistExists = (name: string, body: () => void): void => {
    it.skipIf(!distRequired)(name, body)
}

/**
 * The comment every built JavaScript file must start with, assembled from `LICENSE.md` and `package.json`
 * the way the build does it. It is rebuilt here, not read back from `dist`, so the tests compare what
 * the build wrote against what the license and the manifest say.
 */
export const expectedLicenseNotice = (): string => {
    const license = readFileSync(fileURLToPath(new URL('../../LICENSE.md', import.meta.url)), 'utf8').split(/\r?\n/)
    const manifest = JSON.parse(
        readFileSync(fileURLToPath(new URL('../../package.json', import.meta.url)), 'utf8'),
    ) as {
        name: string
        version: string
    }
    const required = license.filter((line) => line.startsWith('Required Notice:'))
    const title = license
        .find((line) => line.startsWith('# '))
        ?.slice(2)
        .trim()
    const url = license.map((line) => /^<(https?:\/\/[^>\s]+)>$/.exec(line.trim())?.[1]).find(Boolean)
    if (required.length !== 1 || !title || !url) throw new Error('LICENSE.md does not have the expected notice lines')
    const lines = [`${manifest.name} v${manifest.version}`, required[0].trim(), `${title} <${url}>`]
    return ['/*!', ...lines.map((line) => ` * ${line}`), ' */'].join('\n')
}
