/**
 * Shared sprite frame indices and constants for bridge puzzle rendering.
 * These constants map to frame positions in the SproutLandsGrassIslands.png tileset.
 * 
 * Used by both PhaserPuzzleRenderer and EmbeddedPuzzleRenderer to ensure
 * consistent visual representation across different rendering contexts.
 */

/**
 * Sprite frame indices from SproutLandsGrassIslands.png tileset
 */
export const BridgeSpriteFrames = {
  /** Island tile frame */
  FRAME_ISLAND: 36,

  /** Horizontal bridge component frames */
  H_BRIDGE_LEFT: 0,
  H_BRIDGE_CENTRE: 1,
  H_BRIDGE_RIGHT: 2,

  /** Vertical bridge component frames */
  V_BRIDGE_BOTTOM: 3,
  V_BRIDGE_MIDDLE: 4,
  V_BRIDGE_TOP: 5,

  /** Flow puzzle dam bridge offset */
  FLOW_DAM_BRIDGE_OFFSET: 0,
  WOODEN_BRIDGE_OFFSET: 55,

  /** Single-tile bridge frames */
  UNFINISHED_BRIDGE: 61,
  H_BRIDGE_SINGLE: 62,
  V_BRIDGE_SINGLE: 63,

  /** Corner bridge frames */
  BRIDGE_CORNER_E_S: 77,
  BRIDGE_CORNER_W_S: 78,
  BRIDGE_CORNER_N_E: 79,
  BRIDGE_CORNER_N_W: 80,

  /** Three-way bridge frames */
  BRIDGE_JUNCTION_N_E_S: 81,
  BRIDGE_JUNCTION_N_W_S: 82,
  BRIDGE_JUNCTION_E_W_N: 83,
  BRIDGE_JUNCTION_E_W_S: 84,

  /** Four-way bridge frame */
  BRIDGE_JUNCTION_N_E_W_S: 85,

  /** Offset to apply to single bridge frames for double bridges */
  DOUBLE_BRIDGE_OFFSET: 11,
} as const;

/**
 * Visual styling constants for preview and validation feedback
 */
export const BridgeVisualConstants = {
  /** Alpha transparency for bridge placement preview */
  PREVIEW_ALPHA: 0.8,

  /** Tint colour for invalid placement preview */
  INVALID_TINT: 0xff0000,
} as const;

/**
 * Type representing bridge orientation
 */
export type BridgeOrientation = 'horizontal' | 'vertical';

/**
 * Type representing position within a multi-segment bridge
 */
export type BridgeSegmentPosition = 'start' | 'middle' | 'end' | 'single';

/**
 * Get the appropriate sprite frame for a bridge segment based on orientation,
 * position within the bridge, and whether it's a double bridge.
 * 
 * @param orientation - Whether the bridge is horizontal or vertical
 * @param position - Position of this segment within the bridge
 * @param isDouble - Whether this is a double bridge (adds offset to frame)
 * @returns The sprite frame index to use
 */
export function getBridgeSegmentFrame(
  orientation: BridgeOrientation,
  position: BridgeSegmentPosition,
  isDouble: boolean = false
): number {
  let baseFrame: number;

  if (position === 'single') {
    // Single-tile bridge
    baseFrame = orientation === 'horizontal'
      ? BridgeSpriteFrames.H_BRIDGE_SINGLE
      : BridgeSpriteFrames.V_BRIDGE_SINGLE;
  } else if (orientation === 'horizontal') {
    // Multi-segment horizontal bridge
    if (position === 'start') baseFrame = BridgeSpriteFrames.H_BRIDGE_LEFT;
    else if (position === 'middle') baseFrame = BridgeSpriteFrames.H_BRIDGE_CENTRE;
    else baseFrame = BridgeSpriteFrames.H_BRIDGE_RIGHT;
  } else {
    // Multi-segment vertical bridge
    if (position === 'start') baseFrame = BridgeSpriteFrames.V_BRIDGE_TOP;
    else if (position === 'middle') baseFrame = BridgeSpriteFrames.V_BRIDGE_MIDDLE;
    else baseFrame = BridgeSpriteFrames.V_BRIDGE_BOTTOM;
  }

  // Add offset for double bridges
  return isDouble ? baseFrame + BridgeSpriteFrames.DOUBLE_BRIDGE_OFFSET : baseFrame;
}

/**
 * Central bridge style types
 */
export type BridgeSpriteStyle = 'wooden' | 'flow-dam';

/**
 * Normalise a BridgeType.style string to a bridge sprite style.
 * Unknown and legacy styles retain the existing wooden appearance.
 */
export function normalizeBridgeSpriteStyle(style?: string): BridgeSpriteStyle {
  return style === 'flow-dam' ? 'flow-dam' : 'wooden';
}

export function getBridgeSpriteStyleOffset(style?: string): number {
  return normalizeBridgeSpriteStyle(style) === 'flow-dam'
    ? BridgeSpriteFrames.FLOW_DAM_BRIDGE_OFFSET
    : BridgeSpriteFrames.WOODEN_BRIDGE_OFFSET;
}
