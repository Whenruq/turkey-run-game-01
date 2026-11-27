[![make.fun · turkey-run-game-01](https://make.fun/badge/turkey-run-game-01.svg)](https://make.fun/bounty/turkey-run-game-01?utm_source=github&utm_medium=readme&utm_campaign=turkey-run-game-01)
[![rank](https://make.fun/badge/turkey-run-game-01/Whenruq/turkey-run-game-01/rank.svg)](https://make.fun/bounty/turkey-run-game-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=turkey-run-game-01)
[![reward](https://make.fun/badge/turkey-run-game-01/Whenruq/turkey-run-game-01/reward.svg)](https://make.fun/bounty/turkey-run-game-01?utm_source=github&utm_medium=readme&utm_campaign=turkey-run-game-01)

# Gobble Run — Escape the Table

A side-scrolling browser runner for the make.fun bounty "Make the best turkey
escape game". Thanksgiving is coming and you are the main course: sprint
across the farm, dodge the preheating oven, duck under the flying carving
knife, leap the fences, and stay out of the farmer's net. Run 1,500 metres
to freedom — or get caught and carved.

Everything is drawn in canvas code (parallax farm, animated turkey, drifting
leaves) and every sound is a WebAudio oscillator. No assets, no network.

## How to play

Open `game/index.html` in a desktop browser (or serve `game/` with any
static file server).

- **Space / W / ↑** — jump (press again mid-air to double-jump)
- **S / ↓** — duck-slide (also slams you down faster in the air)
- **Click / tap** — jump; hold for a higher jump, release to cut it short
- **P** — pause · **M** — mute · **R** — restart on the end screens

You have 3 lives. Corn kernels are worth +25 points; a golden feather
restores a life (max 5). Speed and obstacle density rise with distance.
Reach 1,500 m to escape Thanksgiving!

## Layout

- `game/` — the static game (`index.html` + `src/game.js`), no build step
- `main.ts` — entry program: copies `game/` and `screenshots/` to the
  output directory and writes `dossier.json`
- `serve.ts` — local preview server for the game
- `screenshots/` — screenshots of the game taken by its maker
