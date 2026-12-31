import { beforeEach, describe, expect, it } from 'vitest';
import { BakedBridgeCollision, countBridgesPerIslandPair, islandPairKey } from '@model/overworld/BakedBridgeCollision';
import type { CollisionSceneHost } from '@model/overworld/CollisionManager';
import { CollisionType } from '@model/overworld/CollisionTypes';
import type { Bridge } from '@model/puzzle/Bridge';

const TILE_SIZE = 32;
// Offset by (10, 20) tiles, so grid (1, 1) is world tile (11, 21)
const puzzleBounds = { x: 10 * TILE_SIZE, y: 20 * TILE_SIZE, width: 7 * TILE_SIZE, height: 7 * TILE_SIZE };

/** An in-memory collision grid where every tile starts BLOCKED */
class CollisionGrid implements CollisionSceneHost {
    private tiles = new Map<string, CollisionType>();

    getCollisionAt(tileX: number, tileY: number): CollisionType {
        return this.tiles.get(`${tileX},${tileY}`) ?? CollisionType.BLOCKED;
    }

    setCollisionAt(tileX: number, tileY: number, collisionType: CollisionType): void {
        this.tiles.set(`${tileX},${tileY}`, collisionType);
    }
}

function makeBridge(id: string, startX: number, startY: number, endX: number, endY: number): Bridge {
    return { id, start: { x: startX, y: startY }, end: { x: endX, y: endY }, type: { id: 'single' } };
}

describe('BakedBridgeCollision', () => {
    let grid: CollisionGrid;
    let bakedCollision: BakedBridgeCollision;

    beforeEach(() => {
        grid = new CollisionGrid();
        bakedCollision = new BakedBridgeCollision(grid, TILE_SIZE, TILE_SIZE);
    });

    it('makes a single bridge narrow between its walkable endpoints', () => {
        bakedCollision.apply('puzzle', puzzleBounds, [makeBridge('horizontal', 1, 1, 3, 1), makeBridge('vertical', 5, 1, 5, 3)]);

        expect(grid.getCollisionAt(11, 21)).toBe(CollisionType.WALKABLE);
        expect(grid.getCollisionAt(12, 21)).toBe(CollisionType.NARROW_EW);
        expect(grid.getCollisionAt(13, 21)).toBe(CollisionType.WALKABLE);
        expect(grid.getCollisionAt(15, 22)).toBe(CollisionType.NARROW_NS);
    });

    it('makes a double bridge fully walkable, whichever way each bridge was drawn', () => {
        bakedCollision.apply('puzzle', puzzleBounds, [makeBridge('forward', 1, 1, 3, 1), makeBridge('reversed', 3, 1, 1, 1)]);

        expect(grid.getCollisionAt(12, 21)).toBe(CollisionType.WALKABLE);
    });

    it('keeps a junction walkable when one bridge ends on the body of another', () => {
        bakedCollision.apply('puzzle', puzzleBounds, [makeBridge('ending', 2, 1, 2, 3), makeBridge('passing', 1, 1, 3, 1)]);

        expect(grid.getCollisionAt(12, 21)).toBe(CollisionType.WALKABLE);
    });

    it('leaves ALWAYS_HIGH tiles alone', () => {
        grid.setCollisionAt(12, 21, CollisionType.ALWAYS_HIGH);

        bakedCollision.apply('puzzle', puzzleBounds, [makeBridge('horizontal', 1, 1, 3, 1)]);

        expect(grid.getCollisionAt(12, 21)).toBe(CollisionType.ALWAYS_HIGH);
    });

    it('ignores bridges without both ends placed', () => {
        bakedCollision.apply('puzzle', puzzleBounds, [{ id: 'unplaced', type: { id: 'single' } } as Bridge]);

        expect(bakedCollision.restore('puzzle')).toEqual([]);
    });

    it('restores the collision from before the first bake, even after baking twice', () => {
        grid.setCollisionAt(12, 21, CollisionType.WALKABLE_LOW);
        const bridges = [makeBridge('horizontal', 1, 1, 3, 1)];
        bakedCollision.apply('puzzle', puzzleBounds, bridges);
        bakedCollision.apply('puzzle', puzzleBounds, bridges);

        const restoredTiles = bakedCollision.restore('puzzle');

        expect(restoredTiles).toEqual([{ tileX: 11, tileY: 21 }, { tileX: 12, tileY: 21 }, { tileX: 13, tileY: 21 }]);
        expect(grid.getCollisionAt(11, 21)).toBe(CollisionType.BLOCKED);
        expect(grid.getCollisionAt(12, 21)).toBe(CollisionType.WALKABLE_LOW);
    });

    it('restores only the requested puzzle', () => {
        bakedCollision.apply('first', puzzleBounds, [makeBridge('a', 1, 1, 3, 1)]);
        bakedCollision.apply('second', puzzleBounds, [makeBridge('b', 1, 5, 3, 5)]);

        bakedCollision.restore('first');

        expect(grid.getCollisionAt(12, 21)).toBe(CollisionType.BLOCKED);
        expect(grid.getCollisionAt(12, 25)).toBe(CollisionType.NARROW_EW);
    });
});

describe('island pairs', () => {
    it('counts bridges between the same islands together regardless of direction', () => {
        const forward = makeBridge('forward', 1, 1, 3, 1);
        const reversed = makeBridge('reversed', 3, 1, 1, 1);

        expect(islandPairKey(forward)).toBe(islandPairKey(reversed));
        expect(countBridgesPerIslandPair([forward, reversed]).get(islandPairKey(forward))).toBe(2);
    });
});
