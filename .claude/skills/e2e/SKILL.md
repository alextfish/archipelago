---
name: e2e
description: Run, debug or write Archipelago's Playwright browser tests in test/e2e. Use when asked to run the e2e or browser tests, before committing changes to scenes, input, conversations, portals, puzzle entry or test/playwright, and when an e2e test fails or a new one is needed. Not for Vitest unit tests (npm test).
---

# E2E tests

## Run

The dev server must be running. The user often has one open already, so try the tests first:

```bash
node .claude/skills/e2e/run.mjs                          # every test, about a minute
node .claude/skills/e2e/run.mjs test-beach test-forest-ci   # only these
```

- If the runner reports no server, start `npm run dev` in the background and check which port it chose. Set `TEST_PORT` if it is not 5173. Afterwards, stop the server only if you started it.
- Most tests open a visible browser window for up to 30 seconds. Tell the user before running them.
- Full output goes to `temp/e2e/<test>.txt` (gitignored). Search those files rather than rerunning; rerun only after changing something. They hold over 1,000 lines of map loading logs, so never read one whole.

| Test | Covers |
|---|---|
| `test-beach` | Walking to an NPC, a conversation by keyboard |
| `test-forest-ci` | Conversation starts a puzzle series, puzzle solved, return to overworld (headless) |
| `test-forest` | The same test in a visible window; skipped by default |
| `test-forest-movement` | Collision with trees, constraint NPC conversation |
| `test-journal-cave-entry` | Portal into an interior, no browser errors on load |
| `test-translation` | Overworld puzzle entry, constraint glyphs, Translation Mode |

The `*-diag.mjs` and `*-diag-ci.mjs` files are one-off diagnostics, not tests. They bypass the shared helpers, so they load the live map and do not dismiss the intro.

## Which map the tests use

The tests are written for the test map. `initTest` serves `resources/overworld_test.json` in place of `overworld.json`, in the test browser only. **Never overwrite `overworld.json` to make a test pass.**

- `TEST_MAP=live` runs against the real `overworld.json`. Expect failures: NPC IDs and player starts differ between maps.
- `config.mapFile` in `initTest` picks a map for one test.
- `overworld_test.json` is an export of `overworld.tmx`, so edits there need exporting to that file before the tests see them.

## When a test fails

1. Start with the non-browser lines: `grep -v '^\[BROWSER\]' temp/e2e/<test>.txt | tail -30`
2. Then look for these:
   - `Could not find NPC marker`: the ID is not in the map being served.
   - `Player start "..." not found, using default`: only starts in the top-level `sceneTransitions` layer are read.
   - `Timeout waiting for event`: `waitForGameEvent` returns `null` instead of throwing, so a "✅" straight after it means nothing.
   - `Idle timeout`: nothing happened for 10 seconds. The cause is the step before it.
   - The player does not move: a dialogue may be blocking input. `navigateAndWaitForLoad` dismisses the new-game intro.
3. Decide whether the game or the test is wrong, and say which. Do not loosen a check just to get a pass.

Trust the runner's PASS or FAIL over the raw exit code: some scripts log ❌ and still exit 0.

## Writing a test

- Copy the structure of `test/e2e/test-beach.mjs`. Use `initTest`, `navigateAndWaitForLoad` and the other helpers in `test/playwright/helpers.mjs`.
- Name it `test-<area>.mjs` so the runner finds it, and set `headless: true` unless it needs a visible window.
- Throw when `waitForGameEvent` returns `null`. End with `cleanup('Test success - ...')`, and begin failure messages with `Test error: `. The helper exits 0 for any message containing "success", "completed" or "conversation".
- Game events and test markers are described in `BROWSER_MCP_TESTING.md`.
- Add the test to the table above.
