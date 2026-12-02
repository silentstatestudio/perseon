# Recipes

Ten complete effects to start from, in [recipes/](recipes/). Each one is an example Perseon Particle Studio
exported, with the editor's defaults and noise taken out, and each one loads with zero errors and zero
warnings against its atlas. Copy the closest one, then change it ([the workflow](../SKILL.md#the-workflow)).

Every recipe declares three globals the game can set at run time: `Intensity` (0 to 2, default 1) drives
how many particles are born, `Speed` (0.5 to 2) multiplies the speeds and `Size` (0.5 to 2) multiplies the
sizes. Most emission numbers are Linked to `Intensity` through a straight curve from 0 to 2:
`"rate": { "sourceParameterId": "Intensity", "transferFunction": { "points": [{ "x": 0, "y": 0 }, { "x": 2, "y": 140 }], ... } }`
gives 70 particles a second at the default intensity, and 140 at the top. To change the density in the
file, change the `y` of the last point; to change it in the game, set the global.

## Which one

| Recipe | What it looks like | Kind | Emitters (back to front) |
| --- | --- | --- | --- |
| `campfire` | A fire on the ground: additive flames, dark smoke, floating embers and bursts of sparks | continuous | Flames, Black Smoke, Loose Sparks, Spark Burst |
| `coinFountain` | Coins shot upward that fall back, with star sparkles | continuous | Coins, Star Sparkles |
| `confettiBurst` | One burst of mixed confetti shapes that flies up, slows and rains down | burst | Confetti (six layers) |
| `electricSpark` | Crackling sparks in every direction, random flashes and light smoke | continuous | Electric Sparks, Random Flashes, Smoke |
| `fireExplosion` | A flash, a ball of fire, radial sparks and smoke that lingers | burst | Flash, Fire Core, Radial Sparks, Residual Smoke |
| `magicAura` | A rising ring, sparkling motes and a soft glow around a point | continuous | Rising Ring, Magic Motes, Soft Glow |
| `magicExplosion` | Motes thrown out in every direction and expanding shockwave rings | burst | Magic Motes, Shockwave Ring |
| `rain` | Full-screen rain that dies on the ground, with splashes | continuous | Rain Curtain, Splashes |
| `snow` | Full-screen snow drifting down, swaying, dying below the scene | continuous | Snowflakes |
| `thruster` | A rocket exhaust pointing down: core, colored tail, sparks and haze | continuous | Thruster Core, Color Tail, Sparks, Haze |

A **continuous** effect emits by `emission.rate` and runs until the game calls `stop()`. A **burst** emits
by `emission.count` once and ends by itself when its last particle dies. Some continuous recipes also
contain repeating bursts (`campfire`'s Spark Burst, `electricSpark`'s Random Flashes): a `count` with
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
| Start already full | `initialState.simulateTime`, in seconds (`snow` simulates 15) |
| Last longer, or loop a burst | `emission.duration` for a rate; `playback.repeat` and `playback.interval` for a burst |
| Feel the wind | Root `externalForces.wind` (`angle`, `magnitude`) and `windFactor` 1 in the layer's `externalForces` |

Areas of `kinetics.position` and of a region are one of: a rectangle (`center`, `width`, `height`,
optional `rotation`), a circle (`center`, `radius`), a ring (`center`, `innerRadius`, `outerRadius`), a
capsule (`center`, `radius`, `length`, optional `rotation`) or a polygon (`points`).

## Each recipe

### campfire

Placed with its base about 160 pixels below the play point. Flames are additive circles rising
(`kinetics.velocity.angle` 4.45 to 4.97, `kinetics.acceleration` 140 up) with a color gradient from pale
yellow to red over their life; smoke is drawn behind them with `normal` blending. To make it a torch,
narrow the flames' `position` and lower their `rate`; for a bonfire, widen it and raise `Intensity`.

Textures: `graphic.circle|64|1|0|100`, `graphic.circle|56|1|0|100`, `graphic.star|24|1|0|30`,
`graphic.line|16|0|2|20`, `graphic.circle|8|1|0|40`.

### coinFountain

Coins born in a small circle 230 pixels below the play point, shot upward at 560 to 720 pixels a second
and pulled back by an acceleration of 1000 down (the maximum). For a single burst of coins, replace the
Coins `emission` by a `count` (20 to 40), drop the `initialState`, spread `kinetics.velocity.angle`
wider (3.8 to 5.6) so they fan out, and for a burst from a chest or a pickup lower the speed to about 300
to 500 with an acceleration of about 900, so the coins stay within a few hundred pixels.

Textures: `graphic.circle|30|1|0|0`, `graphic.star|22|1|0|30`.

### confettiBurst

One emitter with six layers (squares, diamonds, circles, stars, strips), picked at random for each
particle, all with the same motion: a burst of up to 220 shot up at 1200 to 2100 pixels a second, slowed
by the animation's damping (`dampingFactor` 1) and pulled down by an acceleration. Each layer has its
own color. To add a shape, copy one entry of `particles.values`.

Textures: `graphic.square|14|1|0|0`, `graphic.diamond|16|1|0|0`, `graphic.circle|10|1|0|0`,
`graphic.star|18|1|0|0`, `graphic.line|24|0|4|0`.

### electricSpark

Short-lived additive lines (0.25 to 0.6 seconds) in every direction, rotated along their velocity
(`rotation.value` linked to `velocityAngle`), with gravity-like acceleration. The flashes are a repeating
burst at a random interval. For a hit spark, keep only Electric Sparks and turn it into a burst.

Textures: `graphic.circle|64|1|0|100`, `graphic.star|56|1|0|40`, `graphic.line|24|0|2|30`.

### fireExplosion

All bursts, one after another: the flash at once, the fire core and sparks after 0.04 seconds
(`playback.startDelay`), the smoke after 0.2. The animation's damping (0.35) slows everything that has a
`dampingFactor`. For a bigger blast, raise the `y` of the `count` curves and the `velocity.magnitude` of
Fire Core and Radial Sparks.

Textures: `graphic.circle|128|0|4|40`, `graphic.circle|128|1|0|100`, `graphic.circle|80|1|0|100`,
`graphic.circle|72|1|0|100`, `graphic.line|20|0|2|20`.

### magicAura

A ring that rises from below the play point every 1 to 1.5 seconds, motes around it and a large soft glow.
All additive. Change the mood with the `color` of each layer.

Textures: `graphic.circle|256|1|0|100`, `graphic.circle|128|0|5|40`, `graphic.star|24|1|0|30`,
`graphic.circle|12|1|0|60`.

### magicExplosion

A burst of motes in every direction, and four rings that grow and fade at the play point, each drawn
from one of four ring layers of different thickness. For a smaller spell, lower the motes' `count` and `velocity.magnitude`.

Textures: `graphic.circle|128|0|22|100`, `graphic.circle|128|0|3|40`, `graphic.circle|128|0|4|60`,
`graphic.circle|128|0|6|40`, `graphic.star|24|1|0|30`, `graphic.circle|12|1|0|60`.

### rain

Drops born on a 1700-pixel-wide line 420 pixels above the play point, falling at 850 to 1200 pixels a
second slightly to the right (angle 1.43 to 1.52), rotated along their velocity, and killed `inside` the
region `Ground`, a wide rectangle whose top edge is 320 pixels below the play point. The splashes are a
separate emitter on a band just above the ground: they are not born where a drop dies. Play it at the
center of the screen. For slanted rain, change both the velocity angle and the area; to move the ground,
move the region's `center`.

Textures: `graphic.line|34|0|2|30`, `graphic.circle|22|0|2|30`.

### snow

Flakes (two layers, circles and stars) born above the scene, drifting down slowly with a sine modulator
on `kinetics.velocity.angle` that makes them sway, and killed inside the region `Below Scene`. They live
24 to 30 seconds, so `initialState.simulateTime` fills the screen before the first frame. For a blizzard,
raise the rate and the speed and tilt the angle.

Textures: `graphic.star|16|1|0|30`, `graphic.circle|12|1|0|70`.

### thruster

Exhaust born about 60 pixels above the play point and pointing down (velocity angles around 1.5708). Rotate the
whole effect by turning every `kinetics.velocity.angle` by the same amount, or play it inside a rotated
container of the game. A short, dense core and longer, wider haze give the depth.

As the exhaust of a ship that moves, play it once in the world (not under the ship) and, every frame,
call `exhaust.transform.traceTo(ship.x, ship.y)`: the particles born during the frame are spread along the
way, so the trail stays continuous however fast the ship goes. To jump it somewhere with no trail in
between (a respawn, a portal), call `exhaust.transform.set(x, y)` instead.

Textures: `graphic.circle|80|1|0|100`, `graphic.line|64|0|10|60`, `graphic.circle|48|1|0|100`,
`graphic.line|16|0|2|20`.
