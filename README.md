# Le Mans 24: Dreamcast racing in your browser

![One corner at Le Mans in both looks: a Jaguar XJR-9 behind the field at sunset, photographic on the left, as a printed poster on the right](docs/screenshot.jpg)

**Play it: [schani.github.io/le-mans-24](https://schani.github.io/le-mans-24/)** (you need your own disc image, see below)

The racing part of *Test Drive Le Mans* (Dreamcast, USA), rebuilt from the program on the disc. It runs as WebAssembly with a WebGL 2 picture, at up to 120 pictures per second. Tracks, cars, textures, sounds and tables are all read from your disc image; none of them are in this repository or on the website. This is a fan project and has nothing to do with the makers of the game.

The game itself, its state and its sound are the original's, bit for bit. The picture comes in three kinds, chosen in the menu: "New" draws the same race with today's means (light, shadows, clouds, reflections, sharper textures, the whole width of the window), "Poster" as a vintage race poster in a few flat inks, with other colours for every circuit, "Original" as the console did, down to its 640 × 480 points and 30 pictures per second. The motors, too, can be had in two ways: as recorded on the disc, or simulated live, cylinder by cylinder. And there is a second way to drive: "Simulation: New (120 Hz)" replaces the original's handling by a newly written, much more detailed one, for all cars.

## Play

You need one file: the image of the disc of *Test Drive Le Mans* (USA), packed as `.7z` or `.zip` with the disc's `.bin` tracks inside. Choose it in the page or drop it there. It stays on your computer: the page unpacks it in the browser (about 15 seconds for a `.7z`, 2 for a `.zip`) and uploads nothing. The browser remembers the 60 MB of the 1.2 GB that the race needs, so next time the menu is there at once; "Remove from browser" deletes them. An unpacked image works as well: choose the `.cue` (or `.gdi`) together with all its tracks.

Online: [schani.github.io/le-mans-24](https://schani.github.io/le-mans-24/), always the newest state of the branch `main` (`.github/workflows/pages.yml`). On your own computer, with nothing but Node:

```
node web/serve.mjs            # then open http://localhost:8024/
```

This server offers a disc image that lies in the folder of this repository (packed or not) to the page by itself, or one from elsewhere with `node web/serve.mjs <folder> [port]`. Any other web server will do as well. Browsers want to see two headers before they allow shared memory (`Cross-Origin-Opener-Policy: same-origin`, `Cross-Origin-Embedder-Policy: require-corp`); if the server does not send them, as on GitHub Pages, a service worker (`web/headers.js`) adds them, which needs `https` or `localhost`.

The new graphics need a real graphics card (without one the page falls back to the original's by itself). In the first race on a track the textures are sharpened in the background, which takes half a minute to a minute; the browser keeps the result (about 45 MB for one track with its cars).

![Three racing posters: the circuit of Suzuka, a Porsche in front of the sun, and the cars on the grid](docs/posters.jpg)

Circuit, car and race are chosen on three racing posters, drawn live from the models on your disc. The first shows the circuit in its landscape, the second the car, which can be turned with the mouse or the right stick, the third the grid with all settings of the race. Arrows and Enter, a controller, the mouse or a finger will do; the space bar (Menu button) starts a race at once. Esc or B on the circuit poster opens Settings. On the grid, press Up from Start and confirm to open the same sheet. Here you can change the graphics, sound and vibration, see the keys, assign controller buttons, choose another image or remove the stored disc after confirmation. Esc or B goes back one step. Under Keys and buttons you can watch the steering and pedals while assigning controls. Opening the system file picker needs a click, tap or keyboard press.

Press a key or click to hear the menu music and button sounds from the disc. M switches the music on or off in the selector. In a race M still switches motor sounds. If the browser kept the disc before menu music was added, open Settings and choose the image again once.

On the grid, choose a start time in half-hour steps. New and Poster allow this on every circuit, Original only at Le Mans. Choose a damp track, showers, rain or a thunderstorm to switch to New graphics. If the simulation was Original it switches to New, arcade. Returning to Dry on the Weather line restores both previous choices. Choosing Original simulation or either of the other graphics modes makes the track dry. Each wet start rolls a new weather seed.

| Controller | Key | Dreamcast | In the race |
|---|---|---|---|
| RT / LT | ↑ / ↓ | R / L trigger | accelerate / brake, reverse |
| Left stick or D-pad | ← / → | stick or pad | steer |
| B (right button) | X | B | handbrake (automatic gears only) |
| RB or A | S | A | manual gears: shift up |
| LB or B | X | B | manual gears: shift down, and into reverse when the car stands |
| X (left button) | C | X | look back |
| Y (top button) | V | Y | change camera |
| Menu | Enter | Start | the game's own pause menu; also leaves the replay after the finish |
| D-pad, A | I J K L, Z | pad, A | choose and confirm in it, and in the pit menu |
| View | Esc | | pause, restart, quit |
| Left stick pressed | R | | new simulation only: put the car back on the road, when it stands, crawls or lies on its side (not while racing: the stick is easily pressed in a bend) |
| | M | | motor sound: original or simulated |
| | F2 | | speed display |

"Gears: Manual" in the settings is the original's own manual transmission, which its car set-up menu offers. Shifting is all yours then: nothing shifts up at the limiter or down before a corner, the brake no longer reverses, and there is no handbrake, because the original needs its button for shifting.

Everything on the page except choosing the disc image works with a controller alone: connect it and press a button. "Assign buttons" is for wheels, pedals and controllers the browser has no layout for, or for other habits; the choice is kept for each model. Vibration is the original's: the game believes that it has a vibration pack ("Jump Pack") and its commands go to the controller's motors. Unplugging the controller pauses the race. One restriction comes from browsers: they allow sound only after a click or a key press on the page, a controller does not count; the page says so when it happens.

Practice, race and time trial run on all ten tracks with all 46 cars. Championship, the 24 hours mode, split screen and the original menus are not included.

## How it is made

| Part | What it is |
|---|---|
| `tools/sh4/` | Decompiler: turns the SH-4 program into about 280,000 lines of C++ (`build/gen`), one function per original function |
| `tools/arm/` | The same for the sound driver that runs on the sound chip's ARM7 |
| `verify/manual.cpp`, `tools/sh4/patches.mjs` | Functions written by hand because they cannot be expressed that way (division helpers, structure copies, double precision) |
| `engine/platform.cpp`, `runtime.cpp` | Replacement for the console's system: disc, timers, tasks, controller, graphics library |
| `engine/sound.cpp` | The AICA sound chip: 64 voices, ADPCM, filters, envelopes, effects processor |
| `engine/motor/`, `web/motors.js`, `web/motor.js` | The simulated motors (see below) |
| `engine/sim/`, `web/sim.js`, `simdata.js`, `bridge.js` | The new simulation of the cars (see below) |
| `engine/ta.cpp`, `web/ta.js`, `web/render.js` | Reads the lists of polygons the game writes for the graphics chip, hands them over in shared memory, and draws them with WebGL 2 |
| `web/between.js` | The pictures between two steps, for screens faster than 30 pictures per second (see below) |
| `web/scene.js`, `shaders.js`, `glsl.js` and others | The new graphics (see below) |
| `engine/scene.cpp`, `web/world.js` | What the new graphics need to know from the game: cameras, normals, which object drew what, the whole track |
| `engine/enlarge/`, `web/enlarger.js` | Makes textures four times larger with a small neural network, on the processor, in workers (Real-ESRGAN, see `web/data/enlarge.LICENSE`) |
| `web/device.js`, `web/engine.js` | Time, vertical blanks, interrupts, disc requests |
| `web/worker.js`, `web/painter.js`, `web/main.js` | The page: the game in one worker, drawing in a second one, sound in an audio worklet, menu, input |
| `web/controller.js` | Game controllers: layouts, assignment, vibration |
| `web/archive.js`, `engine/unpack/` | Reads `.7z` and `.zip` files piece by piece; the unpacker for LZMA and LZMA2 is WebAssembly (11 KB) |
| `web/keep.js`, `web/unpack.js`, `web/kept.js` | Picks what the game needs out of the unpacked tracks while they stream by, checks the checksum of every sector, and has the browser remember it. Every sector says where on the disc it belongs, so the `.cue` is not needed |

The original calculates 30 steps per second and draws one picture for each. That stays as it is. On faster screens, further copies of the engine draw pictures in between: each takes a copy of the game's memory after a step, runs the next step with a quarter, half or three quarters of its length (four pictures per step on a 120 Hz screen), draws the result and throws the copy away. The engine that plays the game is only read, so the game stays the same bit for bit. "Pictures" in the menu switches this off.

### The new graphics

The original sends finished triangles to its graphics chip, already projected and coloured. That is not enough for real light, so `engine/scene.cpp` listens at a few of the original's functions: it notes the cameras and which object each polygon belongs to, and hands over the normals, which the original throws away after lighting. `web/world.js` reads the track as a whole from the game's memory after loading. Nothing is ever written there.

| Part | What it does |
|---|---|
| Sky (`shaders.js`) | Scattering in the air calculated from the height of the game's sun; stars and moonlight; haze in the distance in the colour of the sky behind it; shafts of light |
| Clouds (`clouds.js`, `cumulus.js`, `scatter.js`) | Towers of cumulus in a block of air 16 km wide, made on the graphics card while a track is loaded, for every track another sky. They drift, well up, grow and vanish. They are looked at ray by ray, a small tile of the sky map per picture, so they cost next to nothing. How light wanders about inside them is worked out by a very small neural network, 194 numbers, from [Neural Clouds](https://github.com/kylemcdonald/neural-clouds) by Kyle McDonald (MIT license); how the clouds are built up follows that project too |
| Sun | Four shadow maps, the farthest reaches about 1.5 km ahead, with soft edges, shadows of the clouds, light through leaves |
| Light from everywhere else | For each track, once while loading: a grid of cells that know how much sky can be seen from there and from which side, the light of the lamps at night, and the light the ground sends back. Every picture: shade in corners (GTAO). Headlights and tail lights of the cars |
| Surfaces (`materials.js`) | Every texture of all tracks has a class (asphalt, concrete, metal, grass, leaves, cloth …) with roughness, reflection and fine bumps. Paint of the cars with clear coat and a mirror image of the track around them, drawn anew all the time |
| Textures (`textures.js`) | Four times larger, sharpened by the network, packed for the graphics card |
| Road (`shaders.js`, `paint.js`) | Stones, cracks, repairs and rubber on the racing line, worked out from the lie of the road. It stays dry: the original drives no wet track. Painted lines are found in the game's pictures of the road and kept apart from them, so that they stay in sight up to the horizon |
| Trees (`wood.js`) | The original has pictures of trees on flat panels. Each is replaced by a grown tree of the kind, height and place that the picture shows: trunk, branches, thousands of leaves in the wind with real shadows. Far away a tree is a picture again, but one of the grown tree, taken from eight sides with the way its leaves face, so that light still falls on it as it should. What changes with distance changes bit by bit over tens of metres, around the same mean brightness, so that no tree is seen to turn into another one |
| Beside the track (`things.js`, `crowd.js`) | Stacks of tyres, guard rails, fence posts and flags as solid bodies where the original has flat pictures of them. People stand and sit one by one, each in clothes of their own, and cheer when the cars come near. Raked gravel, windows that mirror Stands have stepped rows and roofs on trusses (`terraces.js`), behind the barriers wait recovery cranes, workshops and marshals' shelters (`paddock.js`), at the pit wall stand the timing crews (`garage.js`), and the wire of the fences is drawn strand by strand (`trackside.js`) |
| Cars (`wheels.js`, `shaders.js`) | Wheels with treads, side walls, rims, callipers and brake discs that glow after hard braking; how each is steered and how far it has turned is read from the game's own wheel. Joints and fasteners of the body, carbon fibre, slits, flakes in the paint, dirt |
| Bodies of the cars (`shape.js`, `rounder.js`) | The original's bodies have 1200 to 1500 triangles, and one could count the corners. Each model is taken from the game's own polygon stream once, in the car's frame, and rounded in a worker: every edge becomes a curve, given by the game's normals where the surface is smooth, and by the line itself along creases, wheel arches and the edges of wings. Curves are divided only as finely as they need it, in three levels; all of the game's corners stay where they are, and stickers stay on the paint. An antenna and tow hooks are added where the body has room for them What the models only have as black or painted faces is built: cooling ducts with fins and hoses, undertray and diffuser (`ducts.js`), lips and end plates on the wings (`wing.js`), a cabin with cage, seat and a driver who turns the wheel (`cabin.js`), headlamps with reflectors and bulbs, splitters (`nose.js`), panel joints and rubber on the paint (`bodywork.js`). Each part is fitted to measurements of the model, and left out where they do not suit it |
| Grass (`grass.js`) | Blades that stand where the track's map shows grass, and move in the wind; denser near the camera |
| Wild plants (`plants.js`) | Tall grass, flowers, ferns, reeds and shrubs along the rails, on slopes and in patches on the grass, as real leaves and petals; every circuit has a flora of its own. What grows in a square of 16 metres is decided when the camera first comes near it, always in the same way. Farther away a plant has fewer, but wider stems, and each shrinks into the ground before it goes |
| Wear of the road (`wear.js`) | The original keeps a racing line in memory for its own drivers, with the speed to have at every point of it. The engine reads it, and the asphalt is worn along it: rubber in the wheel tracks, black skid marks where cars brake, crumbs of rubber beside the line in corners, dead leaves where trees stand near, and kerbs with ribs, chipped paint and rubber on the side where cars cross them There are also starting boxes, joints of the paver, worn grass where cars cut a bend, and kerbs with a raised top and bevelled sides (`kerbs.js`) |
| Rooms behind windows (`rooms.js`) | The original's windows are flat pictures of dark glass. Their places in its textures are known here, and the shader builds each anew: the depth of the wall, a frame with bars, glass, and behind it a room with curtains or blinds, furniture, flowers on the sill and people; the sun falls in through the window, at night the lamps are on. None of it is geometry: the line of sight is followed into the room for every point |
| Pit garages (`garage.js`) | In the original the open garages are empty dark boxes. They are found by the shape of the building: a floor with a wall behind and on both sides, open to the pit lane, several in a row. Each gets a team of its own: walls and floor in its colours, lamps, a car under its cover, stacks of tyres, tool chests, a bench with screens, shelves, and mechanics at work. Garages whose shutters are down in the game stay shut |
| Life beside the track (`props.js`) | Posts of the marshals, towers with television cameras, banners that move in the wind, loudspeakers, extinguishers; in the fields the camp of the fans with tents and campers, lit from inside at night, and bales of straw. Each looks for a free place itself: behind a barrier, on level ground, clear of trees, walls and roads |
| Above the race (`aloft.js`) | Flocks of birds that sit in the grass beside the track and take off when a car comes near, others circling over the trees or passing in formation, each country with its own kinds; hot-air balloons, lit by their burners at night, an airship, and the helicopter of the television, which follows the player |
| Tyre marks (`marks.js`) | Rubber where a wheel really slides (braking, wheelspin, drifting, the edge of grip), furrows in grass and gravel. How much each wheel of each car slides, on what ground, is read from the game's own physics with every picture; nothing is written back. How much a wheel slides is taken from whole steps only, because the shortened steps of the pictures in between report slides that never happen. The marks stay for the race (65,536 pieces, then the oldest fade) |
| Displays (`hud.js`, `hudfont.js`) | Speedometer, digits, letters, boxes, map markers, start lights and the pause menu are drawn as shapes in the size of the screen, after the game's small pictures of them. Where they stand and what they show comes from the game |
| Picture | High range of brightness, glow, brightening of dark parts as the eye does it, AgX film curve, 4 x MSAA, blur of the road by speed, enlargement with sharpening when the scene is drawn smaller |
| Width (`setWide` in `scene.cpp`) | The copies of the engine that draw the pictures in between get a wider camera and draw all pictures; the game's own is not shown. So the game cannot notice. The displays keep their shape and move to the edges |

`Scene.pace` measures the graphics card once per second and chooses the size at which the scene is drawn so that the screen's rate is kept: at once down to a size that fits when pictures come too late, and up again step by step only after some calm seconds. On an M3 Pro with a screen of 3024 x 1964 that gives 120 pictures per second.

**Poster** (`poster.js`) is a second look on the same basis: the race as a printed poster. No surface is lit as in reality; each one has two or three flat inks, and light, shadow and its texture only decide which of them is printed where. The brush strokes on the road follow it all around the circuit without a cut: `road.js` works out for every corner of the asphalt how many metres across and along the road it lies. The clouds are the same ones, printed in four inks, and so are the trees, wheels, tyres, rails, flags and people (`cuts.js`). A tree looks the same from any distance: its picture stays behind the leaves also close by, the leaves take their ink from it, and all they add is a leafy edge. It has no reflections or glow to work out and needs about half the time of the new graphics or less. Every circuit has its own set of inks (`inks.js`), like the posters of one series, and all its versions share it: Suzuka *Popsicle*, Le Mans *Miami*, Bugatti *Cobalt on white*, Donington *Black and gold*, Catalunya *Magma*, Brno *Infrared*. Each can also be printed on any other track (menu: *Colours*). The whole picture has the grain of film (`grain.js`): not noise laid over it, but a model of the crystals in the film, which turn into specks where enough light falls on them (Newson, Delon and Galerne, 2017). So there are single bright specks in the dark, clumps in the middle tones and none at all in black and white; each of the three layers of colour has its own, and there is a new piece of film 24 times a second. Where the road ends is plain to see in all of them, by day, in the shade and at night: the road is always dark and the ground beside it clearly brighter, and a bold line runs along the edge of the track, at least a few pixels wide even far ahead. The game has no such line; `edge.js` finds the edge in the triangles of the circuit, and because that has a corner every few metres, it is smoothed to a curve that never leaves the asphalt. The track is recognised by the white line painted in its textures; other asphalt (pit lanes, paddocks, service roads) is printed in a lighter ink, and barriers that stand on the track get the line along their foot. Its displays (`ladder.js`) are big letters without boxes in the inks of the circuit: the revs climb up the right edge of the picture, with gear and speed beside them; place, times, map and fuel stand in the other corners. The gear turns red when it is time to shift. What they say is read back in every picture from the displays the game itself draws (`readout.js`), so it is always the game's own. The letters are drawn for this page (`type.js`). The pause menu stays as the game has it.

From 100 miles per hour on, speed shows in lines, as in drawn films (`speed.js`): pointed strokes on a wide tunnel around the way of the camera. They stay at the edge of the picture, run to its vanishing point and shoot outwards, and become more, longer and wider up to 175. They are worked out from the way of the camera and the player's car; the game itself knows nothing of them.

### The posters of the menu

| Part | What it does |
|---|---|
| `select.js` | The page's side: keys, mouse, fingers and controllers go to the posters, the choices live in a plain object shared by the page and the posters through `settings.js`. The text of the poster is also there for screen readers |
| `stage.js`, `sign.js` | The worker that draws: titles, lists and bars as cards in the letters of the displays, strokes of ink from one poster to the next, grain |
| `sheet.js`, `disc-title.js` | Settings, controller assignment and disc choices over the live circuit or grid, and the poster lettering on the first visit |
| `circuits.js`, `circuit.js`, `scenery.js`, `view.js` | The first poster. The whole track is read from its file, the place for the camera is searched so that much of the lap can be seen, and the lap lies in the landscape as a ribbon |
| `showroom.js`, `race.js`, `parade.js` | The second and third poster: cars in a few flat inks with drawn outlines, sun, trees, grandstands, boards and flags in the colours of the circuit |
| `scout.js`, `models.js`, `car.js` | Reads the models straight from the disc in a second worker, without the engine: packed files, textures, other paintings of the same car (`.CLONE`), wheels, rounded bodies |

The game's own table gives five cars another number than they wear; the posters show the painted one.

### Manual gears

The program on the disc can do them, but starts races from its settings file (`LEMANS.INI`), which is how this page starts them, always with automatic gears. The original's menu changes one word in the set-up of the player's car; the engine does the same before the race is loaded if the settings contain the line `# gears manual`, a comment for the game (`gears()` in `web/engine.js`). The comparison below sets the same word in the emulator, so races with manual gears are compared like the others, gear changes, finish and replay included (`verify/ini/gears*.ini`).

### The new simulation

"Simulation: New, realistic", "New, arcade" or "New, bananas" in the settings of the race swaps how the cars drive. The original stays what is chosen at first, and while it is, no line of the new one is loaded: the comparison below holds for it bit for bit.

The new one (`engine/sim/`, C++, 350 KB of WebAssembly) was written from scratch. It takes 120 steps per second, each made of eight finer ones, so 960 in a second for body and wheels; at 120 pictures per second every picture shows a step of its own and nothing in between has to be made up. It reads what the disc knows about each car (masses, gears, springs, wings, tyre sizes), its collision mesh with the kerbs, and its racing line, and adds:

| | |
|---|---|
| Body and suspension | Six directions for the body, travel and rotation of each wheel; springs, dampers, anti-roll bars, bump stops, camber and toe that change with the travel; a body that twists and links that give; fuel that moves in the tank |
| Tyres (`tyre.cpp`) | Pacejka's formulas with the time that a tyre needs to build up its force; surface, core and air with temperatures of their own; pressure, wear, flat spots, dirt; four compounds; water. They need a lap to warm up, tear when driven hard while cold, blister when the core gets too hot, pick up marbles beside the line, and fall off at the end of their life |
| From the engine to the road (`drive.cpp`) | Torque curve, turbo, clutch, gearbox, locking differentials, all solved together, so that nothing springs apart even in first gear; water, oil and clutch that warm up; power that depends on the air; steel and carbon brakes whose discs, pads and fluid heat up, fade and recover |
| Air | Downforce and drag that depend on the height of the floor; the wake of the cars ahead: less drag on the straight, less downforce in the corner, less cooling; the push of a car that passes; wind with gusts, and temperatures by circuit, hour and sky (`web/climate.js`) |
| Ground (`ground.cpp`) | The triangles of the disc's mesh made smooth, kerbs, fine bumps, grass, gravel, painted lines. The road remembers the cars: rubber on the line, marbles beside it, dirt carried back from the gravel, water pressed out of the tracks |
| Contacts (`contact.cpp`) | Cars against cars, walls and cones |
| The other drivers (`driver.cpp`) | A line and a speed for every car from the track's own shape; they steer, brake and shift the same cars by the same rules as you, without any helps. Each has a character, feels the grip with a delay instead of knowing it, looks after tyres and brakes, makes small mistakes and looks for another line in the rain |
| In your hands (`web/touch.js`) | A gamepad's two motors speak for the tyres, brakes, kerbs and the gearbox |

**Arcade.** "New, arcade" is the same simulation at 120 steps per second, set up to drive like the original game (`SimWeather.style`). The weather of the day, the road's memory, heat and the drivers' moods stay out of it. A real racing slick of 1998 holds a Porsche at about 1.5 g; the original lets it corner at 2.5 g. So here the tyres hold as much as the original's, keep holding when they slide, and need no warming up; the cars carry their weight lower and turn in at once; the brakes stop them as hard as the original's; the turbo does not keep you waiting; grass and gravel cost less. The other drivers have the same cars and drive accordingly: their Porsche laps Suzuka in 1:51 instead of 2:11.

**Bananas.** "New, bananas" is for fun only, closer to a kart game than to racing. A Porsche gets round all six big circuits without the brake, and the computer never brakes or lifts for you.

![A Porsche drifting with pink sparks in the New look, and boosting with pink flames in the Poster look](docs/bananas.jpg)

- **Drift.** Hold the handbrake button (X or Space, B, LB or RB) and steer: the car hops, swings its tail out and stays on that side until you let go. The stick makes the bend tighter or wider. A tight drift costs speed, and that takes the place of the brake.
- **Sparks.** Blue, orange and pink after 0.6, 1.2 and 2 seconds with the stick well into the bend, slower otherwise. Let go for a boost of 0.5, 1.1 or 1.8 seconds.
- **Rocket start.** A ring closes around the third start lamp. Press the gas when it locks, just after the third red light. Too early, and the wheels only spin.
- **Slipstream.** Stay close behind another car for a good second, and you are slung past.
- **Bounce.** Walls and cars throw you back like rubber. Nothing breaks, and nobody lies on the roof for long.

The bodies wobble like jelly, but only for the eye: the steering is as precise as in arcade. The other drivers drift, boost and use the slipstream under the same physics. On Easy you can win without ever drifting, on Normal you will want to learn it. With manual gears only the space bar drifts, because the other buttons are needed for shifting. The code is in `engine/sim/fun.h` and the files it names, `web/jelly.js`, `web/sparks.js`, `web/funsound.js` and `web/funhud.js`; the other modes load none of the last three.

**Pit stops.** In the original the computer drives through the pit lane; here you do, held at 60 km/h. The pit menu opens at the entry: choose tyres, downforce and fuel with the D-pad (I J K L) and confirm with A (Z). Then stop anywhere in the lane and the crew gets to work. If you leave the menu alone, it confirms itself 2.5 seconds after you have stopped. You can also drive straight through.

`web/bridge.js` connects it with the original, which goes on running the race: lights, laps, positions, cameras, pits, replay and sounds. 30 times a second it writes the places and speeds of the cars into the original's memory, where the old handling is switched off.

"Driving aids: Auto" suits keyboard and controller: the stick and the keys do not turn the front wheels by an angle, they ask for a share of the tyres' grip. Half the stick is a gentle bend at any speed, all of it takes the front tyres to where they hold best and not beyond; when the tail steps out, the wheels follow the way the car really goes, which is steering against the slide. A right foot eases off when the rear tyres slide in a bend, and there are anti-lock brakes and traction control. A steering wheel always acts directly. "Off" takes the help away, not the feel: the stick still asks for grip, but nobody eases the gas, the wheels lock and spin as your foot says, and they follow a slide only half the way, as the caster of a real car does; the rest of the counter-steering is yours. "Mild" lies in between. R (or a press on the left stick) puts a car back on the road that lies on its roof or is stuck; after a few seconds that happens by itself.

A lap of Suzuka in the Porsche 911 GT2 with number 64 takes 1:52.6 with the original's handling and 2:08.9 with the new one: the original's tyres hold far more than real ones.

### The simulated motors

"Motor sound" in the menu and in the pause dialog, or the M key during the race, switches between the original's motors, which are recordings that are played faster and slower, and [firing-order](https://github.com/Meenic/firing-order) by Meenic (MIT license): a simulation of the whole engine with the pressure in every cylinder, valves, and waves in the exhaust pipes. `engine/motor/firing-order.cpp` is its unchanged source; `cars.h` adds 19 engines for the 46 cars, among them the flat-six of the 911 GT2, the uneven V10 of the Viper, the V12s of Jaguar, BMW and Ferrari and the V10 of the Peugeot 905. Number of cylinders, displacement, bank angle and crankshaft follow the real engines as far as I know them (the crankshafts of the Toyota, the Audi and the Nissan R391 are guesses); pipes, valve timing and loudness are chosen, not measured.

`web/motors.js` reads from the game's memory which motors can be heard, their revs, throttle and gear, and the distance, direction and Doppler shift that the game has calculated for them. Nothing is written there. The sound chip goes on as ever and only leaves the samples of the motors out of its output (`soundQuiet` in `sound.cpp`), so the game's memory is the same bit for bit with either sound; wind, tyres, crashes, gearbox and music stay the original's. Up to three workers simulate the motors, up to nine at once; one needs about a tenth of a processor core of an M3 Pro. If a computer cannot keep up, the quietest motors are left out; if other programs hold the workers up, more sound is kept in store (up to 55 ms more), which makes short dropouts rarer, but on a computer that is busy with heavy work they still happen. Two things differ on purpose: the original plays every car within 35 m equally loud, here the others get quieter from 10 m on; and distant cars sound duller.

The memory layout is the console's: a 16 MB block with the original addresses. That is what makes the comparison below possible, word by word.

### Building

The page runs as it is: the finished engine is in the repository (`web/data/engine.wasm.gz`). To build it again: `tools/regen.sh` (decompile and check that it compiles), then `FUEL= engine/build.sh`. (`engine/unpack/build.sh` builds the unpacker; it needs nothing but clang and `rust-lld`. `engine/motor/build.sh` builds the simulated motors and needs Node as well, to measure how loud each engine is. `OUT=web/data/sim.wasm engine/sim/build.sh` builds the new simulation; clang, `rust-lld` and Node are enough for it.) That needs clang with the wasm32 target, Rust's `rust-lld` and Node, and files in `build/` that are not in the repository because they come from the disc or from recordings: the files of the disc in `build/disc` (`tools/iso.mjs`), the list of program parts that run (`build/cov_all.bin`, recorded with the emulator in `oracle/`), and the translated sound driver (`tools/arm/`). There is no script yet that does all of this from the beginning.

The website: every push to `main` copies `web/` with `node site/build.mjs` to `site/dist` and puts it on GitHub Pages (`.github/workflows/pages.yml`).

## How it is checked

The reference is the original program running in an emulator (Flycast's interpreter, built with tracing hooks in `oracle/`).

| Command | What it compares |
|---|---|
| `node verify/cross.mjs <ini> <steps>` | A whole race in the emulator against the engine, same controller input: all 16 MB of memory after the given simulation steps |
| `PACK=1 node verify/cross.mjs …` | The same with a vibration pack: also every command the game sends to it |
| `verify/all.sh <steps> <name>…` | The same with a car driven by an autopilot, configurations in `verify/ini` (`verify/configs.sh`) |
| `node verify/live.mjs` | Every function: the original code in an SH-4 interpreter, then the engine's version of the same call |
| `node verify/sound.mjs` | Sound chip and driver: recorded commands of the emulator, sample by sample |
| `node verify/hash.mjs`, `node verify/page.mjs` | The same race under Node and in a real browser: checksum of the memory (`SMOOTH=4` for the page: with pictures in between; `NEW=1`: with the new graphics in a wide window, `NEW=poster`: as a poster) |
| `verify/again.sh <name>…` | Repeats comparisons of `cross.mjs` whose results are in `build/cross/before`, after a change of the engine; continues where a run was broken off (`SLOW=1` when the machine is busy) |
| `node verify/lists.mjs <ini> <vertical blanks>` | The reader of the polygon lists against a second one written separately (`verify/ta.mjs`), every picture; and whether all changes of the graphics memory are noticed |
| `node verify/between.mjs <ini> <pad script> <from> <to>` | The pictures in between: a whole step in a copy must give the game's next picture exactly, the others must lie on the way, the game's memory must not change |
| `node verify/smoke.mjs` | Every car once, going round tracks, kinds of race, levels and times of day |
| `node verify/marks.mjs <file>` | The tyre marks without a picture (file: `bystep.mjs` with `WHEELS=`): cost, limits, pause, new start, full buffers |
| `node verify/motors.mjs` | The simulated motors one by one: pitch, loudness, cost |
| `node verify/motors.mjs <ini> <pad script> <steps>` | A race with either motor sound: the game's memory must be the same; loudness of both, `OUT=` writes them as `.wav` |
| `node verify/giveup.mjs` | The new graphics give up in the middle of a race: the original's picture has to carry on, with road and sky |
| `node verify/motorpage.mjs` | The simulated motors in the page at normal speed: whether the workers keep up, switching with M and in the pause dialog, restart (`CORES=4`: as on a smaller computer; needs a machine without other heavy work, otherwise a few dropouts are normal) |
| `node verify/printf.mjs` | Number-to-text conversion |
| `node verify/gears.mjs` | Manual gears in the page: chosen in the menu, shifted with very short presses of keys and controller buttons |
| `node verify/shell.mjs` | The page itself: menu, start, pause, restart, quit, a race to the finish, the replay and back to the menu |
| `node verify/rows.mjs` | The rows of circuits and cars and the list of settings on the posters: they move along when another one is chosen, up and down, every small car is in colour and in one piece, and the large ones never drive through each other, however quickly one is chosen after the other |
| `node verify/simcar.mjs`, `simtyre.mjs`, `simroad.mjs`, `simdriver.mjs` | The new simulation: car, tyres, road and drivers against known figures (braking distances, balance, slides, speeds in corners, heat, a stint, a road that gathers rubber, laps on all ten tracks, a race of 24) |
| `node verify/simfun.mjs` | Bananas: hop, drift, sparks, boosts, rocket start, slipstream, bounces, jelly, rivals, sounds, and a replay that must agree bit for bit |
| `node verify/padfeel.mjs` | What a (simulated) gamepad's motors are told in a realistic race |
| `node verify/simdata.mjs`, `simbridge.mjs` | The new simulation in the game: data of all cars and tracks, start, steps in between, cones, pit stop, rescue, and a replay that must agree bit for bit |
| `node verify/posters.mjs` | The posters in the page: all three with keys, mouse and a (simulated) controller, a race that must have the chosen circuit, car and settings, and back |
| `node verify/archive.mjs small` | The reader of archives: files made by other programs with all kinds of settings, and damaged ones |
| `node verify/archive.mjs <file> [out]` | What is kept of a packed disc image, sector by sector against the unpacked one. `KEPT=out` then lets `smoke.mjs` and the others run from it |
| `node verify/pick.mjs <file>` | The page with nothing but a `.7z` or `.zip`: choosing, unpacking, a race with the checksum of the unpacked image, coming back without choosing, removing, wrong files |
| `node verify/plain.mjs` | Not a test: serves the page as GitHub Pages does, without the two headers. Then `SITE=http://localhost:8025/le-mans-24/ node verify/pick.mjs <file>`; `SITE` can be the published page as well |
| `node verify/assign.mjs` | Assigning pedals, sticks and buttons without a browser: quickly, slowly, held down, axes that report 0 before they move for the first time |
| `node verify/pad.mjs` | The page with nothing but a (simulated) controller: menu, race, pause, assigning, unplugging, vibration |
| `node verify/realtime.mjs`, `node verify/smooth.mjs` | Speed, screen refreshes and sound gaps in a real browser; pictures per second with pictures in between, and how early they are ready (both need an idle machine; `NEW=1 ANGLE=gl SIZE=3024x1964` for the new graphics on the graphics card) |
| `node verify/textures.mjs` | The browser keeps the sharpened textures: the second race must have them all at once (`ANGLE=gl`) |
| `node verify/frame/bystep.mjs`, `shot.mjs` | Single pictures of the engine after given steps, drawn with either renderer (`NEW=1`, `WIDE=1.2`; `LATER=25`: the last one 25 pictures later, for the pause menu; `WHEELS=file`: also the way of all wheels up to there, for the tyre marks) |

`node verify/video.mjs <ini> <pad script> <out> <from step> <to step>` films a race: once without options for the sound, once with `WANT=all` for the pictures, which `ffmpeg` then joins (picture 29.97/s, sound 44.1 kHz; with `SMOOTH=4` 119.88/s). The pad script comes from the autopilot `verify/drive.mjs`; `CORNER=0.93 BRAKE=8` makes it drive cleanly instead of fast. `node verify/film.mjs` does the same with the new graphics, wide, at 119.88/s, straight to an MP4 without sound.

`verify/regions.mjs` lists the memory that may differ, with the reason: free memory, time measurements, system and graphics libraries that were replaced, and sound state that depends on when the sound chip reports back. `cross.mjs` finds words the original itself leaves uninitialised by running it three times with different rubbish in memory.
