// What a host on PixiJS 7 writes against the built package (`npm run test:consumer`): `pixi.js`
// resolves to the v7 copy through `tsconfig.v7.json`, and the declarations are checked
// (`skipLibCheck: false`), so a type the built `.d.ts` takes from `pixi.js` that v7 does not export fails here.
import type { ISpritesheetData, Texture } from 'pixi.js'
import { PixiV7ParticleAtlas } from '@silentstatestudio/perseon/pixi-v7'
import type { PixiV7SpritesheetData } from '@silentstatestudio/perseon/pixi-v7'

declare const image: Texture

const data: ISpritesheetData & PixiV7SpritesheetData = {
    frames: { spark: { frame: { x: 0, y: 0, w: 8, h: 8 }, anchor: { x: 0.5, y: 0.5 } } },
    animations: { sparks: ['spark'] },
    meta: { scale: 1, image: 'atlas.png' },
}

export const loaded = new PixiV7ParticleAtlas().load(image, data)
