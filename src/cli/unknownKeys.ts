import type { AnimationValidationIssue } from '../core/serialization/validateAnimationOptions'

/*
 * The engine ignores a key it does not know, so a misspelled one (`lifeTime` for `lifetime`) loads and
 * does nothing. The validator cannot tell it apart from a key the host added on purpose; the JSON Schema
 * the package ships can, because it closes every object. This walks a file with that schema and names
 * every key that no possible shape of its object declares. It only reads the schema: it never decides
 * whether the file loads.
 */

type SchemaNode = { readonly [keyword: string]: unknown }

const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value)

/** The largest edit distance a key may be from a known one to be offered as what was meant. */
const MAX_DISTANCE = 2

/** Every possible shape of `node`: references resolved and the branches of `anyOf`, `oneOf` and `allOf` flattened. */
const shapesOf = (node: unknown, root: SchemaNode, seen: Set<unknown> = new Set()): SchemaNode[] => {
    if (!isRecord(node) || seen.has(node)) return []
    seen.add(node)
    const shapes: SchemaNode[] = []
    if (typeof node.$ref === 'string') shapes.push(...shapesOf(resolve(node.$ref, root), root, seen))
    for (const keyword of ['anyOf', 'oneOf', 'allOf']) {
        const branches = node[keyword]
        if (Array.isArray(branches)) for (const branch of branches) shapes.push(...shapesOf(branch, root, seen))
    }
    if (shapes.length === 0 || node.properties !== undefined || node.items !== undefined) shapes.push(node)
    return shapes
}

/** The node a local `$ref` (`#/definitions/Name`) points at, or nothing. */
const resolve = (ref: string, root: SchemaNode): unknown => {
    if (!ref.startsWith('#')) return undefined
    return ref
        .slice(1)
        .split('/')
        .filter((part) => part.length > 0)
        .map((part) => decodeURIComponent(part).replace(/~1/g, '/').replace(/~0/g, '~'))
        .reduce<unknown>((node, part) => (isRecord(node) ? node[part] : undefined), root)
}

/** How a key is written after its object's path: `.name`, or `['some name']` when it is not a plain name. */
const keyPath = (path: string, key: string): string =>
    /^[A-Za-z_$][\w$]*$/.test(key) ? `${path}.${key}` : `${path}['${key}']`

/** The fewest single-character insertions, deletions or substitutions that turn `a` into `b`. */
const editDistance = (a: string, b: string): number => {
    let previous = Array.from({ length: b.length + 1 }, (_, index) => index)
    for (let i = 1; i <= a.length; i++) {
        const current = [i]
        for (let j = 1; j <= b.length; j++) {
            current[j] = Math.min(
                previous[j] + 1,
                current[j - 1] + 1,
                previous[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1),
            )
        }
        previous = current
    }
    return previous[b.length]
}

/** The known key `key` most likely stands for: the same but for case, else the closest within two edits. */
const closest = (key: string, known: readonly string[]): string | undefined => {
    const lower = key.toLowerCase()
    const sameButCase = known.find((candidate) => candidate.toLowerCase() === lower)
    if (sameButCase !== undefined) return sameButCase
    let best: string | undefined
    let bestDistance = MAX_DISTANCE + 1
    for (const candidate of known) {
        const distance = editDistance(lower, candidate.toLowerCase())
        // A key as short as the distance is not a misspelling of anything.
        if (distance < bestDistance && distance < Math.min(key.length, candidate.length)) {
            best = candidate
            bestDistance = distance
        }
    }
    return best
}

const walk = (
    nodes: readonly unknown[],
    value: unknown,
    path: string,
    root: SchemaNode,
    into: AnimationValidationIssue[],
): void => {
    const shapes = nodes.flatMap((node) => shapesOf(node, root))
    if (Array.isArray(value)) {
        const items = shapes.map((shape) => shape.items).filter(isRecord)
        if (items.length > 0) value.forEach((item, index) => walk(items, item, `${path}[${index}]`, root, into))
        return
    }
    if (!isRecord(value)) return
    const objects = shapes.filter(
        (shape) => isRecord(shape.properties) || shape.additionalProperties !== undefined || shape.type === 'object',
    )
    // No shape of this place is an object: the value is wrong in a way the validator reports, not a key to name.
    if (objects.length === 0) return
    const known = [
        ...new Set(objects.flatMap((shape) => (isRecord(shape.properties) ? Object.keys(shape.properties) : []))),
    ]
    const maps = objects.map((shape) => shape.additionalProperties).filter(isRecord)
    // An object the schema leaves open takes any key.
    const open = objects.some(
        (shape) => shape.additionalProperties === undefined || shape.additionalProperties === true,
    )
    for (const [key, child] of Object.entries(value)) {
        const childPath = keyPath(path, key)
        if (known.includes(key)) {
            const properties = objects
                .map((shape) => (isRecord(shape.properties) ? shape.properties[key] : undefined))
                .filter(isRecord)
            walk(properties, child, childPath, root, into)
        } else if (maps.length > 0) {
            // A name the file chose (an event, a point force): written as the engine writes an id.
            walk(maps, child, `${path}['${key}']`, root, into)
        } else if (!open) {
            const meant = closest(key, known)
            into.push({
                path: childPath,
                message: `unknown key '${key}': the engine ignores it${meant === undefined ? '' : `; did you mean '${meant}'?`}`,
            })
        }
    }
}

/**
 * One warning per key of `file` that no possible shape of its object declares in `schema`, in the order
 * they are met. Paths are written as the engine writes them (`emitters[0].particles.lifeTime`). Gives no
 * warning, and does not throw, when the schema or the file cannot be walked.
 */
export const unknownKeys = (file: unknown, schema: unknown): AnimationValidationIssue[] => {
    if (!isRecord(schema)) return []
    const found: AnimationValidationIssue[] = []
    try {
        walk([schema], file, '', schema, found)
    } catch {
        // A file nested deeper than the stack allows: the validator says what is wrong with it.
        return []
    }
    return found.map((issue) => ({ ...issue, path: issue.path.replace(/^\./, '') }))
}
