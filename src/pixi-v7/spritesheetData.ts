/**
 * The atlas `.json` a particle atlas's `load` accepts, written out here because PixiJS 6 and 7
 * name it `ISpritesheetData` and PixiJS 8 `SpritesheetData`: importing any of those names would
 * break the declarations for another major. Structurally the same as all of them.
 */
export interface PixiV7SpritesheetData {
    /**
     * The frames of the atlas, keyed by frame id: the ids a scene's `texture.source` names.
     * Each entry is laid out as in Pixi's spritesheet JSON. `frame` is the frame's rectangle
     * in the sheet image, with `x`, `y`, `w` and `h` in pixels. `sourceSize` is the sprite's
     * size before trimming and `spriteSourceSize` the rectangle the frame occupies inside it.
     * `trimmed` and `rotated` say whether the frame was trimmed or rotated when packed.
     * `anchor` is the frame's default anchor (particles use their own anchor instead) and
     * `borders` its 9-slice borders (`left`, `top`, `right`, `bottom`).
     */
    frames: Record<
        string,
        {
            frame: { x: number; y: number; w: number; h: number }
            trimmed?: boolean
            rotated?: boolean
            sourceSize?: { w: number; h: number }
            spriteSourceSize?: { x: number; y: number; w?: number; h?: number }
            anchor?: { x: number; y: number }
            borders?: { left: number; top: number; right: number; bottom: number }
        }
    >
    /** Named animations: each name maps to the ordered list of frame ids that make it up. */
    animations?: Record<string, string[]>
    /**
     * Metadata about the sheet and its image, as in Pixi's spritesheet format. Only `scale`
     * is required.
     */
    meta: {
        /** Name of the tool that packed the sheet. */
        app?: string
        /** Pixel format of the sheet image, as the packing tool reports it. */
        format?: string
        /** Named frame ranges, each with a first (`from`) and last (`to`) frame number and a `direction`. */
        frameTags?: { from: number; name: string; to: number; direction: string }[]
        /** File name or URL of the sheet image. `load` does not read it: the image is its own argument. */
        image?: string
        /** Layer information from the packing tool: a name, blend mode and opacity per layer. */
        layers?: { blendMode: string; name: string; opacity: number }[]
        /** Resolution of the sheet image, as a number or a numeric string. Pixi reads it with `parseFloat`. */
        scale: number | string
        /** Size of the sheet image in pixels. */
        size?: { w: number; h: number }
        /**
         * Named slices defined in the packing tool, each with a `color` and a list of `keys`;
         * each key has a `frame` number and a `bounds` rectangle (`x`, `y`, `w`, `h`).
         */
        slices?: {
            color: string
            name: string
            keys: { frame: number; bounds: { x: number; y: number; w: number; h: number } }[]
        }[]
        /** Other sheets of the same multi-pack set. `load` does not follow them; load each sheet into its own atlas. */
        related_multi_packs?: string[]
        /** Version of the packing tool or format that wrote the sheet. */
        version?: string
    }
}
