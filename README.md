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
- **Leave the lobby:** **View / Back / −** (Backspace on keyboard).
- **Start:** **Start / Menu / +** (Enter on keyboard).
- **Move:** left stick · **look** right stick · **jump** A · **crouch** B · **sprint** click left stick.
  Keyboard: WASD, mouse (click to lock the pointer), Space, C, Shift.
- **Pause:** Start / Menu / + (P or Esc on keyboard). While paused, View / Back / − returns to the lobby.
- **Shoot (M2):** **RT** fire · **LT** aim down sights · **X** reload · **Y** swap weapon · **RB** frag grenade ·
  click **RS** melee. Keyboard: left mouse fire, right mouse aim, R reload, E swap, G frag, V melee.
- **Loadout:** every player carries three guns, one full auto (rifle or SMG), one semi-auto (pistol) and one
  single shot (sniper or pump shotgun). **Y** cycles through them. The HUD lists all three with their ammo.
- **Aim assist (controllers):** each player sets their own in the lobby or pause menu with **D-pad ◀ ▶**:
  Off, Low, Standard (default), High, Max.
- The greybox yard has practice targets (some moving). They drop when killed and pop back up after 3 seconds.
  Darker targets with a gold band are armored (3× health). Reserve ammo is unlimited on the practice range.
- **Hit feedback:** targets you hit get a health bar (only in your view) and flash white. Shots that miss kick up dust.

### Debug URLs

- `?debug`: performance overlay and live settings (split orientation, FOV, TV safe area).
- `?debug=pads`: controller test page: detected profile, raw vs. mapped input, dead zones, rumble test (press Y).
- `?bots=N`: adds N wandering placeholder players, to test 3–4 player split-screen with fewer controllers.
