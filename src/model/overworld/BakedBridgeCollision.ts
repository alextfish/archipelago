import type { Bridge } from '@model/puzzle/Bridge';
import type { CollisionSceneHost } from './CollisionManager';
import { CollisionType } from './CollisionTypes';
import type { WorldBounds } from './WorldBounds';

interface BakedTile {
    readonly tileX: number;
    readonly tileY: number;
    readonly originalCollisionType: CollisionType;
}

/**
 * Build a normalised island-pair key for a bridge, independent of direction.
 * Two bridges between the same pair of islands will produce the same key.
 */
export function islandPairKey(bridge: Bridge): string {
    if (!bridge.start || !bridge.end) return '';
    const ax = bridge.start.x, ay = bridge.start.y;
    const bx = bridge.end.x, by = bridge.end.y;
    // Normalise so the lexically smaller endpoint always comes first.
    if (ay < by || (ay === by && ax < bx)) {
        return `${ax},${ay}-${bx},${by}`;
    }
    return `${bx},${by}-${ax},${ay}`;
}

/**
 * Return a map from normalised island-pair key to the number of bridges that
 * span that pair.  Only bridges with both start and end positions are counted.
 */
export function countBridgesPerIslandPair(bridges: readonly Bridge[]): Map<string, number> {
    const counts = new Map<string, number>();
    for (const bridge of bridges) {
        if (!bridge.start || !bridge.end) continue;
        const key = islandPairKey(bridge);
        counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    return counts;
}

/**
 * Applies the collision of completed puzzle bridges to the overworld, and
 * remembers what was there before so it can be restored on puzzle re-entry.
 *
 * Single bridges (only one bridge between a pair of islands) receive narrow-passage
 * collision on their body tiles (the squares strictly between the two island endpoints):
 * - Vertical single bridges → NARROW_NS (passable north/south only)
 * - Horizontal single bridges → NARROW_EW (passable east/west only)
 * When multiple bridges span the same island pair every tile (including body tiles) is
 * given full WALKABLE collision.
 * Island endpoint tiles are always given full WALKABLE collision regardless.
 */
export class BakedBridgeCollision {
    // Baked tile states keyed by puzzleID, then tile key.
    private bakedTiles: Map<string, Map<string, BakedTile>> = new Map();

    constructor(
        private readonly collisionHost: CollisionSceneHost,
        private readonly tileWidth: number,
        private readonly tileHeight: number
    ) { }

    /**
     * Make a puzzle's bridges walkable. ALWAYS_HIGH tiles keep their collision.
     */
    apply(puzzleID: string, puzzleBounds: WorldBounds, bridges: readonly Bridge[]): void {
        for (const [tileKey, collisionType] of this.buildTileCollisionMap(bridges, puzzleBounds)) {
            const [tileX, tileY] = tileKey.split(',').map(Number);
            const originalCollisionType = this.rememberOriginalCollision(puzzleID, tileX, tileY);
            if (originalCollisionType !== CollisionType.ALWAYS_HIGH) {
                this.collisionHost.setCollisionAt(tileX, tileY, collisionType);
            }
        }
    }

    /**
     * Restore the collision that existed before this puzzle's bridges were baked.
     * @returns The tiles that were restored; empty if nothing was baked for this puzzle
     */
    restore(puzzleID: string): Array<{ tileX: number; tileY: number }> {
        const bakedTilesForPuzzle = [...(this.bakedTiles.get(puzzleID)?.values() ?? [])];
        for (const { tileX, tileY, originalCollisionType } of bakedTilesForPuzzle) {
            this.collisionHost.setCollisionAt(tileX, tileY, originalCollisionType);
        }
        this.bakedTiles.delete(puzzleID);
        return bakedTilesForPuzzle.map(({ tileX, tileY }) => ({ tileX, tileY }));
    }

    /**
     * Build a map from tile key ("tileX,tileY") to CollisionType for every tile
     * covered by the given bridges.
     *
     * The entire map is constructed in a single pass over bridges (O(bridges × span)),
     * rather than per-tile queries over all bridges.
     *
     * Rules, in priority order:
     * - Island endpoint tiles → WALKABLE (always)
     * - Body tiles of a multi-span bridge → WALKABLE
     * - Body tiles of a single-span bridge → NARROW_NS (vertical) or NARROW_EW (horizontal)
     * - WALKABLE is never downgraded: once a tile is set to WALKABLE by any bridge, later
     *   bridges cannot make it narrow (e.g. a junction tile touched by two perpendicular
     *   single-span bridges stays WALKABLE).
     */
    private buildTileCollisionMap(
        bridges: readonly Bridge[],
        puzzleBounds: WorldBounds
    ): Map<string, CollisionType> {
        const bridgeCountPerPair = countBridgesPerIslandPair(bridges);
        const collisionMap = new Map<string, CollisionType>();

        const setCollision = (key: string, type: CollisionType): void => {
            // WALKABLE wins — never downgrade a tile that is already fully walkable.
            if (collisionMap.get(key) === CollisionType.WALKABLE) return;
            collisionMap.set(key, type);
        };

        for (const bridge of bridges) {
            if (!bridge.start || !bridge.end) continue;

            const isHorizontal = bridge.start.y === bridge.end.y;
            const startX = Math.min(bridge.start.x, bridge.end.x);
            const endX = Math.max(bridge.start.x, bridge.end.x);
            const startY = Math.min(bridge.start.y, bridge.end.y);
            const endY = Math.max(bridge.start.y, bridge.end.y);

            const pairKey = islandPairKey(bridge);
            const isMultiSpan = (bridgeCountPerPair.get(pairKey) ?? 1) > 1;
            const narrowType = isHorizontal ? CollisionType.NARROW_EW : CollisionType.NARROW_NS;

            if (isHorizontal) {
                const tileY = Math.floor((puzzleBounds.y + startY * this.tileHeight) / this.tileHeight);
                for (let gridX = startX; gridX <= endX; gridX++) {
                    const tileX = Math.floor((puzzleBounds.x + gridX * this.tileWidth) / this.tileWidth);
                    const key = `${tileX},${tileY}`;
                    const isEndpoint = (gridX === startX || gridX === endX);
                    setCollision(key, isEndpoint || isMultiSpan ? CollisionType.WALKABLE : narrowType);
                }
            } else {
                const tileX = Math.floor((puzzleBounds.x + startX * this.tileWidth) / this.tileWidth);
                for (let gridY = startY; gridY <= endY; gridY++) {
                    const tileY = Math.floor((puzzleBounds.y + gridY * this.tileHeight) / this.tileHeight);
                    const key = `${tileX},${tileY}`;
                    const isEndpoint = (gridY === startY || gridY === endY);
                    setCollision(key, isEndpoint || isMultiSpan ? CollisionType.WALKABLE : narrowType);
                }
            }
        }

        return collisionMap;
    }

    private rememberOriginalCollision(puzzleID: string, tileX: number, tileY: number): CollisionType {
        let bakedTilesForPuzzle = this.bakedTiles.get(puzzleID);
        if (!bakedTilesForPuzzle) {
            bakedTilesForPuzzle = new Map();
            this.bakedTiles.set(puzzleID, bakedTilesForPuzzle);
        }

        const tileKey = `${tileX},${tileY}`;
        const existingTile = bakedTilesForPuzzle.get(tileKey);
        if (existingTile) {
            return existingTile.originalCollisionType;
        }

        const originalCollisionType = this.collisionHost.getCollisionAt(tileX, tileY);
        bakedTilesForPuzzle.set(tileKey, { tileX, tileY, originalCollisionType });
        return originalCollisionType;
    }
}
