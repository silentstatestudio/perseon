/** A point, in pixels. */
export type PointValue = {
    /** Horizontal coordinate, in pixels. */
    x: number
    /** Vertical coordinate, in pixels. It grows downward on screen. */
    y: number
}

/** A direction and a size. */
export interface VectorValue {
    /** In radians: 0 points along +x, and a positive angle turns toward +y (down, on screen). */
    angle: number
    /** The size of the vector, in the unit of the field that holds it (for example pixels per second for a velocity). */
    magnitude: number
}

/** A rectangle given by its center, its size and an optional rotation about the center. */
export interface RectangleArea {
    /** Center of the rectangle, in pixels. */
    center: PointValue
    /** Size along the rectangle's own x axis, in pixels. */
    width: number
    /** Size along the rectangle's own y axis, in pixels. */
    height: number
    /** In radians. */
    rotation?: number
}

/** A filled circle. */
export interface CircleArea {
    /** Center of the circle, in pixels. */
    center: PointValue
    /** Radius, in pixels, 0 or more. In a config a negative radius is a `PerseonConfigError`; through `option().set` it is clipped to 0. */
    radius: number
}

/** A ring: the band between two concentric circles. */
export interface RingArea {
    /** Center of the ring, in pixels. */
    center: PointValue
    /** Radius of the empty middle, in pixels, 0 or more. It must not exceed `outerRadius`. */
    innerRadius: number
    /** Radius of the outer edge, in pixels. It must be at least `innerRadius`. */
    outerRadius: number
}

/** A capsule (pill): a segment widened by `radius`, with a round cap at each end. */
export interface CapsuleArea {
    /** Center of the capsule, in pixels. */
    center: PointValue
    /** Radius of the round ends and half the width of the body, in pixels. */
    radius: number
    /** Total length from end to end, caps included, in pixels. At `2 * radius` or less it is a circle. */
    length: number
    /** In radians. */
    rotation?: number
}

/** A closed polygon of at least 3 points. */
export interface PolygonArea {
    /** The vertices, in pixels, in order around the outline. */
    points: PointValue[]
}

/** An area: a rectangle, a circle, a ring, a capsule or a polygon, told apart by their fields. */
export type ShapeArea = RectangleArea | CircleArea | RingArea | CapsuleArea | PolygonArea
