import Table, {defaultTableDimensions, TableDto} from "../table/table";
import {TimeOfDay} from "../time/timeOfDay";
import duration, {Duration} from "dayjs/plugin/duration";
import dayjs from "dayjs";
import {readFileSync} from "node:fs";
import {resolve} from "node:path";

dayjs.extend(duration);

export interface Configuration {
    tables: Table[];
    opens: TimeOfDay;
    lastSeating: TimeOfDay;
    seatingDuration: Duration
}

export class Default implements Configuration {
    tables: Table[] = loadTables();
    opens: TimeOfDay = new TimeOfDay(8);
    lastSeating: TimeOfDay = new TimeOfDay(20, 30);
    seatingDuration: Duration = DEFAULT_SEATING_DURATION;
}

export function loadTables(filePath: string = process.env.TABLE_CONFIG_FILE ?? "config/tables.json"): Table[] {
    const path = resolve(filePath);
    let data: unknown;
    try {
        data = JSON.parse(readFileSync(path, "utf8"));
    } catch (error) {
        throw new Error(`Cannot read table configuration ${path}: ${error instanceof Error ? error.message : String(error)}`);
    }
    if (!isRecord(data) || !Array.isArray(data.tableTypes) || data.tableTypes.length === 0) {
        throw new Error(`Invalid table configuration ${path}: tableTypes must be a non-empty array`);
    }

    const tables: Table[] = [];
    for (const [index, type] of data.tableTypes.entries()) {
        addTables(tables, type, index, path);
    }
    return tables;
}

export const DEFAULT_SEATING_DURATION: Duration = dayjs.duration({minutes: 100});

const MAX_TABLES = 100;

interface ValidatedTableType {
    name: string;
    shape: string;
    minCapacity: number;
    maxCapacity: number;
    quantity: number;
    communityTable: boolean;
    width?: unknown;
    depth?: unknown;
    height?: unknown;
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNonEmptyString(value: unknown): value is string {
    return typeof value === "string" && value.trim().length > 0;
}

function isPositiveInt(value: unknown): value is number {
    return typeof value === "number" && Number.isSafeInteger(value) && value >= 1;
}

function hasValidTableMeta(type: Record<string, unknown>): boolean {
    return isNonEmptyString(type.name)
        && isNonEmptyString(type.shape)
        && typeof type.communityTable === "boolean";
}

function hasValidTableCounts(type: Record<string, unknown>, currentCount: number): boolean {
    return isPositiveInt(type.minCapacity)
        && isPositiveInt(type.maxCapacity)
        && isPositiveInt(type.quantity)
        && type.maxCapacity >= type.minCapacity
        && currentCount + type.quantity <= MAX_TABLES;
}

function isValidTableType(type: unknown, currentCount: number): type is ValidatedTableType {
    return isRecord(type) && hasValidTableMeta(type) && hasValidTableCounts(type, currentCount);
}

function isValidDimensions(width: unknown, depth: unknown, height: unknown, shape: string): boolean {
    return isPositiveInt(width)
        && isPositiveInt(depth)
        && isPositiveInt(height)
        && (shape !== "round" || width === depth);
}

function parseTableDimensions(
    type: Pick<ValidatedTableType, "width" | "depth" | "height">,
    shape: string,
    index: number,
    path: string
): {width: number; depth: number; height: number} {
    const provided = [type.width, type.depth, type.height].filter(value => value !== undefined).length;
    if (provided === 0) {
        return defaultTableDimensions(shape);
    }
    if (provided !== 3 || !isValidDimensions(type.width, type.depth, type.height, shape)) {
        throw new Error(`Invalid table configuration ${path}: invalid dimensions in tableTypes[${index}]`);
    }
    return {
        width: type.width as number,
        depth: type.depth as number,
        height: type.height as number
    };
}

function addTables(tables: Table[], type: unknown, index: number, path: string): void {
    if (!isValidTableType(type, tables.length)) {
        throw new Error(`Invalid table configuration ${path}: invalid tableTypes[${index}] (maximum ${MAX_TABLES} tables)`);
    }
    const {width, depth, height} = parseTableDimensions(type, type.shape, index, path);
    for (let i = 0; i < type.quantity; i++) {
        tables.push(new TableDto({
            minCapacity: type.minCapacity,
            maxCapacity: type.maxCapacity,
            name: type.name,
            communityTable: type.communityTable,
            shape: type.shape,
            width,
            depth,
            height,
            isActive: true,
            setupStatus: "UNKNOWN"
        }));
    }
}
