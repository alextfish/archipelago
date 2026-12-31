/**
 * An axis-aligned rectangle in world pixels.
 * Phaser.Geom.Rectangle satisfies this, so the view can pass one directly.
 */
export interface WorldBounds {
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
}
