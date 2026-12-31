# AI Agent Guidelines for Archipelago

This document contains specific instructions and guidelines for AI coding agents (such as Claude Code and GitHub Copilot) working on the Archipelago project.

> **For comprehensive architecture documentation**, see [ARCHITECTURE.md](ARCHITECTURE.md).  
> This file focuses on agent-specific workflows and considerations.

## Quick Reference

**Project Type**: Bridge-building puzzle game with clean MVC architecture

**Key Architectural Rule**: Keep model/ pure and framework-independent. All game logic in model/, rendering in view/, orchestration in controller/.

**Documentation**:
- [ARCHITECTURE.md](ARCHITECTURE.md) - Comprehensive architecture guide
- [PUZZLE_SERIES_ARCHITECTURE.md](PUZZLE_SERIES_ARCHITECTURE.md) - Refer when dealing with puzzle series
- [COORDINATES.md](COORDINATES.md) - Refer any time dealing with coordinate systems, camera zoom levels, and screen/world mappings
- [TRANSLATION_MODE_ARCHITECTURE.md](TRANSLATION_MODE_ARCHITECTURE.md) - Refer when dealing with glyphs or the translation overlay scene

## Essential Architectural Constraints

When writing code, you **must** adhere to these layer separation rules:

### Model Layer (`src/model/`)
* ✅ Pure TypeScript logic and data structures
* ✅ Fully unit-testable without mocks
* ❌ NO Phaser, React, or any UI framework imports
* ❌ NO rendering or input handling code
* ❌ NO dependencies on view/ or controller/

### View Layer (`src/view/`)
* ✅ Phaser scenes, sprites, and visual components
* ✅ Read from model through well-defined interfaces
* ❌ NO game logic or puzzle solving code
* ❌ NO direct model state mutation (must go through controller)

### Controller Layer (`src/controller/`)
* ✅ Orchestration between model and view
* ✅ Input handling and state coordination
* ❌ NO puzzle logic (belongs in model)
* ❌ NO rendering code (belongs in view)

## Code Generation Guidelines

When generating or modifying code:

### Respect Layer Separation
* Place game logic in model/, never in view/ or controller/
* Keep model/ free of any UI framework dependencies
* Don't introduce framework-specific logic into model/
* Don't add hidden global state or event buses
* Prefer dependency injection and callbacks over implicit coupling

### Testing Requirements
* Write unit tests for all new model/ classes in test/model/
* Tests should use real objects, not mocks (for model layer)
* Update existing tests when behaviour changes - no "legacy tests"
* Ensure tests are deterministic and readable
* All new code should be immediately followed by tests

### Code Quality Standards
* Prioritise clarity over cleverness
* Use meaningful names: `bridgeStart` not `s`
* Keep classes small and focused (< 200 lines ideally)
* Extract shared logic to avoid duplication
* Prefer consistency with surrounding code, especially in how similar functions are named and called
* Prefer explicit code over implicit magic

### When In Doubt
Prioritise: **Clarity → Testability → Architectural Consistency**

### Consistency with Existing Code
* Treat consistency as a requirement, not a nice-to-have
* Prefer to call similar functions in the same way across the codebase unless there is a clear reason not to
* If a requested change would be inconsistent with surrounding or similar code, stop and double-check with the user before implementing it

## Coding Style

* **Imports**: Use path aliases defined in tsconfig.json: `@model`, `@view`, `@controller`, `@helpers` rather than `../model`
* **Spelling**: Use British spellings everywhere possible: "colour", "standardise", etc. Only use American spellings when interfacing with external APIs (HTML, Phaser) that require them
* **Initialisms**: Keep all letters the same case. Use `startID` or `idStart`, never `startId`

## Project-Specific Context

### Player Puzzle State Transitions

The player's state can be:
- Exploring the overworld
- Exploring a building interior (a separate Tiled map running in `InteriorScene`)
- Solving an overworld puzzle on a puzzle version of the overworld view
- Talking to an NPC
- Solving a BridgePuzzle on a separate screen
- Translating in-game language on the translation mode overlay

When the player solves an overworld puzzle, the bridges are added to the OverworldScene's collisionArray to make them walkable. The map read from Tiled contains a "collision" layer which we **NEVER CHANGE**.

### Overworld Map Files

There are two Tiled source maps in `resources/`, but the game loads only **`overworld.json`**:

| Tiled source | Purpose | Reference export (not loaded by the game) |
|---|---|---|
| `map.tmx` | The real game map | `overworld_map.json` |
| `overworld.tmx` | Playtest/dev test map | `overworld_test.json` |

* The human developer overwrites `overworld.json` from one map or the other, so check which map it currently holds before drawing conclusions from it
* The export target saved in **both** `.tmx` files is `overworld.json`, so re-exporting either one in Tiled replaces the map the game uses
* The reference exports can be out of date; treat the `.tmx` files as the source of truth
* `overworld.json` should be about 3 MB as exported by Tiled. If it is about 25 MB, something has reformatted it with one tile per line: re-export it from Tiled
* Never read these files whole. Use a script or targeted search instead
* Agents may make simple programmatic edits to the `.tmx` files (except collision layers). The matching JSON must then be re-exported, so say when that is needed

### Scene Transitions

**Never call `scene.start()` after gameplay begins** — it destroys the current scene and all in-memory state; it is only valid for the very first scene launched from `main.ts`.

Always use `scene.sleep()` / `scene.wake()` (or `scene.launch()` for a first-time start), including for overlay scenes such as `OverworldHUDScene`, `TranslationModeScene`, and `ConversationScene`.

### Source Control

We use git. **AI agents ONLY commit to git when explicitly instructed.** The human developer makes git commits and pushes. You can use git to revert or stash changes if needed, but never commit unless specifically explicitly told to. However you are encouraged to read git logs to understand recent commits.

## Testing Best Practices

### When to Run Tests

* **After every significant edit**: run `npm test` and `npx tsc --noEmit` before reporting the work as done, and report any failures
* **Before a commit** that touches scenes, input, conversations, portals, puzzle entry or `test/playwright/`: also run the E2E tests, with `node .claude/skills/e2e/run.mjs`
* See `.claude/skills/e2e/SKILL.md` for running, debugging and writing E2E tests. They always use the test map, so never overwrite `overworld.json` for them

### Playwright E2E Tests

CRITICAL: Playwright tests are slow and synchronous. Optimise for efficiency:

1. **Run once, grep multiple times**: Playwright tests take 15-60+ seconds to complete
   - Run the test ONCE, save output to a file, and search that file: `node test/e2e/test-name.mjs 2>&1 | Out-File test-output.txt -Encoding utf8; Get-Content test-output.txt | Select-String -Pattern "bridge"`
   - Then grep that file for different patterns: `Get-Content test-output.txt | Select-String -Pattern "pattern"`
   - Only re-run the test if you've changed code that affects it

2. **Don't repeatedly run for different log searches**: Each test run costs time
   - ❌ BAD: Run test → grep A → run test → grep B → run test → grep C
   - ✅ GOOD: Run test once → save output → grep A → grep B → grep C

3. **Example efficient workflow**:
   ```powershell
   # Run once and search for first output
   node test/e2e/test-forest.mjs 2>&1 | Out-File test-output.txt -Encoding utf8; Get-Content test-output.txt | Select-String -Pattern "bridge"

   # Continue to search for other strings
   Get-Content test-output.txt | Select-String -Pattern "removed"
   Get-Content test-output.txt | Select-String -Pattern "error"
   
   # Clean up when done (these files are .gitignore'd)
   Remove-Item test-output.txt
   ```

### Unit Tests

Unit tests (Vitest) are fast and can be run repeatedly without concern. Use `npm test -- --watch` for continuous testing during development.
