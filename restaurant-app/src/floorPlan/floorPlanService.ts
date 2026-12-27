import {FloorPlanLayout, PlacedTable} from "./floorPlan";
import {ZoneView} from "../zone/history/zone.view.service";
import {TableView} from "../table/history/table.view.service";
import {LayoutView} from "../layout/history/layout.view.service";
import {Layout, selectActiveLayout} from "../layout/layout";

/**
 * Read model / query layer that assembles the floor plan from zones, tables and layouts.
 */
export default class FloorPlanService {
    constructor(
        private readonly zoneView: ZoneView,
        private readonly tableView: TableView,
        private readonly layoutView: LayoutView
    ) {}

    /**
     * Assembles the floor plan: zones with the table placements of the given layout
     * or the latest at 'at', plus all tables not placed in that layout.
     * Without a layout, every zone has no tables and all tables are unplaced.
     */
    async getFloorPlan(layoutId?: string, at: Date = new Date()): Promise<FloorPlanLayout> {
        const [zones, tables, layout] = await Promise.all([
            this.zoneView.getAllZones(),
            this.tableView.getAllTables(),
            this.resolveLayout(layoutId, at)
        ]);
        const placements = layout?.placements ?? [];
        const tablesById = new Map(tables.map(table => [table.id, table]));
        const placedTables: PlacedTable[] = placements.map(placement => {
            const table = tablesById.get(placement.tableId);
            if (!table) {
                throw new Error(`Layout ${layout?.id} references missing table ${placement.tableId}`);
            }
            return {
                ...placement,
                name: table.name,
                shape: table.shape,
                width: table.width,
                depth: table.depth,
                height: table.height,
                minCapacity: table.minCapacity,
                maxCapacity: table.maxCapacity,
                isActive: table.isActive
            };
        });
        const placedTableIds = new Set(placements.map(placement => placement.tableId));
        return {
            ...(layout ? {layoutId: layout.id, layoutName: layout.name} : {}),
            zones: zones.map(zone => ({
                ...zone,
                tables: placedTables.filter(placement => placement.zoneId === zone.id),
                combinations: []
            })),
            unplacedTables: tables.filter(table => !placedTableIds.has(table.id))
        };
    }

    private async resolveLayout(layoutId: string | undefined, at: Date): Promise<Layout | undefined> {
        if (layoutId !== undefined) {
            return (await this.layoutView.getLayoutById(layoutId)).layout;
        }
        return selectActiveLayout(await this.layoutView.getAllLayouts(), at);
    }
}
