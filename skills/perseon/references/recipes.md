# Recipes

Twelve complete effects to start from, in [recipes/](recipes/). Each one is an example Perseon Particle Studio
exported, with the editor's defaults and noise taken out, and each one loads with zero errors and zero
warnings against its atlas. Copy the closest one, then change it ([the workflow](../SKILL.md#the-workflow)).

Every recipe declares three globals the game can set at run time, with a default of 1 (except `Angle`, 5.5). Nine of them share
the same three: `Intensity` (0 to 2) drives how many particles are born, `Speed` (0.5 to 2) multiplies the
speeds and `Size` (0.5 to 2) multiplies the sizes. Three have their own: `rain` has `Intensity`, `Speed` and
`Angle` (its slant, from -30 to 30), `waterfall` has `Width`, `Turbulence` and `Mist`, and `fireworks` has
`Gravity`, `Intensity` and `Size`. Most emission numbers are Linked to a global through a straight curve:
`"rate": { "sourceParameterId": "Intensity", "transferFunction": { "points": [{ "x": 0, "y": 0 }, { "x": 2, "y": 140 }], ... } }`
gives 70 particles a second at the default intensity, and 140 at the top. To change the density in the
file, change the `y` of the last point; to change it in the game, set the global.

Several recipes include a large, faint, additive glow (`Ground Light`, `Spout Glow`, `Arc Glow`, `Soft Glow`,
`Afterglow`) that lights the area around the effect. Delete that emitter for a plainer effect.

## Which one

| Recipe | What it looks like | Kind | Emitters (back to front) |
| --- | --- | --- | --- |
| `campfire` | A fire on the ground: a faint ground glow, additive flames, dark smoke, floating embers and bursts of sparks | continuous | Ground Light, Flames, Black Smoke, Loose Sparks, Spark Burst |
| `coinFountain` | Coins shot upward that fall back, with a glow at the spout and star sparkles | continuous | Spout Glow, Coin Rims, Coins, Star Sparkles |
| `confettiBurst` | A pop, then mixed confetti shapes that fly up, slow down and rain down, and glitter | burst | Pop, Confetti, Confetti Puff, Glitter |
| `electricSpark` | Crackling sparks in every direction, a glow and a flicker at the source, and light smoke | continuous | Arc Glow, Smoke, Crackle, Electric Sparks, Arc Core |
| `fireExplosion` | A flash, a shockwave, a fireball, radial sparks, debris and smoke that lingers | burst | Residual Smoke, Afterglow, Fire Heart, Fire Core, Shockwave, Radial Sparks, Debris, Flash |
| `magicAura` | A rising ring, rising motes and sparkles, sparkling motes and a soft glow around a point | continuous | Aura Base, Soft Glow, Rising Ring, Aura Rise, Magic Motes |
| `magicExplosion` | A flash, motes and sparks thrown out in every direction, expanding shockwave rings and glimmers | burst | Magic Afterglow, Shockwave Ring, Magic Motes, Magic Sparks, Glimmers, Magic Flash |
| `rain` | Full-screen rain in four depths that dies on the ground, with splashes and a ground mist | continuous | Ground Mist, Rain Far, Splashes Far, Rain Curtain, Splashes, Rain Near, Splashes Near, Rain Close |
| `snow` | Full-screen snow in three depths drifting down, swaying, dying below the scene | continuous | Snow Far, Snowflakes, Snow Near |
| `thruster` | A rocket exhaust pointing down: haze, colored tail, core, sparks and a glow at the nozzle | continuous | Haze, Color Tail, Thruster Core, Sparks, Nozzle Glow |
| `waterfall` | A curtain of falling water with threads and droplets, spray where it lands and a drifting mist | continuous | Water Mist, Water Body, Water Fall, Water Threads, Water Impact |
| `fireworks` | One firework shell: a flash, then stars, comets and glitter thrown in every direction that fall under gravity | burst | Firework Flash, Firework Stars, Firework Comets, Firework Glitter |

A **continuous** effect emits by `emission.rate` and runs until the game calls `stop()`. A **burst** emits
by `emission.count` once and ends by itself when its last particle dies. Some continuous recipes also
contain repeating bursts (`campfire`'s Spark Burst, `electricSpark`'s Electric Sparks, Crackle and Arc Core): a `count` with
`playback.repeat` at 1000000 (forever) and a Range `playback.interval` between them.

## The usual variations

| I want it... | Change |
| --- | --- |
| Denser | `emission.rate` (or the `y` of the last point of its `Intensity` curve); for a burst, `emission.count`. Raise `capacity.maxAlive` to match, about rate x lifetime x 1.5 |
| Sparser | The same numbers, lower |
| Faster | `kinetics.velocity.magnitude` (a Range: raise both ends), at most 10000 |
| Slower, floatier | Lower `kinetics.velocity.magnitude` and `kinetics.acceleration`, raise `lifetime` so it still travels as far |
| Bigger | `scale.value` (1 is the texture's own size), and widen `kinetics.position` (its `radius`, or `width` and `height`) |
| Another color | `color.value`: a number `0xRRGGBB` in decimal, or the colors of its `stops` (`[position, color]`, position 0 at birth, 1 at death) |
| Fall | `kinetics.acceleration` with `angle` 1.5708 and a `magnitude` of 200 to 1000 (`coinFountain`, `confettiBurst`) |
| Rise | `kinetics.acceleration` with `angle` 4.7124 (`campfire`'s flames), and `kinetics.velocity.angle` around 4.7124 |
| Spray in a cone | `kinetics.velocity.angle` as a Range around the direction: up is 4.45 to 4.97, every direction is 0 to 6.2831 |
| Glow | `blendMode` `add`, on a dark background |
| Fade in and out | `alpha.value` linked to `lifeProgress`: points `0 → 0`, `0.15 → 1`, `1 → 0` |
| Die when it touches a zone | Declare a region at the root (`regions`, with `id` and `area`) and give the layer `kill` with that `regionId` and `behavior` `inside` (`rain`, `snow`). `outside` kills it once it leaves the zone instead |
| Start already full | `initialState.simulateTime`, in seconds (`snow` simulates 18) |
| Last longer, or loop a burst | `emission.duration` for a rate; `playback.repeat` and `playback.interval` for a burst |
| Feel the wind | Root `externalForces.wind` (`angle`, `magnitude`) and `windFactor` 1 in the layer's `externalForces` |

Areas of `kinetics.position` and of a region are one of: a rectangle (`center`, `width`, `height`,
optional `rotation`), a circle (`center`, `radius`), a ring (`center`, `innerRadius`, `outerRadius`), a
capsule (`center`, `radius`, `length`, optional `rotation`) or a polygon (`points`).

## Each recipe

### campfire

Placed with its base about 160 pixels below the play point. A faint glow lies on the ground; the flames are
additive circles of two sizes (a wide one and a narrow, hotter one) rising (`kinetics.velocity.angle` 4.45
to 4.97, `kinetics.acceleration` 140 up) with a color gradient from pale yellow to deep red over their life;
smoke is drawn behind them with `normal` blending. Loose Sparks picks, at random, a dot, a small spark or a
sparkle, and Spark Burst throws short additive lines in a fan every one to two seconds. To make it a torch,
narrow the flames' `position` and lower their `rate`; for a bonfire, widen it and raise `Intensity`.

Textures: `graphic.circle|128|1|0|100`, `graphic.circle|56|1|0|100`, `graphic.circle|36|1|0|100`,
`graphic.circle|64|1|0|100`, `graphic.circle|8|1|0|40`, `graphic.spark|12|1|0|20`,
`graphic.sparkle|24|1|0|30`, `graphic.line|16|0|2|20`.

### coinFountain

Coins born in a small circle 230 pixels below the play point, shot upward at 560 to 740 pixels a second
and pulled back by an acceleration of 1000 down (the maximum). Each coin is two layers, a gold face and a
darker rim (Coins and Coin Rims, with the same motion), and a sine modulator on `scale.value.x` makes them
spin; a glow sits at the spout and star sparkles flicker around. For a single burst of coins, replace the
Coins and Coin Rims `emission` by a `count` (20 to 40), drop the `initialState`, spread
`kinetics.velocity.angle` wider (3.8 to 5.6) so they fan out, and for a burst from a chest or a pickup lower
the speed to about 300 to 500 with an acceleration of about 900, so the coins stay within a few hundred
pixels.

Textures: `graphic.circle|220|1|0|100`, `graphic.circle|32|1|0|0`, `graphic.circle|22|1|0|0`,
`graphic.circle|25|1|0|0`, `graphic.circle|17|1|0|0`, `graphic.sparkle|30|1|0|10`.

### confettiBurst

A pop (a flash and a sparkle) and then three emitters that fire together: Confetti, Confetti Puff (a
smaller second wave, after 0.14 seconds) and Glitter. The confetti emitters have nine layers (squares,
triangles, a diamond, a dot and strips), picked at random for each particle, all with the same motion: up
to 190 shot up at 1050 to 1900 pixels a second, slowed by the animation's damping (`dampingFactor` 1) and
pulled down by an acceleration. Each layer has its own color. To add a shape, copy one entry of
`particles.values`.

Textures: `graphic.circle|220|1|0|100`, `graphic.sparkle|70|1|0|30`, `graphic.square|16|1|0|0`,
`graphic.square|12|1|0|0`, `graphic.triangle|15|1|0|0`, `graphic.triangle|11|1|0|0`,
`graphic.diamond|13|1|0|0`, `graphic.circle|9|1|0|0`, `graphic.line|26|0|4|0`,
`graphic.line|20|0|3|0`, `graphic.sparkle|14|1|0|0`.

### electricSpark

Short-lived additive sparks (most live well under a second) in every direction, rotated along their velocity
(`rotation.value` linked to `velocityAngle`) and stretched by their speed (`scale.value.x` linked to
`velocityMagnitude`). Electric Sparks, Crackle and Arc Core are repeating bursts at a random interval; Arc Core
flickers at the source, behind a steady glow and a little smoke. For a hit spark, keep only Electric Sparks
and turn it into a single burst.

Textures: `graphic.circle|256|1|0|100`, `graphic.circle|64|1|0|100`, `graphic.spark|26|1|0|10`,
`graphic.circle|5|1|0|30`, `graphic.circle|128|1|0|100`, `graphic.spark|18|1|0|15`,
`graphic.circle|34|1|0|100`.

### fireExplosion

All bursts, one after another: the flash, the shockwave ring and the afterglow almost at once, the fire
core, the fire heart, the radial sparks and the debris after 0.01 to 0.05 seconds (`playback.startDelay`),
the smoke after 0.35. The animation's damping (0.35) slows everything that has a `dampingFactor`. For a
bigger blast, raise the `y` of the `count` curves and the `velocity.magnitude` of Fire Core and Radial
Sparks.

Textures: `graphic.circle|64|1|0|100`, `graphic.circle|128|1|0|100`, `graphic.circle|128|0|3|30`,
`graphic.spark|32|1|0|15`, `graphic.triangle|12|1|0|10`, `graphic.triangle|7|1|0|10`,
`graphic.square|9|1|0|10`, `graphic.square|5|1|0|10`, `graphic.diamond|10|1|0|10`,
`graphic.diamond|6|1|0|10`.

### magicAura

A ring that rises from below the play point every 1 to 1.5 seconds (two layers, one thick and one thin),
motes and sparkles rising from a band below it, motes around the center and a large soft glow, with a
faint glow at the base. All additive. Change the mood with the `color` of each layer.

Textures: `graphic.circle|128|1|0|100`, `graphic.circle|256|1|0|100`, `graphic.circle|128|0|5|40`,
`graphic.circle|128|0|2|40`, `graphic.circle|6|1|0|40`, `graphic.sparkle|18|1|0|20`,
`graphic.circle|12|1|0|60`, `graphic.circle|6|1|0|30`, `graphic.sparkle|32|1|0|20`.

### magicExplosion

A flash and a glow at the play point, motes and sparks thrown out in every direction, glimmers that drift
up afterwards (0.3 seconds later), and four rings that grow and fade, each drawn from one of four ring
layers of different thickness. For a smaller spell, lower the motes' `count` and `velocity.magnitude`.

Textures: `graphic.circle|256|1|0|100`, `graphic.circle|128|0|4|40`, `graphic.circle|128|0|2|40`,
`graphic.circle|128|0|22|100`, `graphic.circle|128|0|4|60`, `graphic.circle|12|1|0|60`,
`graphic.circle|6|1|0|30`, `graphic.sparkle|32|1|0|20`, `graphic.spark|28|1|0|15`,
`graphic.sparkle|22|1|0|20`, `graphic.circle|128|1|0|100`.

### rain

Four depths of drops, far to close, each its own emitter: the farther, the smaller and slower (1080 to
1140 pixels a second for Rain Far, 1600 to 1700 for Rain Curtain, 2300 to 2500 for Rain Near and 3800 to
4200 for the rare, large Rain Close). A drop is a stretched spark born in a strip about 1850 pixels wide
above the play point, falling slightly to the right, rotated along its velocity, and killed `inside` one
of three regions (`Far Ground`, `Middle Ground`, `Near Ground`) whose top edges sit at different heights,
so that the nearer the rain, the lower it lands. Each depth has its own splashes (sparks, droplets and
small rings) on a band just above its ground: they are not born where a drop dies. A faint mist drifts
along the ground. The global `Angle` slants the rain: it shifts the horizontal range of the drops and
their velocity angle together, so the rain still covers the screen. Play it at the center of the screen.
For another look, change a depth's `color`, `rate` and `scale`; to move the ground, move the regions'
`center`.

Textures: `graphic.circle|480|1|0|100`, `graphic.spark|16|1|0|40`, `graphic.spark|8|1|0|30`,
`graphic.spark|34|1|0|40`, `graphic.spark|13|1|0|30`, `graphic.drop|4|1|0|20`,
`graphic.circle|16|0|2|30`, `graphic.spark|70|1|0|40`, `graphic.spark|20|1|0|30`,
`graphic.drop|6|1|0|20`, `graphic.circle|24|0|2|30`, `graphic.spark|150|1|0|80`.

### snow

Flakes in three depths (Snow Far, Snowflakes, Snow Near), each with its own size, speed and opacity, born
above the scene and drifting down slowly with a sine modulator on `kinetics.velocity.angle` that makes
them sway, and killed inside the region `Below Scene`. They live 24 to 32 seconds, so
`initialState.simulateTime` fills the screen before the first frame. Snowflakes mixes dots with additive
sparkles, and Snow Near adds large, soft out-of-focus flakes. For a blizzard, raise the rate and the speed
and tilt the angle.

Textures: `graphic.circle|6|1|0|40`, `graphic.circle|12|1|0|70`, `graphic.sparkle|18|1|0|10`,
`graphic.circle|24|1|0|85`, `graphic.circle|64|1|0|100`.

### thruster

Exhaust born about 60 pixels above the play point and pointing down (velocity angles around 1.5708). Rotate the
whole effect by turning every `kinetics.velocity.angle` by the same amount, or play it inside a rotated
container of the game. A short, dense core, a colored tail that shifts through several hues and
longer, wider haze give the depth; a small glow sits at the nozzle.

As the exhaust of a ship that moves, play it once in the world (not under the ship) and, every frame,
call `exhaust.transform.traceTo(ship.x, ship.y)`: the particles born during the frame are spread along the
way, so the trail stays continuous however fast the ship goes. To jump it somewhere with no trail in
between (a respawn, a portal), call `exhaust.transform.set(x, y)` instead.

Textures: `graphic.circle|80|1|0|100`, `graphic.circle|48|1|0|100`, `graphic.circle|28|1|0|100`,
`graphic.spark|72|1|0|50`, `graphic.spark|18|1|0|15`, `graphic.circle|5|1|0|30`,
`graphic.circle|96|1|0|100`.

### waterfall

A curtain of water falling from up to about 350 pixels above the play point into the region `Pool`, whose
top edge is 230 pixels below it, and killed `inside` it. The body is made of stretched sparks (Water Body
and Water Fall, in several shades) and thin threads and droplets, all falling by an acceleration of 1000
down; where the water lands, Water Impact throws foam, droplets and rings, and Water Mist drifts up in a
soft cloud. Its three globals work on the shape: `Width` multiplies the width of the curtain and, with it,
how many particles are born, `Turbulence` spreads the water sideways, and `Mist` scales the size and the opacity of the
mist (at 0 it is gone). Play it at the center of the screen. To move the pool, move the region's
`center`.

Textures: `graphic.circle|220|1|0|100`, `graphic.spark|70|1|0|100`, `graphic.spark|50|1|0|80`,
`graphic.spark|44|1|0|50`, `graphic.spark|40|1|0|30`, `graphic.drop|7|1|0|20`,
`graphic.circle|64|1|0|100`, `graphic.drop|6|1|0|20`, `graphic.drop|5|1|0|20`,
`graphic.circle|30|0|2|30`.

### fireworks

One shell, which bursts at once at the play point: Firework Flash is a white flash, a colored flash and a
large faint glow; Firework Stars throws sparks in every direction at 40 to 950 pixels a second, in
several lengths and two palettes; Firework Comets are fast, long sparks (1100 to 1450 pixels a second); and
Firework Glitter is a late, dense cloud of sparkles. Everything is pulled down by an acceleration that
`Gravity` sets (650 at its top, 2.5) and slowed by the animation's damping (0.4), so the burst opens
quickly and then droops. `Intensity` sets how many particles are born and `Size` scales how far the burst
reaches. To fire a different color, change the `color` stops of Stars, Comets and Glitter together. For
a repeating show, play the effect again from a timer in the game.

Textures: `graphic.circle|150|1|0|100`, `graphic.circle|110|1|0|100`, `graphic.circle|640|1|0|100`,
`graphic.spark|42|1|0|20`, `graphic.spark|40|1|0|20`, `graphic.spark|30|1|0|20`,
`graphic.circle|12|1|0|50`, `graphic.spark|56|1|0|25`, `graphic.sparkle|22|1|0|20`.
