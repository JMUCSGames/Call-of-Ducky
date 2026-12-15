COD modern warfare 2 coop clone that is designed first for split screen local multiplayer.
built with missions/levels with complementary tasks that rely on coordination between the players
build it for the web use three.js and gamepad api and optimize for xbox controllers, logitech f310, and switch pro controllers
## Development

See [PLAN.md](PLAN.md) for the full plan and milestones.

```sh
npm install
npm run dev        # dev server (also on your LAN, for testing on the TV machine)
npm test           # unit tests (Vitest)
npm run build      # typecheck + production build to dist/ (static, deployable anywhere)
npm run preview    # serve the production build
```

Add `?debug` to the URL (or press `` ` `` / F3) for the debug overlay: fps, frame-time
graph, sim tick, draw calls, internal resolution and live render settings.
