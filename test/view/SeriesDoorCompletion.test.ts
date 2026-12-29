import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { parseStringPromise } from 'xml2js';
import { Door } from '@model/overworld/Door';
import { OverworldGameState } from '@model/overworld/OverworldGameState';
import { TiledLayerUtils } from '@model/overworld/TiledLayerUtils';
import { queueDoorSpriteAssets } from '@view/DoorAssetLoader';
import { DoorManager } from '@view/DoorManager';
import { getDoorSpriteMapping } from '@view/DoorSpriteRegistry';
import { OverworldScene } from '@view/scenes/OverworldScene';

describe('series door completion', () => {
    it('uses the horizontal door sprite and series link in the source map and runtime export', async () => {
        const source = await parseStringPromise(readFileSync('resources/map.tmx', 'utf8'));
        const forest = source.map.group.find((group: any) => group.$.name === 'Forest');
        const doors = forest.objectgroup.find((layer: any) => layer.$.name === 'doors');
        const sourceDoor = doors.object.find((object: any) => object.$.id === '277');
        const sourceProperties = Object.fromEntries(sourceDoor.properties[0].property.map((property: any) => [property.$.name, property.$.value]));

        const exportedMap = JSON.parse(readFileSync('resources/overworld.json', 'utf8'));
        const exportedDoor = TiledLayerUtils.findObjectLayersByName(exportedMap.layers, 'doors')
            .flatMap(layer => layer.data.objects)
            .find((object: any) => object.id === 277);
        const door = Door.fromTiledObject(exportedDoor, 32, 32);

        expect(sourceDoor.$.name).toBe('forestSeries1Door');
        expect(sourceProperties).toMatchObject({ seriesId: 'forestSeries1', spriteId: 'forestDoorHClosed' });
        expect(door.id).toBe(sourceDoor.$.name);
        expect(door.seriesId).toBe(sourceProperties.seriesId);
        expect(door.spriteId).toBe(sourceProperties.spriteId);

        const spritesheet = vi.fn();
        queueDoorSpriteAssets({ textures: { exists: () => false }, load: { spritesheet } } as any);
        const mapping = getDoorSpriteMapping(door.spriteId)!;
        const request = spritesheet.mock.calls.find(([key]) => key === mapping.textureKey)!;
        const png = readFileSync(request[1]);
        expect(request[2]).toEqual({ frameWidth: mapping.frameWidth, frameHeight: mapping.frameHeight });
        expect(png.readUInt32BE(16) / mapping.frameWidth * (png.readUInt32BE(20) / mapping.frameHeight)).toBe(mapping.frameCount);
        expect(mapping.openFrame).toBe(mapping.frameCount - 1);
    });

    it('animates and unlocks only locked doors linked to the completed series', async () => {
        const scene: any = {};
        const gameState = new OverworldGameState();
        const manager = new DoorManager(scene, {}, {} as any, {} as any, gameState, {} as any, () => null, () => undefined);
        const linked = new Door('forestSeries1Door', [{ tileX: 1, tileY: 2 }], true, 'forestSeries1');
        const alreadyOpen = new Door('openDoor', [{ tileX: 2, tileY: 2 }], false, 'forestSeries1');
        const unrelated = new Door('otherDoor', [{ tileX: 3, tileY: 2 }], true, 'otherSeries');
        const mismatched = new Door('forestSeries1', [{ tileX: 4, tileY: 2 }], true, 'otherSeries');
        manager.doors.push(linked, alreadyOpen, unrelated, mismatched);
        const animate = vi.spyOn(manager, 'animateDoorChange').mockResolvedValue();

        await manager.animateSeriesLinkedDoors('forestSeries1');

        expect(animate).toHaveBeenCalledOnce();
        expect(animate).toHaveBeenCalledWith(linked, true);
    });

    it('plays the horizontal animation before updating door state and collision', async () => {
        const exportedMap = JSON.parse(readFileSync('resources/overworld.json', 'utf8'));
        const layer = TiledLayerUtils.findObjectLayersByName(exportedMap.layers, 'doors')
            .find(item => item.data.objects.some((object: any) => object.id === 277))!;
        const doorObject = layer.data.objects.find((object: any) => object.id === 277);
        let completeAnimation: (() => void) | undefined;
        const sprite = {
            setOrigin: vi.fn(),
            setDepth: vi.fn(),
            setFrame: vi.fn(),
            once: vi.fn((_event: string, callback: () => void) => { completeAnimation = callback; }),
            play: vi.fn(() => completeAnimation?.()),
        };
        const generateFrameNumbers = vi.fn((_key: string, range: { start: number; end: number }) =>
            Array.from({ length: range.end - range.start + 1 }, (_, index) => ({ frame: range.start + index }))
        );
        const scene: any = {
            add: { sprite: vi.fn(() => sprite) },
            textures: { exists: vi.fn(() => true) },
            anims: { exists: vi.fn(() => false), create: vi.fn(), generateFrameNumbers },
        };
        const gameState = new OverworldGameState();
        const collision = { registerDoors: vi.fn(), updateDoorCollision: vi.fn() };
        const playerController = { setEnabled: vi.fn() };
        const camera = { panToWorldPositionAndBack: vi.fn(async (_x, _y, _player, _duration, callback) => callback()) };
        const manager = new DoorManager(scene, exportedMap, {
            getObjectLayer: (name: string) => name === layer.fullPath ? { objects: [doorObject] } : { objects: [] },
        } as any, collision as any, gameState, camera as any, () => ({ x: 0, y: 0 }), () => playerController as any);

        manager.loadDoors();
        await manager.animateSeriesLinkedDoors('forestSeries1');

        expect(generateFrameNumbers).toHaveBeenCalledWith('forestDoorHOpening', { start: 0, end: 5 });
        expect(sprite.play).toHaveBeenCalledWith('forestDoorHOpening-0-5-play');
        expect(sprite.setFrame).toHaveBeenCalledWith(5);
        expect(manager.doors[0].isLocked()).toBe(false);
        expect(gameState.isDoorUnlocked('forestSeries1Door')).toBe(true);
        expect(collision.updateDoorCollision).toHaveBeenCalledWith(manager.doors[0]);
        expect(playerController.setEnabled.mock.calls).toEqual([[false], [true]]);
    });

    it('routes standalone series completion through the series door link', async () => {
        const scene = Object.create(OverworldScene.prototype) as any;
        scene.currentSeries = {
            id: 'forestSeries1',
            getAllPuzzleEntries: () => [{ id: 'entry' }],
            completePuzzle: () => ({ success: true }),
            isSeriesCompleted: () => true,
        };
        scene.currentSeriesPuzzleData = new Map([['entry', { id: 'forest-1' }]]);
        scene.doorManager = { animateSeriesLinkedDoors: vi.fn().mockResolvedValue(undefined) };
        scene.hideSeriesTransitionOverlay = vi.fn();
        scene.restoreExplorationModeAfterSeriesSolve = vi.fn();
        scene.persistMeaningfulProgress = vi.fn();

        await scene.handleSeriesPuzzleCompleted({ puzzleId: 'forest-1', success: true });

        expect(scene.doorManager.animateSeriesLinkedDoors).toHaveBeenCalledWith('forestSeries1');
        expect(scene.currentSeries).toBeNull();
    });

    it('routes embedded series completion through the same link only on success', async () => {
        const scene = Object.create(OverworldScene.prototype) as any;
        scene.currentSeries = { id: 'forestSeries1', isSeriesCompleted: () => true };
        scene.doorManager = { animateSeriesLinkedDoors: vi.fn().mockResolvedValue(undefined) };

        await scene.handleCurrentSeriesAfterEmbeddedPuzzleExit(false);
        expect(scene.doorManager.animateSeriesLinkedDoors).not.toHaveBeenCalled();
        await scene.handleCurrentSeriesAfterEmbeddedPuzzleExit(true);
        expect(scene.doorManager.animateSeriesLinkedDoors).toHaveBeenCalledWith('forestSeries1');
    });
});