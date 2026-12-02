/*
 * The parts of Phaser the adapter uses, described with interfaces of its own instead of Phaser's typings. A real
 * Phaser `Scene`, `Container`, `Layer`, `TextureManager` and `Frame`, of Phaser 3 or 4, fit them without a cast.
 *
 * Why not Phaser's own types: its declarations add a global `Phaser` namespace, those of Phaser 3 and 4 cannot
 * live in one program, and naming them here would make the published declarations of this entry require Phaser
 * to resolve. Nothing in this folder imports `phaser`, at runtime or as a type.
 */

/** An event emitter of Phaser (its `EventEmitter`): the scene's events and the texture manager are ones. */
export interface PhaserEventsLike {
    /** Calls `fn` every time `event` is emitted, with `context` as `this`. */
    on(event: string, fn: (...args: never[]) => void, context?: unknown): unknown
    /** Stops calling `fn` for `event`; the same `fn` and `context` that were given to `on`. */
    off(event: string, fn?: (...args: never[]) => void, context?: unknown): unknown
}

/** A frame of a Phaser texture (its `Frame`): one region of its image. */
export interface PhaserFrameLike {
    /** The name of the frame in its texture: the id of the atlas, or `__BASE` for the whole image. */
    readonly name: string
    /** Width of the region in the image, after trimming. */
    readonly width: number
    /** Height of the region in the image, after trimming. */
    readonly height: number
    /** Width of the frame before it was trimmed: the size an image draws it at. */
    readonly realWidth: number
    /** Height of the frame before it was trimmed. */
    readonly realHeight: number
    /** Whether the atlas gave the frame a pivot of its own (`pivot` or `anchor` in its JSON). */
    readonly customPivot: boolean
    /** The texture the frame belongs to; `null` once that texture was removed. */
    readonly texture: {
        /** The key the texture is stored under in the texture manager. */
        readonly key: string
    } | null
    /** The image source behind the frame; `null` once its texture was removed, when drawing the frame fails. */
    readonly source: unknown
}

/** A texture of Phaser (its `Texture`), as the adapter reads it. */
export interface PhaserTextureLike {
    /** The image (or canvas) the texture was made from. */
    getSourceImage(): unknown
    /** The frame called `name`, or the whole image when no name is given. */
    get(name?: string): PhaserFrameLike
}

/** The texture manager of a Phaser game (`scene.sys.textures`), which all the scenes of the game share. */
export interface PhaserTextureManagerLike extends PhaserEventsLike {
    /** Whether a texture is stored under `key`. */
    exists(key: string): boolean
    /** The texture stored under `key`. */
    get(key: string): PhaserTextureLike
    /** The frame `frame` of the texture `key` (its whole image when `frame` is omitted), or `undefined` if there is no such texture. */
    getFrame(key: string, frame?: string): PhaserFrameLike | undefined
    /** Adds a texture made of `source` and the frames of `data`, a TexturePacker "JSON hash", under `key`. */
    addAtlasJSONHash(key: string, source: HTMLImageElement, data: object): unknown
    /** Destroys the texture stored under `key` and emits `removetexture`. */
    remove(key: string): unknown
    /** Stores the texture of `currentKey` under `newKey`; whether there was one to move. */
    renameTexture(currentKey: string, newKey: string): boolean
}

/** What Phaser keeps as the renderer of a game (`scene.sys.renderer`): `null` in a game of type `HEADLESS`. */
export interface PhaserRendererLike {
    /** `1` for Canvas, `2` for WebGL: Phaser's `CANVAS` and `WEBGL`. */
    readonly type: number
    /** On the Canvas renderer, the composite operation of each blend mode, by its number. */
    readonly blendModes?: readonly unknown[]
}

/** A game object of Phaser, as far as the adapter uses one. */
export interface PhaserGameObjectLike {
    /** The scene the object belongs to; `undefined` once it was destroyed. */
    readonly scene: unknown
    /** Whether the object, and what it holds, is drawn. */
    visible: boolean
    /** Destroys the object. */
    destroy(): void
}

/** A Phaser `Container`: where a playback can be mounted, and what the adapter draws with. */
export interface PhaserContainerLike extends PhaserGameObjectLike {
    /** Horizontal position, in the coordinates of its parent. */
    x: number
    /** Vertical position, in the coordinates of its parent. */
    y: number
    /** The children, in the order they are drawn. */
    readonly list: unknown[]
    /** Adds `child` on top of the others. */
    add(child: unknown): unknown
    /** Takes `child` out of the container. */
    remove(child: unknown): unknown
}

/** A Phaser `Layer`: a display list of its own, where a playback can be mounted. */
export interface PhaserLayerLike extends PhaserGameObjectLike {
    /** The children, in the order they are drawn. */
    readonly list: unknown[]
    /** Adds `child` to the layer. */
    add(child: unknown): unknown
}

/** A Phaser `Scene`: what the adapter is built over, and the parent a playback can be mounted in directly. */
export interface PhaserSceneLike {
    /** The systems of the scene. */
    readonly sys: {
        /** The events of the scene: `postupdate`, `shutdown`, `destroy`. */
        readonly events: PhaserEventsLike
        /** The scene's display list, where the objects shown directly on the scene are. */
        readonly displayList: object
        /** The texture manager of the game. */
        readonly textures: PhaserTextureManagerLike
        /** The renderer the game draws with; `null` in a game that does not draw. */
        readonly renderer: PhaserRendererLike | null
    }
    /** The factory of game objects that are not added to the scene. */
    readonly make: {
        /** Makes a `Container`; with `addToScene` false, it is on no display list. */
        container(config: object, addToScene?: boolean): PhaserContainerLike
        /** Makes an `Image`; with `addToScene` false, it is on no display list. */
        image(config: object, addToScene?: boolean): PhaserGameObjectLike
    }
}

/** Where a playback can be mounted: the scene itself, a `Container` or a `Layer` of the same scene. */
export type PhaserParent = PhaserSceneLike | PhaserContainerLike | PhaserLayerLike

/**
 * What the adapter uses of the containers it makes, beyond `PhaserContainerLike`. Not exported by the entry: these
 * are members a host has no reason to call through the adapter.
 */
export interface PhaserContainer extends PhaserContainerLike {
    /** The scene the container belongs to; `undefined` once it was destroyed. */
    readonly scene: PhaserSceneLike | undefined
    /** The container this one is a child of, or `null`. */
    readonly parentContainer: PhaserContainer | null
    /** The blend mode, as Phaser numbers them; in WebGL it overrides the one of each child. */
    blendMode: number
    /** Moves `child` to `index` in `list`; throws when `index` is out of the list. */
    moveTo(child: unknown, index: number): unknown
    /** Stops calling `fn` for `event` (the container is an event emitter). */
    off(event: string, fn?: (...args: never[]) => void, context?: unknown): unknown
    /** Puts the container on the display list of its scene. */
    addToDisplayList(): unknown
    /** Takes the container off the display list (of the scene or of a layer) it is on. */
    removeFromDisplayList(): unknown
    /** The listener Phaser 3.80 and later register on each child in `add`, which `remove` does not take off. */
    readonly onChildDestroyed?: (...args: never[]) => void
}

/** What the adapter writes on each Phaser `Image` it draws a particle with. */
export interface PhaserImage {
    /** Horizontal position: a plain field in Phaser. */
    x: number
    /** Vertical position: a plain field in Phaser. */
    y: number
    /** Horizontal scale. */
    scaleX: number
    /** Vertical scale. */
    scaleY: number
    /** Rotation, in radians; Phaser wraps it to [-π, π). */
    rotation: number
    /** Opacity; Phaser clamps it to [0, 1]. */
    alpha: number
    /** Color multiplied over the texture; setting it writes the four corners. */
    tint: number
    /** The tint of the top-left corner: a plain field, which `tint` writes along with the other three. */
    readonly tintTopLeft: number
    /** Horizontal origin as a fraction of the width: a plain field. */
    readonly originX: number
    /** Vertical origin as a fraction of the height: a plain field. */
    readonly originY: number
    /** Whether the image is drawn. */
    visible: boolean
    /** The container the image is in. */
    readonly parentContainer: unknown
    /** The blend mode, as Phaser numbers them; the Canvas renderer reads this one. */
    blendMode: number
    /** The frame drawn. */
    readonly frame: PhaserFrameLike
    /** Draws `frame`, resizing the image to it when `updateSize`, and taking its pivot as the origin when `updateOrigin`. */
    setFrame(frame: PhaserFrameLike, updateSize: boolean, updateOrigin: boolean): unknown
    /** Sets the origin and recomputes it in pixels. */
    setOrigin(x: number, y: number): unknown
    /** Recomputes the origin in pixels from the fractions and the size. */
    updateDisplayOrigin(): unknown
    /** Destroys the image. */
    destroy(): void
}
