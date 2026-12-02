import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { expect, test } from 'vitest'
import type { IRendererCapabilities } from '../core/rendering/rendererCapabilities'
import type { WebGLStage, WebGLStageBackend, WebGLStageOptions } from './index'

/*
 * The surface the Canvas 2D fallback adds to the `/webgl` entry, which is types and members and no new value:
 * `WebGLStageBackend` (`'webgl' | 'canvas2d'`), the `backend` option of `WebGLStageOptions`, `stage.backend` and
 * `stage.capabilities`. Compile-time only, like `publicSurface.types.test.ts` (`Equal` instead of `expectTypeOf`):
 * a missing or diverging name fails `pnpm typecheck`.
 *
 * The test at the bottom does run: a type that leaves through `export type` must be named in the entry for a
 * host to import it, and `index.test.ts` (which lists the values and so does not change) cannot see that.
 */
type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false
const same = <Check extends true>(): Check | void => {}

same<Equal<WebGLStageBackend, 'webgl' | 'canvas2d'>>()
// The option takes the two backends and `'auto'`, and is optional: a stage with no options is `'auto'`.
same<Equal<WebGLStageOptions['backend'], 'auto' | 'webgl' | 'canvas2d' | undefined>>()
same<Equal<{ backend: 'auto' } extends WebGLStageOptions ? true : false, true>>()
// eslint-disable-next-line @typescript-eslint/no-empty-object-type
same<Equal<{} extends WebGLStageOptions ? true : false, true>>()
// What came out is never `'auto'`, and it is read-only.
same<Equal<WebGLStage['backend'], WebGLStageBackend>>()
same<Equal<WebGLStage['capabilities'], IRendererCapabilities>>()
// @ts-expect-error `backend` is read-only
const assign = (stage: WebGLStage): void => void (stage.backend = 'webgl')
void assign
// @ts-expect-error `'auto'` is what is asked, not what comes out
const asked: WebGLStageBackend = 'auto'
void asked
// @ts-expect-error no other backend exists
const other: WebGLStageOptions = { backend: 'webgpu' }
void other

test('the entry names the type of the backend, so a host can import it', () => {
    const source = readFileSync(fileURLToPath(new URL('./index.ts', import.meta.url)), 'utf8')

    expect(source).toMatch(/export type \{[^}]*\bWebGLStageBackend\b[^}]*\} from '\.\/WebGLStage'/)
})
