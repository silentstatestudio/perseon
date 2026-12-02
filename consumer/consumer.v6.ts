// What a host on PixiJS 6 writes against the built package (`npm run test:consumer`): `pixi.js`
// resolves to the v6 copy through `tsconfig.v6.json`. The declarations of PixiJS 6 itself do not pass a
// library check, so this one runs with `skipLibCheck`; that the built `.d.ts` take from `pixi.js` only
// what v6 exports is checked by `src/packaging/distDeclarations.test.ts`.
import type { Container, ISpritesheetData, Texture, Ticker } from 'pixi.js'
import { Perseon, PixiV6ParticleAtlas } from '@silentstatestudio/perseon/pixi-v6'
import type { PixiV6SpritesheetData } from '@silentstatestudio/perseon/pixi-v6'

declare const image: Texture
declare const ticker: Ticker
declare const world: Container

// A spritesheet as PixiJS 6 types it (`meta.scale` is a string there) is what the atlas takes.
const data: ISpritesheetData & PixiV6SpritesheetData = {
    frames: { spark: { frame: { x: 0, y: 0, w: 8, h: 8 } } },
    animations: { sparks: ['spark'] },
    meta: { scale: '1' },
}
const numericScale: PixiV6SpritesheetData = {
    frames: { spark: { frame: { x: 0, y: 0, w: 8, h: 8 } } },
    meta: { scale: 1 },
}

const atlas = new PixiV6ParticleAtlas()
export const loaded = atlas.load(image, data)
export const reloaded = atlas.load('atlas.png', numericScale)
export const destroyed: Promise<void> = atlas.destroy()

const perseon = new Perseon({ ticker })
export const animation = perseon.createAnimation({
    formatVersion: 3,
    emitters: [{ id: 'a', emission: { count: 2 }, particles: { texture: 'spark', lifetime: 1 } }],
})
export const playback = animation.play({ parent: world, x: 0, y: 0 })
