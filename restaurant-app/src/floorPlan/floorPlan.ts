import {Zone} from "../zone/zone";
import Table from "../table/table";
import {TablePlacement} from "../layout/layout";

export type PlacedTable = TablePlacement & Pick<Table,
    "name" | "shape" | "width" | "depth" | "height" | "minCapacity" | "maxCapacity" | "isActive">;

export type ZoneLayout = Zone & {
    readonly tables: PlacedTable[];
    readonly combinations: unknown[];
};

/** Name and LayoutId of the layout whose placements are shown; omitted if no layout applies. */
export type FloorPlanLayout = {
    readonly layoutId?: string;
    readonly layoutName?: string;
    readonly zones: ZoneLayout[];
    readonly unplacedTables: Table[];
};
