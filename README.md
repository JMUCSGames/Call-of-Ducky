COD modern warfare 2 coop clone that is designed first for split screen local multiplayer.
built with missions/levels with complementary tasks that rely on coordination between the players
build it for the web use three.js and gamepad api and optimize for xbox controllers, logitech f310, and switch pro controllers
## Development

See [PLAN.md](PLAN.md) for the full plan and milestones.

```sh
npm install
npm run dev        # dev server at http://localhost:5173
npm test           # unit tests (Vitest)
npm run build      # typecheck + production build to dist/ (static, deployable anywhere)
npm run preview    # serve the production build
```

Browsers only expose gamepads in a secure context: use `localhost` or the
GitHub Pages (HTTPS) URL, not the dev server's plain-HTTP LAN address.

Add `?debug` to the URL (or press `` ` `` / F3) for the debug overlay: fps, frame-time
graph, sim tick, draw calls, internal resolution and live render settings.

### Playing

- **Join:** press **A** or **Start** on a controller (**Enter** for keyboard + mouse). Up to 4 players.
- **AI allies:** in missions and the arena, slots nobody joined are filled by computer teammates (labelled
  "P3 · AI" and so on). They follow the nearest player, fight enemies that are already in the fight, and revive
  anyone who goes down, but they never hold a mission role, don't make the missions bigger, and do 60% damage, so
  the humans still carry it. They have no screen of their own. If every human bleeds out the mission fails, even
  with allies standing. Turn them off in Settings → AI allies.
- **Leave the lobby:** **View / Back / −** (Backspace on keyboard).
- **Start:** **Start / Menu / +** (Enter on keyboard).
- **Move:** left stick · **look** right stick · **jump** A · **crouch** B · **sprint** click left stick.
  Keyboard: WASD, mouse (click to lock the pointer), Space, C, Shift.
- **Pause:** Start / Menu / + (P or Esc on keyboard) opens the pause menu: Resume, Settings, Controls, Leave mission
  (asks first). Any player can drive it with the D-pad or left stick, **A** to select, **B** to go back (arrows/WASD,
  Enter, Esc on keyboard). Start / P resumes from anywhere in it.
- **Settings:** **X** in the lobby (Tab on keyboard), or Settings in the pause menu. The player who opens it edits
  their own controls (look and aiming sensitivity, invert, stick response, dead zone, aim assist, vibration; mouse
  sensitivity on keyboard), remembered per controller model. The Game part is shared: volume, radio and menu sounds,
  AI allies, two-player split, field of view, quality (Auto / High / Balanced / Performance), dynamic resolution, HUD and menu
  size, TV safe area (a dashed frame shows the margin while you adjust it), fullscreen and an FPS counter. Everything
  is saved in the browser.
- **Character** (lobby: Settings → Character…): each player picks a body color, skin tone, hair and hair color,
  eyes, mouth and a service animal, with a turning 3D preview. Saved per player slot. "Theme" color keeps the
  theme's usual look (slot color, green plastic…); in Battle everyone wears their team's color but keeps their face.
  AI allies keep the stock look.
- **Service animals:** a dog, cat, camel, alpaca, bear, honey badger or monkey follows you everywhere. When you go
  down it runs over and revives you (5 s, against a teammate's 2.5 s), then rests for 45 s before it can do it again.
  A teammate can take over its revive. Animals can't be hurt and don't block anything. They wait out vehicle rides and
  parachute drops, and catch up if left behind.
- **Healing bombs:** **LB** (H on keyboard) lobs one. It bursts into a rainbow cloud for 8 s: your side heals fast
  inside it (40 HP/s, no wait), and a downed teammate's bleed-out timer stops while they're in it. In Battle it only
  heals your own team. Everyone starts with one and carries up to two; pick more up from the green-cross pickups
  next to every ammo crate (they come back after 40 s). AI teammates drop one at their feet when they're hurt or
  reviving someone. The HUD shows them as ✚ next to your frags.
- **Shoot (M2):** **RT** fire · **LT** aim down sights · **X** reload · **Y** swap weapon · **RB** frag grenade ·
  click **RS** melee. Keyboard: left mouse fire, right mouse aim, R reload, E swap, G frag, V melee.
- **Loadout:** every player carries three guns, one full auto (rifle or SMG), one semi-auto (pistol) and one
  single shot (sniper or pump shotgun). **Y** cycles through them. The HUD lists all three with their ammo.
- **Aim assist (controllers):** each player sets their own in Settings, or in the lobby with **D-pad ◀ ▶**:
  Off, Low, Standard (default), High, Max.
- **Lobby:** **LB / RB** (Q / E) picks the mode, **LT / RT** (Z / X) the difficulty: Recruit, Veteran or Hardmode
  (accurate enemies, short bleed-out, friendly fire on). Each player picks their own **role** with **D-pad ▲ ▼** (↑ ↓);
  picking a role someone else has swaps you. Solo, you hold every core role.
- **Themes:** **Y** (R on keyboard) in the lobby cycles the look and sound of the game. Gameplay is identical in all of them:
  - **Toy Soldiers** (the default): everyone is a one-color plastic army man on a little stand; cap-gun sounds.
  - **Paint:** paintball. Shots fly as paint balls in the shooter's color and splat the map; paint-bomb grenades.
  - **Bricks:** blocky building-brick figures on a studded baseplate; crates are giant bricks, blasters fire studs
    with a plastic click, and brick bombs clatter apart.
  - **Pottymouth:** tiled restroom with toilets and vanities; guns shoot poop, leave brown stains and sound like farts;
    stink bombs.
  - **Classic:** the military look.
  The non-classic themes also tone down grim mission lines (no "executed hostages") and rename weapons. The pick is
  saved in the browser; `?theme=toy|paint|bricks|potty|classic` preselects one.
- **Missions:**
  - **Proving Ground** (tutorial): shooting, then shielded targets that only take damage once someone pings them,
    a revive drill (2P+), a two-person door breach (both press **X** within about half a second), then a live-fire yard.
  - **Two Doors** (hostage rescue): clear the courtyard, stack on the south and east doors (plus the west window at 4P)
    and breach together. On Veteran and Hardmode an early breach gets the hostages executed; Recruit lets you reset.
    Free the hostages (**X** next to them), then lead them to the truck at the gate. They follow the nearest player,
    and anyone's bullets can hit them.
  - **Eye in the Sky:** the Operator sets up a relay (hold **X**), then flies a recon drone from it (**X** at the relay
    to take off and land; left stick flies, right stick looks). Thermal view shows enemies and buried mines; **RT** marks
    the mine or enemy under the crosshair for everyone, **RB** calls one of 3 air strikes (it lands after 1.6 s). Ground
    crosses the mined canyon on the marks (shoot a marked mine from a distance to clear it), clears the village and
    guards the second relay through the 45 s uplink. 4P adds a relay guard and a second ground player.
  - **Twin Locks:** a flooded pumping station in two wings. Every valve and switch opens the *other* wing's way: valves
    drain the other corridor, the pressure lock needs both wings (plus the control room at 3P+) to press together, and
    each wing's switch holds the other wing's gate open for a few seconds. Solo works it all from the West wing.
  - **Long Shot:** Sniper and Spotter on a tower about 150 m from a compound. Only the Spotter's rangefinder (aim with
    **LT**) tells the targets from their guards and reads the range, crosswind and holdover in mils. The Farsight's
    rounds drop and drift, so hold over on the mil marks. Shoot a guard and the targets run for the north gate (fail if
    one gets out). Then the rifles swap and the Sniper runs for the boat. 3P+ adds Security against flankers.
  - **Uplink:** four terminals. The Hacker can't shoot while uploading (**X** at the console, then press the button
    shown, **A B X Y**, as the ring closes; a wrong or mistimed press takes one back; **LT** stops) while the others hold
    off the waves. Hackers swap at each terminal; at 3P+ the last two terminals are hacked at the same time.
  - Your objective is in your player tag, with yellow markers in the world. Failing after a checkpoint lets you retry
    from it (**A**) or restart (**Y**). Each difficulty cleared earns a star (saved in the browser).
  - Players who bleed out come back when the team completes the next objective.
- **Arena:** survive 5 waves together. **Practice Range:** targets, unlimited ammo, no enemies.
- **Battle:** two teams (Blue and Orange) parachute in at opposite ends of a 160 × 120 m field and fight until one
  team has nobody standing. In the lobby each player picks a side with **D-pad ▲▼** (arrow keys). AI soldiers fill
  both teams to 4 each (with AI allies off, only an empty side gets bots, as many as the other side has players).
  Only your own team can revive you, and only teammates get name tags. Each base has a jeep, a tank, a mounted MG
  and a rocket launcher; two more MGs sit on the hill in the middle.
- **Building mode (Bricks theme):** on levels that allow it (the Arena, the Battlefield and custom levels with
  **Building mode** on), cover and structures break apart under fire and explosions, leaving a pile of bricks. Walk over a
  pile to pick the bricks up (everyone starts with 8, carries up to 120; the HUD shows ▦). **D-pad ▼** (B on keyboard)
  switches to building: a ghost shows where the block goes (green: OK, red: blocked or not enough bricks), **RT** places
  it, **X** changes the shape (brick 4, wall 6, step 6 bricks), **Y** turns it. Press **D-pad ▼** again to get your gun
  back. Built blocks can be shot down too, and anything resting on a block that breaks falls with it. The ground, the
  outer walls, ammo crates and big slabs never break. Enemies still path as if the map hadn't changed.
- **Level Creator:** pick **Level Creator** in the lobby's mode list and press Start. You build on a plate (Small,
  Medium or Large) from a palette of pieces: crates, low walls, walls, doorways, window walls, pillars, floor tiles,
  platforms, ramps and rocks, plus player starts, enemy spawns, ammo crates, healing bombs, the two Battle bases, jeeps,
  tanks, mounted guns and rocket launchers. Pieces stack on top of each other.
  - Controller: left stick moves, right stick turns the camera, **LT / RT** zoom, **LB / RB** pick a piece,
    **A** places (hold **A** and move to draw a row of walls or a floor of tiles), **X** erases, **Y** turns 45°,
    **D-pad ◀▶** paints the piece a color, **D-pad ▲▼** raises it (for roofs and bridges), **B** undoes, **View** redoes,
    **Start** opens the menu. Everyone who joined can build at once.
  - Keyboard and mouse: point and click to place (drag to draw), right-click erases, WASD moves, arrow keys turn the
    camera, wheel zooms, Q / E pick a piece, R turns, C paints, [ ] raise, Z undoes (Ctrl+Shift+Z redoes), Esc opens the menu.
  - The menu: test it as an Arena or a Battle (you come back to the editor afterwards), rename it, change its size,
    choose whether it shows up in the lobby as an Arena, a Battle or both, start a new level, open another, delete it,
    or save a copy to a file and load one back (to share levels).
  - Levels save in the browser as you build. A level shows up in the lobby's mode list ("Mighty Bunker · Arena") once
    it's ready: the Arena needs at least one enemy spawn, Battle needs both bases. Without player starts, players begin
    near the south edge. Jeeps and tanks belong to the nearest base; mounted guns and rocket launchers are anyone's.
- **Vehicles and mounted guns** (Battle; the arena has an MG on the raised platform): walk up and press **X** (F)
  to get in or onto the gun, **X** again to get out, **Y** (E) to switch seats. Drive with the left stick (W/S
  throttle and brake/reverse, A/D steer) and look around with the right stick; the camera follows from behind.
  - **Jeep:** fast, a driver and a gunner standing at a 360° MG in the back. The driver is protected; the
    gunner can be shot. Bullets hurt it a little, explosions a lot.
  - **Tank:** one crew member drives and aims the turret (it turns toward where you look, slowly). The cannon
    fires an explosive shell every 3 s; hold **LT** (right mouse) to look through the gunsight. Bullets barely
    scratch it: use grenades, the rocket launcher or another tank.
  - **Mounted MG:** fast and accurate, turns 75° either side, overheats if you hold the trigger (HEAT on the
    HUD). **Rocket launcher:** one big shot every 4 s. Neither can be destroyed; the sandbags are cover.
  - Ramming an opponent with the jeep at speed hurts them. A moving tank drives right over opponents (and
    teammates, with friendly fire on), killing them outright, downed or not; otherwise teammates are pushed aside.
    A wrecked vehicle throws everyone out and explodes.
- **Health (Arena):** health comes back after 4 seconds without being hit. Red screen edges show low health; red arcs
  around the crosshair point at whoever is shooting you.
- **Downed and revive:** at 0 HP you go down: you crawl with your pistol while a bleed-out timer runs. A teammate holds
  **X** next to you (F on keyboard) for 2.5 s to revive you. If the timer runs out you're out until the next wave and
  watch a teammate. Everyone down at once = mission failed. Clearing a wave revives, respawns and restocks everyone.
- **Ammo crate:** the crate with the yellow band behind the spawn. Hold **X** next to it to refill reserves and frags.
- **Ping:** **D-pad ▲** (Q on keyboard) marks the enemy or spot you're aiming at, in every player's view. Ping it again
  to remove it. Teammates show as name tags; downed teammates as a red cross pinned to the screen edge.
- **Enemies:** riflemen (dark, red visor) fight from cover, flank and throw grenades; heavies (gold vest, 3× health)
  walk at you firing. Enemies hear gunfire and call out what they see to their squad.
- The practice range has targets (some moving). They drop when killed and pop back up after 3 seconds.
  Darker targets with a gold band are armored (3× health).
- **Hit feedback:** targets you hit get a health bar (only in your view) and flash white. Shots that miss kick up dust.

### Debug URLs

- `?debug`: performance overlay and live settings (split orientation, FOV, TV safe area).
- `?bench` (or `?bench=2`): performance check. Bots play the Hardmode arena, invulnerable, with 4 (or N)
  viewports; after a 3 s warm-up it measures 30 s and reports average fps, 1% lows, 95th-percentile and worst frame
  times against the target (2P 60 fps, 4P ≥ 30). Uses your Quality setting; dynamic resolution is off unless
  `&dynres=1`. Run it fullscreen on the TV to check the M6 exit criteria.
- `?debug=pads`: controller test page: detected profile, raw vs. mapped input, dead zones, rumble test (press Y).
- `?bots=N`: adds N wandering placeholder players, to test 3–4 player split-screen with fewer controllers.
- `?theme=toy|paint|bricks|potty|classic` picks the theme.
- `?mode=proving-ground|two-doors|eye-in-the-sky|twin-locks|long-shot|uplink|arena|battle|range` and `?difficulty=recruit|veteran|hardmode` preselect the lobby.
- `?debug` also has a **Missions** folder: complete the current objective, make players invulnerable, or kill all enemies.

### Building levels in Blender

Missions are currently laid out in code (`src/content/missions/`), but `src/world/gltfLevel.ts` loads glTF levels
exported from Blender (with "Custom Properties" on). Name objects `spawn_1`..`spawn_4`, `trigger:<name>` (cube empties),
`marker:<name>`, `door:<id>`, `enemy_spawn*` and `ammo*`; give detail meshes a `nocollide` custom property. The table at
the top of that file has the full list.


## Acknowledgements

Thanks to [aPebble](https://pixabay.com/users/apebble-45160680/?tab=sound-effects&order=latest&pagi=1) for sound effects