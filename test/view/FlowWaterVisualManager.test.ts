import { describe, expect, it, vi } from 'vitest';
import { FlowWaterVisualManager } from '@view/FlowWaterVisualManager';

type MockTile = { index: number };

function createManagerWithWaterTile(tileIndex: number, tileProps: Array<{ name: string; value: unknown }> = []): {
    manager: FlowWaterVisualManager;
    removeTileAt: ReturnType<typeof vi.fn>;
    putTileAt: ReturnType<typeof vi.fn>;
} {
    const tile: MockTile = { index: tileIndex };
    const removeTileAt = vi.fn();
    const putTileAt = vi.fn();

    const map = {
        layers: [
            {
                name: 'Beach/water',
                tilemapLayer: {
                    getTileAt: vi.fn().mockReturnValue(tile),
                    removeTileAt,
                    putTileAt,
                },
            },
        ],
    } as any;

    const tiledMapData = {
        tilesets: [
            {
                firstgid: 1,
                tiles: [
                    {
                        id: tileIndex - 1,
                        properties: tileProps,
                    },
                ],
            },
        ],
    };

    const manager = new FlowWaterVisualManager(
        map,
        tiledMapData,
        new Map(),
        vi.fn(),
        vi.fn(),
        vi.fn().mockReturnValue(false),
    );

    return { manager, removeTileAt, putTileAt };
}

describe('FlowWaterVisualManager', () => {
    it('keeps decorative water tiles visible when dry', () => {
        const { manager, removeTileAt } = createManagerWithWaterTile(36, []);

        manager.updateSingleFlowTileVisual(20, 76, false);

        expect(removeTileAt).not.toHaveBeenCalled();
    });

    it('removes directional flow tiles when dry', () => {
        const { manager, removeTileAt } = createManagerWithWaterTile(97, [
            { name: 'flowSouth', value: true },
        ]);

        manager.updateSingleFlowTileVisual(20, 76, false);

        expect(removeTileAt).toHaveBeenCalledTimes(1);
        expect(removeTileAt).toHaveBeenCalledWith(20, 76);
    });
});
