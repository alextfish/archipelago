import { BridgePuzzle } from '@model/puzzle/BridgePuzzle';
import type { PuzzleSpec } from '@model/puzzle/BridgePuzzle';
import type { Island } from '@model/puzzle/Island';
import { FlowPuzzle } from '@model/puzzle/FlowPuzzle';
import type { FlowPuzzleSpec, FlowSquareSpec } from '@model/puzzle/FlowTypes';
import { overworldPuzzleTileSourceLayerNames } from '@model/overworld/PuzzleTileSourceLayers';
import { TiledLayerUtils } from '@model/overworld/TiledLayerUtils';

/**
 * Represents a puzzle definition extracted from a Tiled map
 */
export interface MapPuzzleDefinition {
    readonly id: string;
    readonly bounds: { x: number; y: number; width: number; height: number };
    readonly metadata: Record<string, string>; // Custom properties from Tiled object
    readonly regionGroup?: string; // The region group this puzzle belongs to (e.g., "Beach", "Forest")
    readonly puzzleClass?: string; // The Tiled object's "Class" field (e.g. "FlowPuzzle")
}

/**
 * Configuration for interpreting different tile types in puzzle extraction
 */
export interface TileLayerConfig {
    readonly islandTileIDs: number[];
    readonly obstacleTileIDs: number[];
    readonly constraintTileIDs: Record<number, string>; // tileID → constraint type
    readonly entryPointTileIDs: number[];
}

/**
 * Represents a Tiled map layer for type safety
 */
export interface MapLayer {
    readonly name: string;
    readonly type: 'tilelayer' | 'objectgroup' | 'group';
    readonly visible?: boolean;
    readonly opacity?: number;
    readonly width?: number;
    readonly height?: number;
    readonly data?: number[];
    readonly objects?: MapObject[];
    readonly layers?: MapLayer[]; // For group layers
}

/**
 * Represents a Tiled map object
 */
export interface MapObject {
    readonly id: number;
    readonly name: string;
    readonly type: string;
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
    readonly visible?: boolean;
    readonly rotation?: number;
    readonly properties?: Array<{ name: string; value: any; type: string }>;
}

/**
 * Represents a tile property from a Tiled tileset
 */
export interface TileProperty {
    readonly name: string;
    readonly type: string;
    readonly value: any;
}

/**
 * Represents a tile definition in a tileset with custom properties
 */
export interface TileData {
    readonly id: number;
    readonly properties?: TileProperty[];
}

/**
 * Represents a tileset referenced in a Tiled map
 */
export interface TilesetData {
    readonly firstgid: number;
    readonly name: string;
    readonly tiles?: TileData[];
}

/**
 * Represents a complete Tiled map structure
 */
export interface TiledMapData {
    readonly width: number;
    readonly height: number;
    readonly tilewidth: number;
    readonly tileheight: number;
    readonly layers: MapLayer[];
    readonly tilesets?: TilesetData[];
}

/**
 * Extracts BridgePuzzle data from Tiled map objects and tiles
 * Coordinates are grid-based and relative to puzzle bounds (0,0 = top-left of puzzle area)
 */
export class MapPuzzleExtractor {
    private cachedIslandTileIDs: number[] | null = null;

    private static shouldUseAsPuzzleWaterLayer(layer: any): boolean {
        if (!Array.isArray(layer?.properties)) return true;
        const excluded = layer.properties.find((p: any) => p?.name === 'excludeFromPuzzleWater');
        return excluded?.value !== true;
    }

    constructor(private readonly tileConfig: TileLayerConfig) { }

    /**
     * Extract all puzzle definitions from all region-prefixed puzzles object layers
     * (e.g., "Beach/puzzles", "Forest/puzzles")
     */
    extractPuzzleDefinitions(tiledMap: TiledMapData): MapPuzzleDefinition[] {
        // Find all puzzles object layers, including those nested in groups
        const puzzleLayers = this.findAllLayersBySuffix(tiledMap.layers, 'puzzles').filter(
            layer => layer.type === 'objectgroup'
        );

        if (puzzleLayers.length === 0) {
            console.warn('No "*/puzzles" object layers found in map');
            return [];
        }

        console.log(`Found ${puzzleLayers.length} puzzle layers`);

        const allDefinitions: MapPuzzleDefinition[] = [];

        for (const puzzleLayer of puzzleLayers) {
            console.log(`Processing puzzle layer: ${puzzleLayer.name} with ${puzzleLayer.objects?.length || 0} objects`);

            // Use parent group as region (e.g., layer in "Forest" group → region="Forest")
            const regionGroup = puzzleLayer.parentGroup;
            console.log(`  Region group: ${regionGroup || 'none'}`);

            // Debug: show all objects in the puzzles layer
            if (puzzleLayer.objects) {
                puzzleLayer.objects.forEach((obj, i) => {
                    console.log(`  Object ${i}: name="${obj.name}", type="${obj.type || 'none'}", x=${obj.x}, y=${obj.y}, w=${obj.width}, h=${obj.height}`);
                    console.log(`    Properties:`, obj.properties);
                });
            }

            const definitions = puzzleLayer.objects
                ?.filter(obj => obj.type === 'puzzle' ||
                    obj.type === 'FlowPuzzle' ||
                    obj.name?.startsWith('puzzle_') ||
                    obj.name?.toLowerCase().includes('puzzle'))
                .map(obj => this.createPuzzleDefinition(obj, regionGroup)) || [];

            allDefinitions.push(...definitions);
        }

        return allDefinitions;
    }

    /**
     * Helper: Get the layer suffix (everything after the last '/')
     */
    private getLayerSuffix(layerName: string): string {
        const lastSlash = layerName.lastIndexOf('/');
        return lastSlash >= 0 ? layerName.substring(lastSlash + 1) : layerName;
    }

    /**
     * Recursively find all layers matching a suffix, even if nested in groups
     * Returns layers with their parent group name tracked
     */
    private findAllLayersBySuffix(layers: MapLayer[], suffix: string, parentGroupName?: string): Array<MapLayer & { parentGroup?: string }> {
        const result: Array<MapLayer & { parentGroup?: string }> = [];

        for (const layer of layers) {
            // Check if this layer matches the suffix
            if (this.getLayerSuffix(layer.name) === suffix) {
                // Add parent group info to the layer
                result.push({ ...layer, parentGroup: parentGroupName });
            }

            // If this is a group layer, recursively search its children
            if (layer.type === 'group' && layer.layers) {
                result.push(...this.findAllLayersBySuffix(layer.layers, suffix, layer.name));
            }
        }

        return result;
    }

    /**
     * Extract dynamic island tile IDs from tilesets based on isIsland property.
     * Falls back to hard-coded config if no tiles have the isIsland property.
     */
    private extractIslandTileIDs(tiledMap: TiledMapData): number[] {
        if (!tiledMap.tilesets) {
            console.warn('No tilesets found in map, using hard-coded island tile IDs');
            return this.tileConfig.islandTileIDs;
        }

        const islandTileIDs: number[] = [];

        for (const tileset of tiledMap.tilesets) {
            if (!tileset.tiles) {
                continue;
            }

            for (const tile of tileset.tiles) {
                // Check if this tile has the isIsland property set to true
                const isIslandProperty = tile.properties?.find(
                    prop => prop.name === 'isIsland' && prop.type === 'bool'
                );

                if (isIslandProperty && isIslandProperty.value === true) {
                    // Global tile ID = tileset firstgid + local tile id
                    const globalTileID = tileset.firstgid + tile.id;
                    islandTileIDs.push(globalTileID);
                    console.log(`Found island tile: ${tileset.name} tile ${tile.id} -> global ID ${globalTileID}`);
                }
            }
        }

        if (islandTileIDs.length === 0) {
            console.warn('No tiles with isIsland=true found, using hard-coded island tile IDs');
            return this.tileConfig.islandTileIDs;
        }

        console.log(`Using ${islandTileIDs.length} dynamically detected island tile IDs: [${islandTileIDs.join(', ')}]`);
        return islandTileIDs;
    }

    /**
     * Convert a map puzzle definition to a BridgePuzzle
     */
    createBridgePuzzle(
        definition: MapPuzzleDefinition,
        tiledMap: TiledMapData
    ): BridgePuzzle {
        const puzzleWidthInTiles = Math.ceil(definition.bounds.width / tiledMap.tilewidth);
        const puzzleHeightInTiles = Math.ceil(definition.bounds.height / tiledMap.tileheight);

        const islands = this.extractIslands(definition, tiledMap);
        const constraints = this.extractConstraints(definition, tiledMap, islands);
        const bridgeTypes = this.extractBridgeTypes(definition);
        const blockedTiles = this.extractBlockedTiles(definition, tiledMap);
        const maxNumBridges = this.calculateMaxBridges(definition);

        const givesFeedback = definition.metadata.givesFeedback !== 'false';

        const puzzleSpec: PuzzleSpec = {
            id: definition.id,
            type: definition.metadata.type || 'overworld',
            size: {
                width: puzzleWidthInTiles,
                height: puzzleHeightInTiles
            },
            islands,
            blockedTiles,
            bridgeTypes,
            constraints,
            maxNumBridges,
            givesFeedback
        };

        return new BridgePuzzle(puzzleSpec);
    }

    /**
     * Convert a map puzzle definition to a FlowPuzzle by reading the water tile layer
     * in the puzzle's region group.
     */
    createFlowPuzzle(
        definition: MapPuzzleDefinition,
        tiledMap: TiledMapData
    ): FlowPuzzle {
        const puzzleWidthInTiles = Math.ceil(definition.bounds.width / tiledMap.tilewidth);
        const puzzleHeightInTiles = Math.ceil(definition.bounds.height / tiledMap.tileheight);

        const islands = this.extractIslands(definition, tiledMap);
        const constraints = this.extractConstraints(definition, tiledMap, islands);
        const bridgeTypes = this.extractBridgeTypes(definition);
        const blockedTiles = this.extractBlockedTiles(definition, tiledMap);
        const maxNumBridges = this.calculateMaxBridges(definition);

        const flowSquares = this.extractFlowSquares(definition, tiledMap);

        const spec: FlowPuzzleSpec = {
            id: definition.id,
            type: definition.metadata.type || 'overworld',
            size: { width: puzzleWidthInTiles, height: puzzleHeightInTiles },
            islands,
            blockedTiles,
            bridgeTypes,
            constraints,
            maxNumBridges,
            flowSquares
        };

        return new FlowPuzzle(spec);
    }

    /**
     * Extract flow square data from the "water" tile layer within the puzzle's bounds.
     * Returns local (puzzle-relative) coordinates and direction flags.
     */
    private extractFlowSquares(
        definition: MapPuzzleDefinition,
        tiledMap: TiledMapData
    ): FlowSquareSpec[] {
        // Look for both "water" and "waterflow" layers - they may coexist
        let waterLayers = TiledLayerUtils.findTileLayersByName(
            tiledMap.layers as any[],
            'water'
        ).filter(layer => MapPuzzleExtractor.shouldUseAsPuzzleWaterLayer(layer.data));

        const waterflowLayers = TiledLayerUtils.findTileLayersByName(
            tiledMap.layers as any[],
            'waterflow'
        ).filter(layer => MapPuzzleExtractor.shouldUseAsPuzzleWaterLayer(layer.data));

        // Merge both lists - some puzzles may have tiles in both "water" and "waterflow" layers
        waterLayers = waterLayers.concat(waterflowLayers);

        if (waterLayers.length === 0) {
            console.warn(`No water layer found for FlowPuzzle ${definition.id} (searched 'water' and 'waterflow' patterns)`);
            return [];
        }

        // Find all water layers in this puzzle's region, or use all if no region
        let regionWaterLayers = waterLayers;
        if (definition.regionGroup) {
            regionWaterLayers = waterLayers.filter(l => l.fullPath.startsWith(definition.regionGroup!));
        }

        // If no region-specific layers found, fall back to any available water layers
        const layersToUse = regionWaterLayers.length > 0 ? regionWaterLayers : waterLayers;

        console.log(`[FlowExtract] ${definition.id}: found ${layersToUse.length} water layer(s): ${layersToUse.map(l => l.fullPath).join(', ')}`);

        const tilesets: any[] = (tiledMap.tilesets ?? []) as any[];

        const puzzleOriginTileX = Math.floor(definition.bounds.x / tiledMap.tilewidth);
        const puzzleOriginTileY = Math.floor(definition.bounds.y / tiledMap.tileheight);
        const puzzleWidthInTiles = Math.ceil(definition.bounds.width / tiledMap.tilewidth);
        const puzzleHeightInTiles = Math.ceil(definition.bounds.height / tiledMap.tileheight);

        // Diagnostic: log puzzle bounds
        console.log(`[FlowExtract] ${definition.id}: pixel bounds (${definition.bounds.x}, ${definition.bounds.y}, ${definition.bounds.width}×${definition.bounds.height}), tile bounds (${puzzleOriginTileX},${puzzleOriginTileY}) ${puzzleWidthInTiles}×${puzzleHeightInTiles}`);

        // Merge all water layer data (handle both "water" and "waterflow" layers)
        const mergedTileData: number[] = new Array(tiledMap.width! * tiledMap.height!).fill(0);
        for (const layer of layersToUse) {
            const layerData = (layer.data.data as number[]) ?? [];
            for (let i = 0; i < layerData.length && i < mergedTileData.length; i++) {
                if (layerData[i] && layerData[i] > 0) {
                    mergedTileData[i] = layerData[i]; // last-writer-wins
                }
            }
        }
        const tileData = mergedTileData;

        const flowSquares: FlowSquareSpec[] = [];
        const tileGIDsSeen = new Map<number, { count: number; hasSource: boolean; hasFlow: boolean }>();

        // Pre-scan: find any source tiles in the merged water layers for diagnostics
        const allSourceTiles: Array<{ wx: number; wy: number; gid: number; localX: number; localY: number }> = [];
        for (let ty = 0; ty < Math.min(tiledMap.height!, 100); ty++) {
            for (let tx = 0; tx < Math.min(tiledMap.width!, 100); tx++) {
                const gid = TiledLayerUtils.getGIDAt(tileData, tiledMap.width!, tx, ty);
                if (gid === 0) continue;
                const props = TiledLayerUtils.getTileProperties(tilesets, gid);
                if (props.source) {
                    const localX = tx - puzzleOriginTileX;
                    const localY = ty - puzzleOriginTileY;
                    allSourceTiles.push({ wx: tx, wy: ty, gid, localX, localY });
                }
            }
        }
        if (allSourceTiles.length > 0) {
            const inBounds = allSourceTiles.filter(s => s.localX >= 0 && s.localX < puzzleWidthInTiles && s.localY >= 0 && s.localY < puzzleHeightInTiles);
            console.log(`[FlowExtract] Found ${allSourceTiles.length} source tile(s) in merged water layers: ${allSourceTiles.map(s => `(${s.wx},${s.wy})`).join(', ')}`);
            console.log(`[FlowExtract]   ${inBounds.length} within puzzle bounds for "${definition.id}": ${inBounds.map(s => `(${s.wx},${s.wy})`).join(', ')}`);
        }

        for (let ty = puzzleOriginTileY; ty < puzzleOriginTileY + puzzleHeightInTiles; ty++) {
            for (let tx = puzzleOriginTileX; tx < puzzleOriginTileX + puzzleWidthInTiles; tx++) {
                const gid = TiledLayerUtils.getGIDAt(tileData, tiledMap.width, tx, ty);
                if (gid === 0) continue;

                const props = TiledLayerUtils.getTileProperties(tilesets, gid);
                const localX = tx - puzzleOriginTileX;
                const localY = ty - puzzleOriginTileY;

                const outgoing: Array<'N' | 'S' | 'E' | 'W'> = [];
                if (props.flowNorth) outgoing.push('N');
                if (props.flowSouth) outgoing.push('S');
                if (props.flowEast) outgoing.push('E');
                if (props.flowWest) outgoing.push('W');

                // Track GID stats for diagnostics
                if (!tileGIDsSeen.has(gid)) {
                    tileGIDsSeen.set(gid, { count: 0, hasSource: !!props.source, hasFlow: outgoing.length > 0 });
                }
                const stat = tileGIDsSeen.get(gid)!;
                stat.count++;
                if (!!props.source) stat.hasSource = true;
                if (outgoing.length > 0) stat.hasFlow = true;

                flowSquares.push({
                    x: localX,
                    y: localY,
                    outgoing,
                    isSource: !!props.source,
                    rocky: false,
                    obstacle: false,
                    pontoon: false
                });

                // Warn about border flow squares with no flow directions — these block
                // edge-input propagation and are almost always a Tiled authoring error.
                const isBorder = localX === 0 || localY === 0
                    || localX === puzzleWidthInTiles - 1
                    || localY === puzzleHeightInTiles - 1;
                if (isBorder && outgoing.length === 0 && !props.source) {
                    // Only warn when this dead-end border tile is adjacent to external
                    // water, i.e. it is plausibly being used as a puzzle entry point.
                    const externalAdjacentTiles: Array<{ x: number; y: number }> = [];
                    if (localX === 0) externalAdjacentTiles.push({ x: tx - 1, y: ty });
                    if (localX === puzzleWidthInTiles - 1) externalAdjacentTiles.push({ x: tx + 1, y: ty });
                    if (localY === 0) externalAdjacentTiles.push({ x: tx, y: ty - 1 });
                    if (localY === puzzleHeightInTiles - 1) externalAdjacentTiles.push({ x: tx, y: ty + 1 });

                    const hasExternalWaterAdjacent = externalAdjacentTiles.some(({ x, y }) => {
                        if (x < 0 || y < 0 || x >= tiledMap.width || y >= tiledMap.height) {
                            return false;
                        }
                        const externalGID = TiledLayerUtils.getGIDAt(tileData, tiledMap.width, x, y);
                        return externalGID !== 0;
                    });

                    if (hasExternalWaterAdjacent) {
                        console.warn(
                            `[FlowSquare] "${definition.id}" border tile at local (${localX},${localY}) ` +
                            `world (${tx},${ty}) has GID ${gid} with NO flow directions and touches external water — ` +
                            `edge inputs here will not propagate into the puzzle`
                        );
                    }
                }
            }
        }

        const sourceCount = flowSquares.filter(fs => fs.isSource).length;
        console.log(`Extracted ${flowSquares.length} flow squares for puzzle ${definition.id}: ${sourceCount} source tile(s)`);

        // Diagnostic: show which tile GIDs are used and their properties
        if (tileGIDsSeen.size > 0) {
            const gidDetails = Array.from(tileGIDsSeen.entries())
                .map(([gid, stat]) => `GID ${gid} (×${stat.count}, source=${stat.hasSource}, flow=${stat.hasFlow})`)
                .join('; ');
            console.log(`  Tile GIDs in water layer: ${gidDetails}`);
        }

        if (sourceCount === 0) {
            console.warn(`  ⚠️  No source tiles! This puzzle will start with NO water unless edge inputs are provided.`);
        }
        return flowSquares;
    }

    private extractBlockedTiles(
        definition: MapPuzzleDefinition,
        tiledMap: TiledMapData
    ): Array<{ x: number; y: number }> {
        const collisionLayers = TiledLayerUtils.findTileLayersByName(
            tiledMap.layers as any[],
            'collision'
        );
        const relevantLayers = definition.regionGroup
            ? collisionLayers.filter(layer => layer.fullPath.startsWith(definition.regionGroup!))
            : collisionLayers;

        if (relevantLayers.length === 0) {
            return [];
        }

        const puzzleOriginTileX = Math.floor(definition.bounds.x / tiledMap.tilewidth);
        const puzzleOriginTileY = Math.floor(definition.bounds.y / tiledMap.tileheight);
        const puzzleWidthInTiles = Math.ceil(definition.bounds.width / tiledMap.tilewidth);
        const puzzleHeightInTiles = Math.ceil(definition.bounds.height / tiledMap.tileheight);
        const blockedTiles: Array<{ x: number; y: number }> = [];
        const seen = new Set<string>();
        const tilesets: any[] = (tiledMap.tilesets ?? []) as any[];

        for (const layer of relevantLayers) {
            const tileData: number[] = (layer.data.data as number[]) ?? [];
            for (let ty = puzzleOriginTileY; ty < puzzleOriginTileY + puzzleHeightInTiles; ty++) {
                for (let tx = puzzleOriginTileX; tx < puzzleOriginTileX + puzzleWidthInTiles; tx++) {
                    const gid = TiledLayerUtils.getGIDAt(tileData, tiledMap.width, tx, ty);
                    if (gid === 0) continue;

                    const props = TiledLayerUtils.getTileProperties(tilesets, gid);
                    if (!this.shouldTileBlockBridges(props)) continue;

                    const localX = tx - puzzleOriginTileX;
                    const localY = ty - puzzleOriginTileY;
                    const key = `${localX},${localY}`;
                    if (seen.has(key)) continue;

                    seen.add(key);
                    blockedTiles.push({ x: localX, y: localY });
                }
            }
        }

        return blockedTiles;
    }

    private shouldTileBlockBridges(props: Record<string, any>): boolean {
        return props.blocksBridge === true;
    }

    private createPuzzleDefinition(obj: MapObject, regionGroup?: string): MapPuzzleDefinition {
        const metadata = this.extractObjectProperties(obj);

        return {
            id: obj.name || `puzzle_${obj.id}`,
            regionGroup,
            puzzleClass: obj.type || undefined,
            bounds: {
                x: obj.x,
                y: obj.y,
                width: obj.width,
                height: obj.height
            },
            metadata
        };
    }

    /**
     * Extract islands from tiles within the puzzle bounds
     */
    private extractIslands(definition: MapPuzzleDefinition, tiledMap: TiledMapData): Island[] {
        const islands: Island[] = [];

        // Extract dynamic island tile IDs from tilesets (cached on first use)
        if (this.cachedIslandTileIDs === null) {
            this.cachedIslandTileIDs = this.extractIslandTileIDs(tiledMap);
        }
        const islandTileIDs = this.cachedIslandTileIDs;

        // Check relevant tile layers for island tiles
        let islandLayers: MapLayer[];
        if (definition.regionGroup) {
            // Region-specific search: check all supported island source layers within this region.
            islandLayers = overworldPuzzleTileSourceLayerNames
                .map(layerName => this.findLayerInRegion(tiledMap, definition.regionGroup!, layerName))
                .filter(Boolean) as MapLayer[];
            console.log(`Extracting islands for ${definition.id} from region ${definition.regionGroup}`);
        } else {
            // Fallback: global search for backward compatibility.
            islandLayers = ['terrain', 'islands', 'puzzle_elements', ...overworldPuzzleTileSourceLayerNames]
                .map(name => this.findTileLayer(tiledMap, name))
                .filter(Boolean) as MapLayer[];
            console.log(`Extracting islands for ${definition.id} from ${islandLayers.length} tile layers (global search)`);
        }

        for (const layer of islandLayers) {
            const layerIslands = this.extractIslandsFromLayer(layer, definition, tiledMap, islandTileIDs);
            console.log(`  Found ${layerIslands.length} islands in layer ${layer.name}`);
            islands.push(...layerIslands);
        }

        // Ensure islands have unique IDs
        islands.forEach((island, index) => {
            if (!island.id) {
                island.id = `${definition.id}_island_${index + 1}`;
            }
        });

        // Apply island constraints from constraint objects in the puzzles layer
        this.applyIslandConstraintsFromObjects(islands, definition, tiledMap);

        console.log(`Total islands found for ${definition.id}: ${islands.length}`);
        return islands;
    }

    /**
     * Extract islands from a specific tile layer
     */
    private extractIslandsFromLayer(
        layer: MapLayer,
        definition: MapPuzzleDefinition,
        tiledMap: TiledMapData,
        islandTileIDs: number[]
    ): Island[] {
        if (!layer.data || !layer.width || !layer.height) {
            return [];
        }

        const islands: Island[] = [];
        const { tilewidth, tileheight } = tiledMap;

        // Calculate puzzle bounds in tile coordinates
        const puzzleStartX = Math.floor(definition.bounds.x / tilewidth);
        const puzzleStartY = Math.floor(definition.bounds.y / tileheight);
        const puzzleEndX = puzzleStartX + Math.ceil(definition.bounds.width / tilewidth);
        const puzzleEndY = puzzleStartY + Math.ceil(definition.bounds.height / tileheight);

        // console.log(`    Checking puzzle ${definition.id} in layer ${layer.name}`);
        // console.log(`    Puzzle bounds: tile (${puzzleStartX},${puzzleStartY}) to (${puzzleEndX},${puzzleEndY})`);
        // console.log(`    Looking for island tile IDs: [${islandTileIDs.join(', ')}]`);

        // Scan the puzzle area for island tiles
        let tilesChecked = 0;
        let tilesFound = 0;
        for (let y = puzzleStartY; y < puzzleEndY && y < layer.height; y++) {
            for (let x = puzzleStartX; x < puzzleEndX && x < layer.width; x++) {
                const tileIndex = y * layer.width + x;
                const tileID = layer.data[tileIndex];
                tilesChecked++;

                if (islandTileIDs.includes(tileID)) {
                    tilesFound++;
                    // Convert to puzzle-relative coordinates
                    const relativeX = x - puzzleStartX;
                    const relativeY = y - puzzleStartY;

                    //console.log(`    Found island tile ${tileID} at world (${x},${y}) -> puzzle (${relativeX},${relativeY})`);

                    islands.push({
                        id: `island_${relativeX}_${relativeY}`,
                        x: relativeX,
                        y: relativeY
                    });
                }
            }
        }

        //console.log(`    Checked ${tilesChecked} tiles, found ${tilesFound} islands`);

        return islands;
    }

    /**
     * Extract constraints from puzzle metadata and special tiles
     */
    private extractConstraints(definition: MapPuzzleDefinition, tiledMap: TiledMapData, islands: Island[]): Array<{ type: string; params?: any }> {
        const constraints: Array<{ type: string; params?: any }> = [];

        // Parse constraints from object metadata
        constraints.push(...this.parseMetadataConstraints(definition.metadata));

        // Extract constraints from special tile placements
        constraints.push(...this.extractTileConstraints(definition, tiledMap));

        // Add default constraints if none specified
        if (constraints.length === 0) {
            constraints.push({ type: 'AllBridgesPlacedConstraint' });
        }

        // Auto-add IslandBridgeCountConstraint if any islands have num_bridges constraints
        const hasIslandBridgeConstraints = islands.some(island =>
            island.constraints?.some(c => c.startsWith('num_bridges='))
        );
        if (hasIslandBridgeConstraints && !constraints.some(c => c.type === 'IslandBridgeCountConstraint')) {
            constraints.push({ type: 'IslandBridgeCountConstraint' });
            console.log(`Auto-added IslandBridgeCountConstraint to puzzle ${definition.id} (islands have num_bridges constraints)`);
        }

        // Auto-add one IslandDirectionalBridgeConstraint per island that has directional_constraint=
        for (const island of islands) {
            const rule = island.constraints?.find(c => c.startsWith('directional_constraint='));
            if (!rule) continue;
            const constraintType = rule.split('=')[1];
            constraints.push({
                type: 'IslandDirectionalBridgeConstraint',
                params: { islandId: island.id, constraintType }
            });
            console.log(`Auto-added IslandDirectionalBridgeConstraint(${constraintType}) for island ${island.id} in puzzle ${definition.id}`);
        }

        // Auto-add one IslandVisibilityConstraint per island that has num_visible=
        for (const island of islands) {
            const rule = island.constraints?.find(c => c.startsWith('num_visible='));
            if (!rule) continue;
            const count = parseInt(rule.split('=')[1]);
            if (!isNaN(count)) {
                constraints.push({
                    type: 'IslandVisibilityConstraint',
                    params: { islandId: island.id, count }
                });
                console.log(`Auto-added IslandVisibilityConstraint(${count}) for island ${island.id} in puzzle ${definition.id}`);
            }
        }

        // Auto-add one IslandPassingBridgeCountConstraint per island that has
        // both num_passing= and direction= from a Tiled constraint object.
        for (const island of islands) {
            const countRule = island.constraints?.find(c => c.startsWith('num_passing='));
            if (!countRule) continue;

            const directionRule = island.constraints?.find(c => c.startsWith('direction='));
            if (!directionRule) {
                //console.warn(`Island ${island.id} in puzzle ${definition.id} has num_passing but no direction; skipping IslandPassingBridgeCountConstraint`);
                continue;
            }

            const count = parseInt(countRule.split('=')[1]);
            const direction = directionRule.split('=')[1];
            if (!isNaN(count)) {
                constraints.push({
                    type: 'IslandPassingBridgeCountConstraint',
                    params: { islandId: island.id, direction, count }
                });
                console.log(`Auto-added IslandPassingBridgeCountConstraint(${count}, ${direction}) for island ${island.id} in puzzle ${definition.id}`);
            }
        }

        // Add cell-level constraints (MustHaveWater, EnclosedAreaSize) from Tiled objects
        constraints.push(...this.extractCellConstraintsFromObjects(definition, tiledMap));

        return constraints;
    }

    /**
     * Parse constraint specifications from puzzle metadata
     */
    private parseMetadataConstraints(metadata: Record<string, string>): Array<{ type: string; params?: any }> {
        const constraints: Array<{ type: string; params?: any }> = [];

        // Parse constraints="AllBridgesPlaced,NoCrossing" format
        if (metadata.constraints) {
            const constraintTypes = metadata.constraints.split(',').map(s => s.trim());
            for (const type of constraintTypes) {
                constraints.push({ type: `${type}Constraint` });
            }
        }

        // Parse specific constraint parameters
        if (metadata.max_bridges_per_island) {
            constraints.push({
                type: 'IslandBridgeCountConstraint',
                params: { maxBridges: parseInt(metadata.max_bridges_per_island) }
            });
        }

        return constraints;
    }

    /**
     * Extract constraints from special tiles within puzzle bounds
     */
    private extractTileConstraints(definition: MapPuzzleDefinition, tiledMap: TiledMapData): Array<{ type: string; params?: any }> {
        const constraints: Array<{ type: string; params?: any }> = [];

        const constraintLayer = this.findTileLayer(tiledMap, 'constraints');
        if (!constraintLayer || !constraintLayer.data) {
            return constraints;
        }

        // Scan constraint layer for special tiles
        const { tilewidth, tileheight } = tiledMap;
        const puzzleStartX = Math.floor(definition.bounds.x / tilewidth);
        const puzzleStartY = Math.floor(definition.bounds.y / tileheight);
        const puzzleEndX = puzzleStartX + Math.ceil(definition.bounds.width / tilewidth);
        const puzzleEndY = puzzleStartY + Math.ceil(definition.bounds.height / tileheight);

        const constraintPoints: Array<{ x: number; y: number; type: string }> = [];

        if (constraintLayer.width && constraintLayer.height) {
            for (let y = puzzleStartY; y < puzzleEndY && y < constraintLayer.height; y++) {
                for (let x = puzzleStartX; x < puzzleEndX && x < constraintLayer.width; x++) {
                    const tileIndex: number = y * constraintLayer.width + x;
                    const tileID = constraintLayer.data[tileIndex];

                    const constraintType = this.tileConfig.constraintTileIDs[tileID];
                    if (constraintType) {
                        constraintPoints.push({
                            x: x - puzzleStartX,
                            y: y - puzzleStartY,
                            type: constraintType
                        });
                    }
                }
            }
        }

        // Convert constraint points to constraint specs
        for (const point of constraintPoints) {
            if (point.type === 'bridge_count_2') {
                constraints.push({
                    type: 'MustTouchAHorizontalBridge',
                    params: { position: { x: point.x, y: point.y } }
                });
            } else if (point.type === 'bridge_count_3') {
                constraints.push({
                    type: 'MustTouchAVerticalBridge',
                    params: { position: { x: point.x, y: point.y } }
                });
            }
            // Add more constraint type mappings as needed
        }

        return constraints;
    }

    /**
     * Extract bridge type specifications from puzzle metadata
     */
    private extractBridgeTypes(definition: MapPuzzleDefinition): Array<{ id: string; colour?: string; length?: number; count?: number; width?: number; style?: string }> {
        const bridgeTypes: Array<{ id: string; colour?: string; length?: number; count?: number; width?: number; style?: string }> = [];
        const metadata = definition.metadata;

        // Parse bridges="3,3,3" or "3, 3, 3" format (common TMX format),
        // with optional "+" suffix for StrutBridges (e.g. "3,2,3+,4+")
        if (metadata.bridges) {
            const parsed = BridgePuzzle.parseBridgesString(
                metadata.bridges,
                metadata.bridge_colour || '#8B4513'
            );
            bridgeTypes.push(...parsed);
        }
        // Fallback: Parse bridge_lengths="4,3,3,2,2,2" format (legacy)
        else if (metadata.bridge_lengths) {
            const lengths = metadata.bridge_lengths.split(',').map(s => parseInt(s.trim()));
            const lengthCounts = this.countOccurrences(lengths);

            for (const [length, count] of lengthCounts) {
                bridgeTypes.push({
                    id: `fixed_${length}`,
                    colour: metadata.bridge_colour || '#8B4513',
                    length,
                    count,
                    width: 1,
                    style: 'wooden'
                });
            }
        }

        // Parse variable_bridges="rope:2,chain:1" format
        if (metadata.variable_bridges) {
            const specs = metadata.variable_bridges.split(',');
            for (const spec of specs) {
                const [typeId, countStr] = spec.split(':');
                bridgeTypes.push({
                    id: typeId.trim(),
                    colour: metadata.bridge_colour || '#8B4513',
                    count: parseInt(countStr.trim()),
                    width: 1,
                    style: typeId.trim()
                });
            }
        }

        // Default bridge type if none specified
        if (bridgeTypes.length === 0) {
            bridgeTypes.push({
                id: 'basic',
                colour: '#8B4513',
                count: 10,
                width: 1
            });
        }

        return bridgeTypes;
    }

    /**
     * Calculate maximum number of bridges from metadata or bridge types
     */
    private calculateMaxBridges(definition: MapPuzzleDefinition): number {
        const metadata = definition.metadata;

        if (metadata.max_bridges) {
            return parseInt(metadata.max_bridges);
        }

        // Sum up all bridge counts from bridge types
        let totalBridges = 0;

        if (metadata.bridge_lengths) {
            totalBridges += metadata.bridge_lengths.split(',').length;
        }

        if (metadata.variable_bridges) {
            const specs = metadata.variable_bridges.split(',');
            for (const spec of specs) {
                const [, countStr] = spec.split(':');
                totalBridges += parseInt(countStr.trim() || '0');
            }
        }

        return totalBridges || 10; // Default fallback
    }

    /**
     * Find a tile layer by name, searching recursively through groups
     */
    private findTileLayer(tiledMap: TiledMapData, layerName: string): MapLayer | null {
        return this.findLayerByName(tiledMap.layers, layerName, 'tilelayer');
    }

    /**
     * Recursively find a layer by name and type
     */
    private findLayerByName(layers: MapLayer[], layerName: string, layerType: 'tilelayer' | 'objectgroup' | 'group'): MapLayer | null {
        for (const layer of layers) {
            // Check if this layer matches
            if (layer.type === layerType && layer.name === layerName) {
                return layer;
            }

            // If this is a group layer, recursively search its children
            if (layer.type === 'group' && layer.layers) {
                const found = this.findLayerByName(layer.layers, layerName, layerType);
                if (found) return found;
            }
        }

        return null;
    }

    /**
     * Find a layer within a specific region group
     * E.g., find "ground" tilelayer within the "Beach" region group,
     * or find "puzzles" objectgroup within the "Forest" region group
     */
    private findLayerInRegion(tiledMap: TiledMapData, regionName: string, layerName: string, layerType: 'tilelayer' | 'objectgroup' = 'tilelayer'): MapLayer | null {
        // Find the region group first
        const regionGroup = this.findLayerByName(tiledMap.layers, regionName, 'group');
        if (!regionGroup || !regionGroup.layers) {
            console.warn(`Region group "${regionName}" not found`);
            return null;
        }

        // Find the layer within the region
        return this.findLayerByName(regionGroup.layers, layerName, layerType);
    }

    /**
     * Extract properties from a Tiled map object
     */
    private extractObjectProperties(obj: MapObject): Record<string, string> {
        const properties: Record<string, string> = {};

        if (obj.properties) {
            // Handle both formats: array (from JSON export) and object (from TMX conversion)
            if (Array.isArray(obj.properties)) {
                for (const prop of obj.properties) {
                    properties[prop.name] = String(prop.value);
                }
            } else {
                // Handle object format from TMX conversion
                for (const [key, value] of Object.entries(obj.properties)) {
                    properties[key] = String(value);
                }
            }
        }

        return properties;
    }

    /**
     * Returns true when the constraint_type property indicates a cell-level constraint
     * (MustHaveWater, EnclosedAreaSize) that does not require a matching island.
     * Used by applyIslandConstraintsFromObjects to suppress spurious "no island" warnings
     * and by extractCellConstraintsFromObjects to identify objects to process.
     */
    private isCellLevelConstraintType(constraintType: string | undefined): boolean {
        return constraintType === 'MustHaveWater' || constraintType === 'EnclosedAreaSize';
    }

    /**
     * Count occurrences of each value in an array
     */
    private countOccurrences<T>(array: T[]): Map<T, number> {
        const counts = new Map<T, number>();
        for (const item of array) {
            counts.set(item, (counts.get(item) || 0) + 1);
        }
        return counts;
    }

    /**
     * Find and apply island constraints from constraint objects in region-specific puzzles layer
     */
    private applyIslandConstraintsFromObjects(
        islands: Island[],
        definition: MapPuzzleDefinition,
        tiledMap: TiledMapData
    ): void {
        // Find puzzles layers based on region
        let puzzleLayers: MapLayer[];
        if (definition.regionGroup) {
            // Region-specific: only check the "puzzles" layer within this region
            const puzzlesLayer = this.findLayerInRegion(tiledMap, definition.regionGroup, 'puzzles', 'objectgroup');
            puzzleLayers = puzzlesLayer ? [puzzlesLayer] : [];
        } else {
            // Fallback: global search for backward compatibility
            puzzleLayers = this.findAllLayersBySuffix(tiledMap.layers, 'puzzles');
        }

        puzzleLayers = puzzleLayers.filter(layer => layer.type === 'objectgroup');

        if (puzzleLayers.length === 0) {
            return;
        }

        // Find constraint objects within this puzzle's bounds
        const { tilewidth, tileheight } = tiledMap;
        const puzzleStartX = Math.floor(definition.bounds.x / tilewidth);
        const puzzleStartY = Math.floor(definition.bounds.y / tileheight);

        for (const puzzleLayer of puzzleLayers) {
            if (!puzzleLayer.objects) continue;

            const constraintObjects = puzzleLayer.objects.filter(obj => {
                const props = this.extractObjectProperties(obj);
                if (props.constraint !== 'true') return false;

                // Check if constraint is within this puzzle's bounds
                const objTileX = Math.floor(obj.x / tilewidth);
                const objTileY = Math.floor(obj.y / tileheight);
                const relativeTileX = objTileX - puzzleStartX;
                const relativeTileY = objTileY - puzzleStartY;

                const puzzleWidthInTiles = Math.ceil(definition.bounds.width / tilewidth);
                const puzzleHeightInTiles = Math.ceil(definition.bounds.height / tileheight);

                return relativeTileX >= 0 && relativeTileX < puzzleWidthInTiles &&
                    relativeTileY >= 0 && relativeTileY < puzzleHeightInTiles;
            });

            console.log(`Found ${constraintObjects.length} constraint objects in layer "${puzzleLayer.name}" for puzzle ${definition.id}`);

            // Apply constraints to matching islands
            for (const constraintObj of constraintObjects) {
                const objTileX = Math.floor(constraintObj.x / tilewidth);
                const objTileY = Math.floor(constraintObj.y / tileheight);
                const relativeTileX = objTileX - puzzleStartX;
                const relativeTileY = objTileY - puzzleStartY;

                // Parse constraint properties
                const props = this.extractObjectProperties(constraintObj);
                const hasProp = (name: string): boolean => Object.prototype.hasOwnProperty.call(props, name);

                // Cell-level constraints (MustHaveWater, EnclosedAreaSize) don't need a
                // matching island — they are handled by extractCellConstraintsFromObjects.
                const cellLevel = this.isCellLevelConstraintType(props.constraint_type);

                // Find island at this position
                const island = islands.find(i => i.x === relativeTileX && i.y === relativeTileY);
                if (!island) {
                    if (!cellLevel) {
                        console.warn(`Constraint object at puzzle-relative (${relativeTileX}, ${relativeTileY}) has no matching island`);
                    }
                    continue;
                }

                const constraints: string[] = [];

                // Check for num_bridges property
                if (hasProp('num_bridges')) {
                    const numBridges = parseInt(props.num_bridges);
                    if (!isNaN(numBridges)) {
                        constraints.push(`num_bridges=${numBridges}`);
                        console.log(`Applied num_bridges=${numBridges} constraint to island ${island.id}`);
                    }
                }

                // Check for directional_constraint property
                if (hasProp('directional_constraint')) {
                    constraints.push(`directional_constraint=${props.directional_constraint}`);
                    console.log(`Applied directional_constraint=${props.directional_constraint} constraint to island ${island.id}`);
                }

                // Check for num_visible property
                if (hasProp('num_visible')) {
                    const numVisible = parseInt(props.num_visible);
                    if (!isNaN(numVisible)) {
                        constraints.push(`num_visible=${numVisible}`);
                        console.log(`Applied num_visible=${numVisible} constraint to island ${island.id}`);
                    }
                }

                // Check for num_passing and direction properties
                if (hasProp('num_passing')) {
                    const numPassing = parseInt(props.num_passing);
                    if (!isNaN(numPassing)) {
                        constraints.push(`num_passing=${numPassing}`);
                        console.log(`Applied num_passing=${numPassing} constraint to island ${island.id}`);
                    }
                }

                // num_adjacent is shorthand for one IslandPassingBridgeCountConstraint
                // in adjacent mode; normalise to num_passing (+ implicit direction).
                if (hasProp('num_adjacent') && !hasProp('num_passing')) {
                    const numAdjacent = parseInt(props.num_adjacent);
                    if (!isNaN(numAdjacent)) {
                        constraints.push(`num_passing=${numAdjacent}`);
                        console.log(`Applied num_adjacent=${numAdjacent} as num_passing=${numAdjacent} to island ${island.id}`);

                        if (!hasProp('direction')) {
                            constraints.push('direction=adjacent');
                            console.log(`Applied implicit direction=adjacent for num_adjacent on island ${island.id}`);
                        }
                    }
                }

                if (hasProp('direction')) {
                    constraints.push(`direction=${props.direction}`);
                    console.log(`Applied direction=${props.direction} constraint to island ${island.id}`);
                }

                // Disguise sprite and conversation overrides apply to any constraint type
                if (hasProp('disguise_sprite')) {
                    constraints.push(`disguise_sprite=${props.disguise_sprite}`);
                    console.log(`Applied disguise_sprite=${props.disguise_sprite} to island ${island.id}`);
                }
                if (hasProp('disguise_sprite_solved')) {
                    constraints.push(`disguise_sprite_solved=${props.disguise_sprite_solved}`);
                    console.log(`Applied disguise_sprite_solved=${props.disguise_sprite_solved} to island ${island.id}`);
                }
                if (hasProp('conversation_file')) {
                    constraints.push(`conversation_file=${props.conversation_file}`);
                    console.log(`Applied conversation_file=${props.conversation_file} to island ${island.id}`);
                }
                if (hasProp('conversation_file_solved')) {
                    constraints.push(`conversation_file_solved=${props.conversation_file_solved}`);
                    console.log(`Applied conversation_file_solved=${props.conversation_file_solved} to island ${island.id}`);
                }

                // Add constraints to island
                if (constraints.length > 0) {
                    island.constraints = island.constraints || [];
                    island.constraints.push(...constraints);
                }

                // Propagate animate flag regardless of other constraint properties
                if (props.animate === 'true') {
                    island.constraints = island.constraints || [];
                    if (!island.constraints.includes('animate=true')) {
                        island.constraints.push('animate=true');
                        console.log(`Applied animate=true to island ${island.id}`);
                    }
                }
            }
        }
    }

    /**
     * Extract cell-level constraints (MustHaveWater, EnclosedAreaSize) from Tiled objects
     * in the puzzles layer.  Unlike island constraints, these apply to arbitrary grid cells
     * and are returned as constraint specs rather than being stored on islands.
     */
    private extractCellConstraintsFromObjects(
        definition: MapPuzzleDefinition,
        tiledMap: TiledMapData
    ): Array<{ type: string; params?: any }> {
        const constraints: Array<{ type: string; params?: any }> = [];

        // Find the puzzles layer(s) for this puzzle's region
        let puzzleLayers: MapLayer[];
        if (definition.regionGroup) {
            const puzzlesLayer = this.findLayerInRegion(tiledMap, definition.regionGroup, 'puzzles', 'objectgroup');
            puzzleLayers = puzzlesLayer ? [puzzlesLayer] : [];
        } else {
            puzzleLayers = this.findAllLayersBySuffix(tiledMap.layers, 'puzzles');
        }
        puzzleLayers = puzzleLayers.filter(layer => layer.type === 'objectgroup');

        if (puzzleLayers.length === 0) return constraints;

        const { tilewidth, tileheight } = tiledMap;
        const puzzleStartX = Math.floor(definition.bounds.x / tilewidth);
        const puzzleStartY = Math.floor(definition.bounds.y / tileheight);
        const puzzleWidthInTiles = Math.ceil(definition.bounds.width / tilewidth);
        const puzzleHeightInTiles = Math.ceil(definition.bounds.height / tileheight);

        for (const puzzleLayer of puzzleLayers) {
            if (!puzzleLayer.objects) continue;

            for (const obj of puzzleLayer.objects) {
                const props = this.extractObjectProperties(obj);
                if (props.constraint !== 'true') continue;

                // Only handle cell-level constraint types here
                if (!this.isCellLevelConstraintType(props.constraint_type)) continue;
                const constraintType = props.constraint_type;

                // Check whether the object lies within this puzzle's bounds
                const objTileX = Math.floor(obj.x / tilewidth);
                const objTileY = Math.floor(obj.y / tileheight);
                const relX = objTileX - puzzleStartX;
                const relY = objTileY - puzzleStartY;

                if (relX < 0 || relX >= puzzleWidthInTiles || relY < 0 || relY >= puzzleHeightInTiles) continue;

                if (constraintType === 'MustHaveWater') {
                    constraints.push({
                        type: 'MustHaveWaterConstraint',
                        params: { x: relX, y: relY }
                    });
                    console.log(`Added MustHaveWaterConstraint at puzzle-relative (${relX}, ${relY}) in puzzle ${definition.id}`);
                } else if (constraintType === 'EnclosedAreaSize') {
                    const size = parseInt(props.size ?? '0');
                    constraints.push({
                        type: 'EnclosedAreaSizeConstraint',
                        params: { x: relX, y: relY, size: isNaN(size) ? 0 : size }
                    });
                    console.log(`Added EnclosedAreaSizeConstraint(size=${size}) at puzzle-relative (${relX}, ${relY}) in puzzle ${definition.id}`);
                }
            }
        }

        return constraints;
    }
}