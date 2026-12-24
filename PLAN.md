# Plan: Split-Screen Co-op Military FPS (Web)

## 0. Scope and framing

- **What we're building:** an *original* co-op military shooter in the style of
  the "special ops" co-op mode: short, replayable missions for 2–4 players, each
  built around tasks the players can only finish by working together.
- **Not a clone:** the name, characters, missions, maps, UI, art and audio are
  all our own. Shared genre mechanics are fine (ADS, regenerating health, revives,
  overwatch roles, star ratings per mission). Recreating MW2's specific missions,
  levels, branding or assets is out. Title: **"Call of Ducky"**.
- **Main goal:** local split-screen for **2–4 players in v1**, controllers first.
  Missions are designed around 2 core roles and scale up to 3–4 players.
- **Later:** online co-op that mixes local and remote players. For example, two
  players on a couch split-screen with a third joining from another house. v1
  doesn't ship this, but the architecture is built for it from day one (§2.1).
- **Reference hardware:** a **14" MacBook Pro (2024, base M4, 10-core GPU)
  plugged into a 1080p TV over HDMI**. Performance budgets, HUD legibility and audio all target this
  setup.
- **Platform:** **Chrome on macOS is the primary target** (it's the reference
  machine). Then Safari on macOS, since it's right there, then Chrome/Edge on
  Windows, then Firefox.
- **Controllers to tune for:** Xbox (One/Series), Logitech F310, Nintendo Switch Pro.

---

## 1. Tech stack

| Concern | Choice | Why |
|---|---|---|
| Build/dev | **Vite** + **TypeScript** | Fast HMR, simple static build |
| Rendering | **three.js** (WebGLRenderer) | Required. WebGPU renderer can come later |
| Physics / character controller | **Rapier** (`@dimforge/rapier3d-compat`) | KinematicCharacterController, fast raycasts for hitscan, dynamic props |
| Navigation | **recast-navigation-js** | Navmesh generation + crowd/pathfinding for AI |
| Level authoring | **Blender → glTF**, with custom properties (glTF `extras`) | Spawns, triggers, cover nodes and objectives authored inside the map |
| Audio | Web Audio API (via three's Audio wrappers or a thin custom mixer) | See split-screen audio notes |
| Tests | **Vitest** | Input mapping, dead-zone math, mission scripting logic |
| Debug | `lil-gui`, `stats.js` / `renderer.info` overlay | Tuning and performance |

---

## 2. Architecture

```
src/
  main.ts                 boot, loop
  core/
    loop.ts               fixed-step sim (60 Hz) + interpolated render
    events.ts             typed event bus
    assets.ts             glTF/texture/audio loading + caching
  input/
    gamepadManager.ts     polling, hot-plug, slot assignment
    profiles/             xbox.ts, f310.ts, switchPro.ts, generic.ts
    actions.ts            action map (Fire, ADS, Jump, Interact, Ping...)
    deadzone.ts           radial dead zone + response curves
    aimAssist.ts
    keyboardMouse.ts      dev fallback (one player)
  render/
    splitScreen.ts        viewport/scissor layout, per-player cameras
    viewmodel.ts          first-person weapon pass
    hud/                  per-player HUD (DOM overlays per viewport)
    postfx.ts
  world/
    level.ts              glTF level loader, extras → entities
    physics.ts            Rapier world wrapper
    nav.ts                navmesh build/query
  game/
    player/               controller, health/downed/revive, loadout
    weapons/              data-driven weapon defs, hitscan, projectiles, grenades
    ai/                   perception, behavior tree, cover selection, squads
    mission/              objectives, triggers, scripted sequences, roles, scoring
  ui/
    menus/                title, join, mission select, settings (gamepad-navigable)
  net/                    (post-v1) transport, snapshots, lobby; stubbed in v1
  content/
    missions/*.ts|json    mission scripts
    weapons/*.json
public/levels/*.glb
```

**Simulation model:** one shared world with up to 4 **player slots**. Each slot
has a `PlayerContext` (input source, camera, HUD, viewmodel, audio). Game logic
never touches the DOM or renderer directly. Players only reach the game through
the action map.

### 2.1 Network-ready from day one (cheap now, expensive to retrofit)
Online play will mix local split-screen with remote players, so a **machine**
and a **player** are separate things:
- A player slot's input source is `LocalPad | KeyboardMouse | Remote(peerId)`. A
  machine (peer) owns 0–4 local slots. Rendering only creates viewports for
  *local* slots.
- Each tick, input becomes a serializable `PlayerCommand` (move/look vectors +
  action bitfield + tick number). The sim reads only commands, never raw pads.
- The sim is kept separate from rendering: stable entity IDs, a seeded RNG
  (no `Math.random()` in game logic), fixed 60 Hz ticks, and state that can be
  snapshotted.
- Planned online model (post-v1): **host-authoritative over WebRTC data
  channels**. Clients predict their own local players and interpolate the rest.
  Lobby/signaling goes through a tiny signaling server. v1 runs as a "host with
  zero remote peers," so the same code path is exercised from the start.

---

## 3. Split-screen rendering

- **One `WebGLRenderer`, one scene, one camera per player.** Each frame, for each
  player: `setViewport` + `setScissor` + `setScissorTest(true)`, then render the
  world, then clear depth and render that player's viewmodel scene.
- **Layouts:**
  - 1P: full screen.
  - 2P: horizontal (top/bottom, the default) or vertical (side-by-side, a setting).
  - 3P: quadrants. The 4th quadrant shows a shared **tactical map** (objectives,
    teammate positions, pings), which is cheap to draw and useful for coordination.
  - 4P: quadrants.
  - Camera aspect and FOV get recomputed per viewport. Vertical split uses a
    horizontal-FOV lock so it doesn't feel zoomed.
  - Thin colored borders in each player's color, so players can find their own
    quadrant at a glance on a TV.
- **Each player sees their own view:** use `camera.layers` so each player's own
  third-person body is hidden from their camera but visible to everyone else,
  and the other way round for first-person-only effects.
- **Performance (the big risk: the scene renders up to 4× per frame):** The
  Apple Silicon GPU is strong for a laptop. The real limit is per-draw-call CPU
  overhead: on macOS, Chrome's WebGL is translated to Metal (via ANGLE), which
  makes each draw call cost more.
  - Most of the cost is CPU/draw calls per viewport. With 4 viewports, each one
    has a quarter of the pixels, but the scene is still traversed and drawn 4 times.
    Keep draw calls per viewport **< 300** at 4P.
  - Shadows: `renderer.shadowMap.autoUpdate = false` and set `needsUpdate = true`
    **once per frame**, not once per viewport. Use one directional light with
    tight cascades/bounds, and baked lighting (lightmaps) for static geometry.
  - Lean on per-camera frustum culling. Use `InstancedMesh` for repeated props,
    merge static geometry, and use texture atlases to keep draw calls low.
  - LOD for enemies/props, plus animation LOD (update skinned meshes at lower rates
    when far away).
  - Dynamic resolution scaling driven by frame time. Post-processing kept minimal
    (FXAA, maybe bloom at 1–2P only), applied per viewport.
  - **Quality presets picked automatically by player count:**
    | Players | Realtime shadows | Render scale | Draw distance | Post |
    |---|---|---|---|---|
    | 1–2P | 1 directional, 1 cascade | 1.0 (dynamic) | full | FXAA + bloom |
    | 3–4P | 1 directional (fallback: blob shadows) | 0.75–1.0 (dynamic) | reduced + fog | FXAA |
  - Animation LOD gets more aggressive at 3–4P. Each enemy's skeleton is
    updated once per frame, not once per viewport.
  - **Resolution control (important on a Mac):** Retina panels and 4K TVs report
    `devicePixelRatio` 2. Without a cap, three.js would render 4× the pixels.
    Cap the pixel ratio and render at **1080p internally**, whatever the display
    is. On the reference 1080p TV that's native, so there's no upscaling blur. The render scale applies on top of that.
  - **Refresh rate:** ProMotion and many TVs run at 120 Hz. The sim stays at a
    fixed 60 Hz, and rendering is capped at 60 by default (a setting allows
    uncapped).
  - **Frame-rate targets on the reference MacBook Pro → TV:**
    | Players | Target | Floor |
    |---|---|---|
    | 1–2P | 60 fps | 60 fps |
    | 3–4P | 60 fps | **30 fps** |
    Dynamic resolution steps in before quality drops below the floor. Input is
    sampled and simulated at 60 Hz even when rendering drops to 30, so aiming
    stays responsive. With this much headroom, 3–4P can try **real shadows
    first** and fall back to blob shadows only if measurements require it.
  - Check on the real MacBook + TV at the end of M1, not M6. Plug it in, with Low
    Power Mode off.
- **HUD:** DOM/CSS overlays positioned over each viewport (crosshair, ammo,
  objective text, hit markers, damage direction, teammate status, ping markers
  projected from world space). Cheap, easy to style, scales with the layout.
- **TV-ready:** HUD stays inside a **title-safe area** (5% inset, adjustable
  overscan calibration in settings). Minimum text size is chosen for reading
  from ~3 m on a quadrant. There's a HUD scale setting. Everything important
  can be read in a quarter of the screen.

---

## 4. Input: Gamepad API

### 4.1 Device handling
- Call `navigator.getGamepads()` once per frame (the API is poll-based). Listen to
  `gamepadconnected` / `gamepaddisconnected` for hot-plug.
- Browsers only expose a pad after a button press, so the **join screen is "Press
  (A) to join"** with 4 slots. A press claims the next free slot and binds that
  pad. Players can join or leave in the lobby, and mixing controller types is fine.
- **4-pad limits:** on Windows, XInput supports at most 4 devices, and Xbox pads
  and F310s in X mode both count toward that. macOS has no such cap, but 4
  Bluetooth pads plus other Bluetooth devices can add latency, so offer a USB
  option. Chromium's `getGamepads()` array can have gaps and reuses indices after
  reconnects, so slots are bound by `Gamepad` identity + index, not by array
  position. This needs testing with 4 real pads early (M1).
- If a pad disconnects mid-game: pause and show "Reconnect controller for Player
  N." Any unbound pad that presses a button can take the empty slot.
- Keyboard + mouse fallback for P1 during development.

### 4.2 Controller profiles
Detect by `gamepad.id` (vendor/product IDs) and `gamepad.mapping`:

| Controller | Detection | Notes |
|---|---|---|
| Xbox One/Series | vendor `045e` | `mapping === "standard"` across browsers. Analog triggers. Rumble via `vibrationActuator` (`dual-rumble`) in Chromium |
| Logitech F310 | vendor `046d`, product `c21d` (XInput) / `c216` (DirectInput) | **XInput mode (switch on "X")** = standard mapping, treated like Xbox. **DirectInput mode** gives a non-standard layout: ship a remap table *and* show a "flip the switch on the back to X" hint. **macOS caveat:** macOS has no XInput driver, so in X mode the F310 may not show up at all in Chrome on Mac. Expect **D mode + remap table to be the Mac path**, and flip the hint per OS. Verify this first in M1. **No rumble** |
| Switch Pro | vendor `057e`, product `2009` | Standard mapping in Chromium (USB and BT). Firefox mappings vary, so ship a fallback table. **Digital ZL/ZR** (no analog triggers). Face buttons: the standard mapping is *positional*, so show Nintendo glyphs (B at the bottom, A on the right). Optional setting: "use Nintendo confirm/back layout" in menus |
| Unknown | anything else | Generic standard mapping + an in-game remap screen |

- **Button glyphs per profile** in the HUD and menus (Xbox / Logitech / Nintendo
  labels). All glyphs drawn in-house.
- **Rumble:** a capability flag per profile. Haptic events (fire, damage,
  explosions) are skipped quietly when the pad doesn't support them.
- **Stretch: Switch Pro gyro aim** via WebHID (Chromium only, needs user
  permission). A very good fit for a shooter.

### 4.3 Feel
- Radial dead zone (per-profile default; the Switch Pro and F310 sticks have more
  slop than Xbox) with rescaling so there's no jump at the edge.
- Response curves (linear / exponential / dynamic). Separate look sensitivity for
  hip-fire and ADS. Invert Y.
- **Aim assist** (essential with controllers): slowdown/friction near targets,
  light rotational assist while moving, a small ADS snap on engagement. Tunable,
  can be turned off.
- Trigger thresholds so digital and analog triggers feel the same for Fire/ADS.
- Debug page `/?debug=pads`: live raw axes and buttons per pad, the detected
  profile, and the dead-zone visualization. Used to tune each of the 3 target
  controllers.

### 4.4 Default action map (controller)
LS move · RS look · LT/ZL ADS · RT/ZR fire · A jump · B crouch/slide · X reload/interact
(hold) · Y swap weapon · LB/L tactical · RB/R lethal · L3 sprint · R3 melee ·
D-pad up **ping/mark** · D-pad down role gadget · Start pause · Back/– scoreboard/objectives.

---

## 5. Core gameplay

- **Movement:** walk/sprint/crouch/slide, mantle low walls, lean optional. Rapier
  kinematic capsule.
- **Weapons (data-driven JSON):** hitscan rifles/SMGs/pistol/shotgun/sniper with
  recoil patterns, spread, ADS zoom, reload states; projectile launcher; frag/flash/smoke.
  Penetration through thin materials (optional).
- **Health:** regenerating health, damage direction indicator.
- **Downed & revive (the core co-op loop):** at zero HP a player goes **down**,
  crawls with a pistol, and their bleed-out timer starts. Any teammate holds Interact
  to revive. Everyone down = mission failed.
- **Friendly fire:** **off by default**. **Hardmode** turns it on (see §6
  difficulty tiers). FF events are tracked and show up on the results screen.
- **Pings/marks:** D-pad up drops a world marker (enemy/location/item). The
  marker shows up in every viewport, colored by player. Split-screen players can
  see each other's screens, but marks make coordination precise, and they're
  essential for remote players later.
- **Teammate awareness:** an outline/nameplate through walls, plus an off-screen
  direction arrow.
- **Enemy AI:** perception (sight cone + hearing from gunfire), a behavior tree
  (patrol → investigate → engage → take cover → flank → retreat), cover-point
  selection from authored nodes, a squad coordinator so enemies don't all rush,
  and grenade flush-outs. Difficulty scales accuracy, reaction time, damage and
  count.

---

## 6. Mission design: coordination by construction

### Design principles
Every mission needs at least one mechanic that **can't be solved solo**:
1. **Asymmetric roles:** players get different tools or views (drone vs ground, hacker vs guard).
2. **Information asymmetry:** only one player can see what the other needs to know.
3. **Simultaneous actions:** two things must happen at once (dual breach, twin keys).
4. **Split paths:** players get separated and have to unlock or protect each other's route.
5. **Overwatch/cover:** one player is vulnerable while acting and the other protects them.

**Difficulty tiers:** Recruit → Veteran → **Hardmode**. Each step scales enemy
accuracy, reaction time and count. Hardmode also turns on **friendly fire** and
shortens bleed-out timers. Each mission has a par time and a star rating
(one star per tier cleared), so missions are worth replaying.

### Scaling to 3–4 players
Missions are built around **2 core roles** (always filled) plus **optional
roles** that are added at 3P/4P, so the core coordination puzzle never breaks:
- Optional roles add another layer to the puzzle, like a second breach team, a
  second spotter or a guard for the relay. They should never make a core role
  unnecessary.
- Each mission lists its role table: `core: [A, B]`, `extra: [C, D]`. With 3–4
  players, the lobby assigns extra roles; players can swap before launch.
- Enemy count/health scales with the player count. Revives get easier with more
  bodies, so bleed-out shortens slightly per extra player.

### Mission slate (original concepts)
| # | Working name | Core coordination mechanic |
|---|---|---|
| # | Working name | Core coordination mechanic (2 roles) | Extra roles at 3–4P |
|---|---|---|---|
| 1 | **Proving Ground** | Tutorial: revive, ping, synchronized door breach, cover-while-reloading drills | Same drills, sized for 4 |
| 2 | **Eye in the Sky** | Operator flies a recon drone with thermal view and limited strike charges; Ground player moves on foot. The Operator has to mark threats and clear the path. Ground has to protect the drone's ground relay | Second ground player; relay guard |
| 3 | **Twin Locks** | A flooded facility split into two wings. Each player's valves and switches open the *other* player's route. Timed sections need both at once | A third/fourth player joins a wing or holds the central control room |
| 4 | **Long Shot** | The Sniper's scope hides the wider picture; the Spotter has a rangefinder, reads off range/wind and marks targets. Then the roles swap for the exfil | Second sniper team, or a close-security player guarding the perch |
| 5 | **Two Doors** | Hostage rescue: synchronized breach through two entrances with a brief slow-mo. If anyone goes early, the hostages are executed | Teams of 2 per door; 4P adds a window entry |
| 6 | **Uplink** | Hack-and-hold: the Hacker can't shoot while uploading (a rhythm/minigame on the controller) and the Guard defends against waves. They swap at each terminal | Two terminals at once |
| 7 | **Wire Job** | Defusal under fire: the Tech sees the device panel; the Analyst has the schematic on the other side of the building. They have to talk it through | Escorts for each, under fire |
| 8 | **Quiet Hours** | Stealth: the Scout has a motion scanner but only a knife; the Marksman has a suppressed rifle but no scanner. Bodies spotted = alarm | Body-hider / camera disabler |
| 9 | **Hard Exit** | Vehicle chase: Driver + turret Gunner, then a final on-foot defense until extraction | Second gunner; rear-hatch launcher |

Build order: 1 → 5 → 2 → 3 (one mission per mechanic type first), then the rest.

### Mission scripting system
- Missions are TS modules / JSON built from **objectives**, **triggers** (volumes
  from glTF extras), **events** and **role assignments**:
  ```ts
  objective("breach", {
    text: { breachA: "Stack on the north door", breachB: "Stack on the east door" },
    complete: allOf(roleInVolume("breachA", "north_stack"), roleInVolume("breachB", "east_stack"),
                    rolesPressed(["breachA", "breachB"], "interact", { windowMs: 500 })),
    onComplete: [slowMo(1.5), spawnWave("hostage_guards")],
  });
  ```
- Scripts refer to **roles, not player numbers**. That's what lets the same
  script run at 2P, 3P or 4P, and later with remote players.
- Each player gets their own objective text and HUD markers (role-aware).
- Checkpoints, fail conditions, a timer, and a scoring breakdown at the end of the mission.

---

## 7. Split-screen audio

There is only one set of speakers (usually stereo TV speakers), so a single
physical listener is a compromise:
- Each sound is spatialized against the **closest player's** listener, and panned
  slightly toward that player's side of the screen (left/right column in
  quadrants or vertical split; centered for top/bottom).
- At 3–4P, the number of voices is capped and sounds are prioritized (gunfire
  near any player > distant ambience). Mixing is mostly mid-range, since TV
  speakers have little bass.
- Per-player sounds (own gunfire, hit markers, "you're downed") are louder and
  centered toward that player's side.
- Voice lines / radio are named by role ("Overwatch, I'm in position") so it's
  obvious who they're for.

---

## 8. Art and content direction

- **Decided: stylized low-poly / clean "military toy" look.** It fits rendering
  up to 4× per frame on an iGPU and is achievable without a big art team. Flat
  or gradient-mapped materials, few textures, strong silhouettes.
- CC0 sources to prototype with (Kenney, Quaternius, Poly Haven textures), Mixamo
  for humanoid animations. Replace with custom assets over time.
- Four clearly distinguishable player characters (color + silhouette, colorblind-safe
  palette). Each player's color matches their viewport border, pings and HUD accents.
- Levels greyboxed in Blender first, with gameplay extras (`spawn_1..4`,
  `trigger:*`, `cover`, `nav_exclude`, `objective:*`).

---

## 9. Menus and UX

- Fully gamepad-navigable UI (focus rings, D-pad/stick nav, A/B confirm/back
  following the profile).
- Flow: Title → **Join (press A, up to 4)** → mission select → role assignment
  (core + extra roles, swap freely) → difficulty (Recruit / Veteran / Hardmode,
  with "friendly fire ON" clearly shown for Hardmode) → loading → mission → results.
- Menus are designed for a TV across the room: large type, high contrast, all
  inside the safe area.
- Settings per player: sensitivity, ADS sensitivity, invert, dead zone, aim assist,
  FOV, glyph style, rumble. Each player edits their own settings with their own
  pad. Global: 2P split orientation, resolution scale, quality, HUD scale,
  overscan/safe area, volume, colorblind modes, subtitles.
- Fullscreen API toggle (and a "launch fullscreen" hint for the TV). Pause pauses
  for everyone.
- Save progress/stars/settings to `localStorage`.

---

## 10. Milestones

| Milestone | Deliverable | Exit criteria |
|---|---|---|
| **M0: Skeleton** (≈1 wk) | Vite+TS+three, fixed-step loop, asset loader, debug overlay | Builds, deploys as a static site |
| **M1: Four players in a greybox** (≈2–3 wk) | Gamepad manager + 3 profiles + pad debug page; 1–4P split-screen renderer + quality presets; Rapier capsule movement; join screen; `PlayerCommand` input path (§2.1) | 4 mixed pads, 4 viewports, on macOS Chrome; all 3 controller types move and look correctly; **perf measured on the MacBook Pro → TV** (2P 60 / 4P ≥30 fps) |
| **M2: Shooting** (≈2–3 wk) | Weapons, viewmodels, ADS, recoil, aim assist, grenades, HUD, rumble | Feels good on Xbox, F310 and Switch Pro (playtest checklist) |
| **M3: Enemies** (≈3 wk) | Navmesh, AI behavior tree, cover, squads; health/downed/revive; pings | Can clear a greybox arena together; revive loop works |
| **M4: Mission framework + first 2 missions** (≈3 wk) | Scripting system (role-based), glTF extras pipeline, objectives/roles + 3–4P role scaling, difficulty tiers incl. Hardmode FF, results screen; Proving Ground + Two Doors | Both missions playable start→finish with stars at 2P **and** 4P |
| **M5: Mission expansion** (≈4–6 wk) | Eye in the Sky, Twin Locks, Long Shot, Uplink | Each mission playtested at 2P and 4P; coordination mechanic confirmed to be required; no idle extra roles |
| **M6: Polish & performance** (≈3 wk) | Art pass, audio, TV-ready menus/settings, safe area, dynamic resolution tuning, Firefox/Safari pass | Perf targets met on the reference laptop → TV; no blocking issues on target browsers |
| **M7: Online co-op** (post-v1) | Signaling server + lobby, WebRTC host-authoritative sync, prediction/interpolation, mixed local+remote slots (e.g. 2 couch + 2 remote); server image on GHCR via Releases + host auto-update (§10.1) | A mission completes with 2 machines, 2 local players each |
| **Stretch** | Wire Job, Quiet Hours, Hard Exit; Switch Pro gyro via WebHID; WebGPU renderer (Chrome's WebGPU runs directly on Metal, with much cheaper draw calls; the strongest perf upgrade for 4P on a Mac) | — |

### 10.1 Deployment

**Frontend → GitHub Pages (from M1 onward)**
- A GitHub Actions workflow (`.github/workflows/pages.yml`) runs on every push
  to `main`: `npm ci`, `npm test`, `npm run build`, then publishes `dist/` with
  `actions/upload-pages-artifact` + `actions/deploy-pages`. Pages source is set
  to "GitHub Actions" in the repo settings.
- Vite's `base: './'` already makes the build work under
  `https://<owner>.github.io/<repo>/` with no per-repo config. Rapier's WASM is
  bundled inline (the `-compat` package), so nothing extra needs serving.
- Pages is served over HTTPS, which matters: browsers only expose the Gamepad
  API (and WebHID, later) in a **secure context**. `localhost` counts, but a
  plain `http://192.168.x.x` LAN address does not. To play on the TV, open
  the Pages URL (or `localhost` on the MacBook itself), not the dev server's LAN
  address.
- PR checks: the same workflow runs typecheck + tests + build on pull requests,
  without deploying.

**Backend → GHCR images on GitHub Releases (M7, online co-op)**
- The backend (signaling/lobby server, later anything else online play needs)
  lives in `server/` in the same repo, with its own `Dockerfile`.
- When a GitHub Release is published (tag `vX.Y.Z`), a workflow
  (`.github/workflows/release-server.yml`) builds the image and pushes it to
  **GHCR**: `ghcr.io/<owner>/<repo>-server:vX.Y.Z` plus `:latest`. It's
  multi-arch (`linux/amd64`, `linux/arm64`) via `docker/build-push-action`. The
  release notes record the image digest.
- **The server host pulls; CI never pushes to it.** A small updater on the host
  checks the GitHub Releases API every few minutes. When it sees a newer
  release, it `docker pull`s the image by digest, runs a health check, swaps
  containers, and keeps the previous image for a one-command rollback. The host
  needs no inbound access from CI and only a read-only token for
  GHCR/Releases (or none if the package is public).
- Updater options: a systemd timer + ~50-line script (recommended: simple and
  pins to *releases*, not just tags), or an off-the-shelf poller like
  Watchtower set to watch only this container.
- The frontend reads the backend URL from build-time config
  (`VITE_SIGNAL_URL`), so Pages builds point at the production server.
  Client/server protocol versions are checked at connect, so a newer Pages
  build and an older server fail clearly instead of strangely.

---

## 11. Testing

- **Unit (Vitest):** dead zones/curves, profile remapping (recorded `Gamepad`
  snapshots per controller), action map, mission objective logic, weapon damage math.
- **Controller matrix:** each of the 3 controllers × (macOS Chrome, macOS Safari, Windows Chrome/Edge, Firefox) ×
  (USB, Bluetooth where relevant). Checklist: detection, mapping, glyphs, triggers,
  rumble, hot-plug, dead zones. Plus a **4-pad session with mixed types** (e.g. 2
  Xbox + F310 + Switch Pro), including unplugging and replugging mid-game.
- **Performance:** in-game frame-time graph + `renderer.info` draw calls/triangles
  per viewport. Budget alerts in dev builds. A repeatable 4P benchmark flythrough
  run on the **reference laptop connected to the TV** at every milestone.
- **Determinism check (supports later online):** replay a recorded
  `PlayerCommand` stream with a fixed seed and assert the same final state.
- **Co-op playtests:** for each mission at 2P and 4P, check whether players
  actually had to communicate, and whether anyone sat idle at any point.

---

## 12. Risks

| Risk | Mitigation |
|---|---|
| Rendering up to 4× per frame on a laptop (WebGL→Metal draw-call overhead on macOS) | Low-poly art, baked lighting, auto quality presets by player count, blob shadows at 3–4P, dynamic resolution, perf measured on real hardware from M1 |
| 4 pads at once (XInput's 4-device cap, index reuse in browsers) | Bind slots by pad identity, test with 4 physical pads in M1 |
| Retrofitting online play later | Command-based input, seeded RNG, role-based scripts and the slot/peer split from day one (§2.1); determinism test in CI |
| Missions designed for 2 feel thin or crowded at 4 | Core + extra role tables per mission, playtested at both counts |
| Gamepad API varies across browsers (esp. Switch Pro / F310 DirectInput on Firefox) | Profile tables keyed by browser + id, remap screen, pad debug page, Chromium as primary target |
| Aim on controllers feels bad without assist | Aim assist + curves in M2, tuned per controller |
| Co-op mechanics feel forced or leave one player idle | Playtest each mission for "idle time"; roles swap mid-mission |
| Scope creep (9 missions, vehicles, AI) | Ship M4 as a vertical slice before expanding |

---

## 13. Decisions log

| # | Question | Decision | Where it landed |
|---|---|---|---|
| 1 | Player count in v1 | **1–4 players** (3–4P quadrants in v1) | §0, §3, §4.1, §6 role scaling, M1/M4 |
| 2 | Art direction | **Stylized low-poly** | §8 |
| 3 | Friendly fire | **Off by default; on in Hardmode** | §5, §6 difficulty tiers, §9 |
| 4 | Online co-op | **Yes, later. Mixed local split-screen + remote players** | §2.1, M7 |
| 5 | Target hardware | **14" MacBook Pro (2024, base M4) → 1080p TV**; macOS Chrome primary | §0, §3 perf + TV safe area, §4, §7, §11 |
| 6 | Frame-rate floor | **2P: 60 fps. 3–4P: 60 target, 30 fps floor** | §3, M1 |
| 7 | Deployment | **Frontend: GitHub Pages via Actions. Backend: GHCR images built on GitHub Releases; the host polls and pulls** | §10.1, M7 |
| 8 | Enemy AI structure (M3) | **State machine (patrol → investigate → engage → flank → retreat) + squad coordinator tokens** instead of a behavior tree library: easier to read and test at this size. Revisit if mission scripting needs more behaviors | §5, `src/game/ai/` |
| 9 | Test mode before missions (M3) | **Arena**: 5 waves on the greybox, Recruit/Veteran/Hardmode, plus the practice range, picked in the lobby | M3, README |
| 10 | Mission levels (M4) | **Laid out in TypeScript (`LevelSpec`: boxes, markers, trigger volumes, doors) for now.** The glTF-extras loader exists and is tested, so Blender levels can replace them without script changes | §6, §8, `src/world/` |
| 11 | Breach timing and failure (M4) | **Presses within 0.6 s count as together. An early breach in Two Doors fails on Veteran/Hardmode and resets with a warning on Recruit.** Stations nobody holds (Window at 2–3P) don't count | §6 |
| 12 | M5 coordination mechanics | **Eye in the Sky:** the drone pilot's body stays at the relay and can't shoot; mines are invisible except on the drone's thermal view until marked. **Twin Locks:** every device opens the *other* wing's obstacle; timed gates won't close on a player. **Long Shot:** real bullet drop and wind for the Farsight (380 m/s), readable only through the rangefinder (range, crosswind, holdover in mils); killing a guard sets off the alarm. **Uplink:** a rhythm minigame (A/B/X/Y on the beat, ±0.22 s) that locks out the hacker's guns. Solo: one player holds every role (Twin Locks' West devices work both wings; Long Shot carries rifle, rangefinder and Farsight) | §6, `src/game/drone.ts`, `hack.ts`, `src/content/missions/` |
| 13 | M6 polish scope | **Menus:** one gamepad-driven menu system for pause and settings (D-pad/stick, A/B, repeat on hold), owned by the player who opened it; per-player controls saved per controller model, shared settings saved once. **Dynamic resolution:** 1 s windows of frame time; drop 10% below ~53 fps, climb 5% after 5 s of headroom, and don't retry a level that failed for 30 s; range 60–100% of the quality preset. **Audio:** still synthesized (plus the theme's recordings), with a priority voice cap, a 70 Hz high-pass for TV speakers and a separate radio/menu volume; real recorded effects can drop in the same way the Pottymouth farts did. **Art:** per-player headgear (helmet, wide-brim hat, cap, radio antenna) so players differ by shape, not only color; baked ground shading on level geometry. **Perf check:** `?bench` reports fps against the targets | §3, §4.3, §7, §8, §9 |
| 14 | AI allies for empty slots | **Empty slots get AI teammates in missions and the arena (setting, on by default).** They are sim players driven by `AllyBrain` producing the same `PlayerCommand` as a pad, so damage, downed/revive and weapons need no special cases. They have no viewport and no role; their Interact never counts as a mission press; enemy counts and 3–4P objectives still scale with *humans* only (`Sim.playerCount`); they do 60% damage; and a mission fails when every human has bled out. Behavior: revive downed teammates, shoot enemies that are already in the fight (never passive or unaware far-off ones, so stealth isn't blown, and never with a teammate or hostage in the line of fire), follow the nearest human, and teleport back if left 45 m behind or stuck | §6, `src/game/ai/ally.ts` |

| 15 | Battle mode and vehicles | **Two teams, humans pick sides, AI soldiers fill both to 4.** Same sim player for everyone (`SimPlayer.team`); hostile = different team, friendly fire off by team. Drop-in by parachute (slow fall, air control) around `team_a` / `team_b`. **Vehicles are sim entities** (`src/game/vehicle.ts`): a kinematic box riding above the ground, a character controller only for sliding along walls, height from ground rays; seats with driver / gun / exposed flags, so the jeep gunner can be shot and the tank crew can't. Mounted guns are the same type, immobile, with a firing arc and `Infinity` health. MG overheats; cannon and rocket fire one explosive round per press. AI never drives; it mans emplacements facing a seen foe and the gun of a jeep a teammate is driving. Vehicles are placed by level markers (`jeep_a`, `mg_hill`…) so later missions can use them | §5, `src/game/vehicle.ts`, `battle.ts`, `src/content/vehicles.ts`, `src/world/battlefield.ts` |
| 16 | Add-ons: character looks, healing bombs, service animals | **Looks** are cosmetic only: a `Look` of option indexes per slot (`src/content/looks.ts`, saved as `cod.look.pN`), resolved to values the sculptors use for face, hair and skin. Battle keeps team body colors. Edited in a lobby-only Character menu with its own lit turntable scene drawn into the left of the screen. **Healing bombs** are a grenade `kind` (same physics, shorter throw, 0.9 s fuse) that spawns a `HealCloud` (4 m, 8 s, 40 HP/s for the thrower's team; pauses bleed-out). Pickups: `powerup_*` markers plus one beside each ammo crate. Thrown with Tactical (LB / H). **Service animals** are sim entities with no collider and no health: they walk the navmesh (no physics body, so they never block or soak shots), revive their owner through the normal `Health.progressRevive` at half speed (reviver id `100 + slot`, so the HUD and allies can tell), then cool down 45 s; teammates and AI may take over a pet's revive | §5, `src/game/pet.ts`, `powerups.ts`, `src/render/addonModels.ts`, `characterPreview.ts` |
| 17 | Level Creator | **In-game, controller-first (keyboard + mouse too), reached from the lobby's mode list.** A level is a list of placed pieces (`src/world/customLevel.ts`: catalog, 45° turns, a base height for stacking) that converts to an ordinary `LevelSpec` with the plate and perimeter walls added, so the navmesh, AI, themes, arena and Battle need no changes. Building pieces become blocks; gameplay pieces become the usual markers (`spawn_N`, `team_a/b`, `jeep_a1`…, `powerup_N`, enemy spawns, ammo crates). Each level picks whether it is listed as Arena and/or Battle and is listed only once it's playable. The editor (`src/editor/levelEditor.ts`) draws only the grid, cursor, ghost and markers; the level's real look is rebuilt by the app at most ~8 times a second while drawing. Saved to `cod.levels`; files are the same JSON | §8, `src/world/customLevel.ts`, `src/editor/` |
| 18 | Building mode | **Bricks theme only, per level (`LevelSpec.building`; on for the Arena, the Battlefield, and custom levels that switch it on).** The level picks its breakable blocks by rule (`breakableIndices`: not floor/ammo/water/doors, not touching the bounds, footprint ≤ 80 m², height ≤ 5 m), so authors don't tag pieces. `src/game/building.ts` gives each a health from its volume and owns its existing collider; bullets (players, enemies) and blasts (×2.5) wear it down; breaking removes the collider, drops a brick pile on the ground and brings down whatever rested only on it. Piles are picked up by walking over them. Build mode (D-pad ▼ / B) puts three shapes on a 0.5 m grid where you look, squared to your facing, refused if anything is in the way. Rendering: breakable and built blocks are merged per color in `src/render/brickWorks.ts` and rebuilt only when `Building.version` changes. The navmesh stays static (AI paths ignore changes) | `src/game/building.ts`, `src/render/brickWorks.ts` |

### Still open
- Nothing blocking. M0–M3 are done; M6 (polish) is built: settings and pause menus, dynamic resolution, safe area and HUD size, audio mix and voice cap, player silhouettes, and `?bench`. Its exit criteria still need the hardware: run `?bench` and `?bench=2` fullscreen on the reference MacBook Pro → TV, and a Safari pass (Firefox 162 loads and plays cleanly with no console errors; headless Firefox on a dev Mac ran `?bench=4` at about 60 fps). Before that, M4 (missions) is in review: the mission framework, Proving Ground and Two Doors are playable at 1–4P, but still need a real 2P and 4P playtest with controllers. M5: Eye in the Sky, Twin Locks, Long Shot and Uplink are built and pass scripted start-to-finish runs at 2P and 4P (plus solo checks); the real 2P/4P controller playtests in the exit criteria are still to do, especially tuning the Uplink beat timing, Long Shot wind and the Twin Locks gate times. M3 perf: 4P mid-wave holds 60 fps in a production build (AI costs about 0.1–0.2 ms per tick). M1 perf check on the reference MacBook Pro (M4) → 1080p TV: **4P holds 60 fps** with the current 3–4P preset (shadows on, render scale 0.85).
- Backend host: where will it run (home server, a VPS)? Not needed until M7.
