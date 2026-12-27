import crypto from "node:crypto";
import {isRotation, Layout, Rotation, TablePlacement} from "./layout";
import {
    createLayoutActivatedEvent,
    createLayoutCreatedEvent,
    createLayoutDeactivatedEvent,
    createLayoutRenamedEvent,
    createTablePlacedEvent,
    createTableUnplacedEvent,
    LayoutHistoryEvent
} from "./history/layout.event";
import {LayoutEventStore, toDateOrUndefined} from "./history/layout.event.repository";
import {LayoutView, LayoutViewService} from "./history/layout.view.service";
import {BadRequest, LayoutConcurrencyError} from "../error/errorHandling";
import {assertPlacementsFit, resultingPlacements} from "./layout.geometry";
import {TableView} from "../table/history/table.view.service";
import {ZoneView} from "../zone/history/zone.view.service";

export type CreateLayoutCommand = {
    name: string;
    activeFrom: Date | string;
    activeUntil?: Date | string | null;
    isActive?: boolean;
};

export type UpdateLayoutCommand = {
    name: string;
    isActive: boolean;
    reason: string;
};

export type PlacementCommand = {
    zoneId: string;
    x: number;
    y: number;
    rotation: number;
};

export type PlacementChange = {
    tableId: string;
    placement: PlacementCommand | null;
};

export type UpdatePlacementsCommand = {
    placements: PlacementChange[];
    reason: string;
};

export default class LayoutService {
    constructor(
        private readonly eventStore: LayoutEventStore,
        private readonly layoutView: LayoutView = new LayoutViewService(eventStore),
        private readonly tableView?: TableView,
        private readonly zoneView?: ZoneView
    ) {}

    async updatePlacements(layoutId: string, command: UpdatePlacementsCommand, createdBy: string): Promise<Layout> {
        const reason = validateText(command.reason, "Reason");
        const changes = validatePlacementChanges(command.placements);
        await this.assertPlacementTargetsExist(changes);
        const {layout, version} = await this.layoutView.getLayoutById(layoutId);
        await this.assertResultingGeometryFits(layout, changes);
        const events = decidePlacementEvents(layout, changes, reason, createdBy, new Date());
        return this.commitChanges(layoutId, version, events);
    }

    async placeTable(
        layoutId: string,
        tableId: string,
        placement: PlacementCommand,
        reason: string,
        createdBy: string
    ): Promise<Layout> {
        return this.updatePlacements(layoutId, {placements: [{tableId, placement}], reason}, createdBy);
    }

    async unplaceTable(layoutId: string, tableId: string, reason: string, createdBy: string): Promise<Layout> {
        return this.updatePlacements(layoutId, {placements: [{tableId, placement: null}], reason}, createdBy);
    }

    async createLayout(command: CreateLayoutCommand, createdBy: string): Promise<Layout> {
        const name = validateText(command.name, "Layout name");
        const activeFrom = validateDate(command.activeFrom, "activeFrom");
        const activeUntil = command.activeUntil === undefined || command.activeUntil === null
            ? undefined
            : validateDate(command.activeUntil, "activeUntil");
        validatePeriod(activeFrom, activeUntil);
        if (command.isActive !== undefined && typeof command.isActive !== "boolean") {
            throw new BadRequest("isActive must be a boolean", "400");
        }
        const isActive = command.isActive ?? false;

        const layoutId = crypto.randomUUID();
        const event = createLayoutCreatedEvent(layoutId, createdBy, new Date(), {
            layoutId,
            name,
            isActive,
            activeFrom,
            ...(activeUntil ? {activeUntil} : {})
        });
        await this.eventStore.append([event]);
        return {id: layoutId, name, isActive, activeFrom, ...(activeUntil ? {activeUntil} : {}), placements: []};
    }

    async updateLayout(layoutId: string, command: UpdateLayoutCommand, createdBy: string): Promise<Layout> {
        const name = validateText(command.name, "Layout name");
        const reason = validateText(command.reason, "Reason");
        if (typeof command.isActive !== "boolean") {
            throw new BadRequest("isActive must be a boolean", "400");
        }

        const normalized: UpdateLayoutCommand = {...command, name, reason};
        const {layout, version} = await this.layoutView.getLayoutById(layoutId);
        const events = decideUpdateEvents(layout, normalized, createdBy, new Date());
        return this.commitChanges(layoutId, version, events);
    }

    async getAllLayouts(): Promise<Layout[]> {
        return this.layoutView.getAllLayouts();
    }

    async getLayoutById(layoutId: string): Promise<Layout> {
        return (await this.layoutView.getLayoutById(layoutId)).layout;
    }

    private async commitChanges(layoutId: string, version: number, events: LayoutHistoryEvent[]): Promise<Layout> {
        return this.eventStore.withLockedLayouts([layoutId], async lockedStore => {
            const lockedView = new LayoutViewService(lockedStore);
            const current = await lockedView.getLayoutById(layoutId);
            assertUnchanged(layoutId, version, current.version);
            if (events.length > 0) {
                await lockedStore.append(events, version);
            }
            return (await lockedView.getLayoutById(layoutId)).layout;
        });
    }

    private async assertPlacementTargetsExist(changes: PlacementChange[]): Promise<void> {
        for (const change of changes) {
            if (this.tableView && !(await this.tableView.findTableById(change.tableId))) {
                throw new BadRequest(`Table ${change.tableId} not found`, "400");
            }
            if (change.placement && this.zoneView && !(await this.zoneView.findZoneById(change.placement.zoneId))) {
                throw new BadRequest(`Zone ${change.placement.zoneId} not found`, "400");
            }
        }
    }

    private async assertResultingGeometryFits(layout: Layout, changes: PlacementChange[]): Promise<void> {
        if (!this.tableView || !this.zoneView) {
            return;
        }
        const [tables, zones] = await Promise.all([this.tableView.getAllTables(), this.zoneView.getAllZones()]);
        assertPlacementsFit(
            resultingPlacements(layout.placements, changes),
            new Map(tables.map(table => [table.id, table])),
            new Map(zones.map(zone => [zone.id, zone]))
        );
    }
}

const MAX_TEXT_LENGTH = 255;

function validateText(value: unknown, field: string): string {
    const trimmed = typeof value === "string" ? value.trim() : "";
    if (trimmed === "") {
        throw new BadRequest(`${field} is required`, "400");
    }
    if (trimmed.length > MAX_TEXT_LENGTH) {
        throw new BadRequest(`${field} must not exceed ${MAX_TEXT_LENGTH} characters`, "400");
    }
    return trimmed;
}

function assertUnchanged(layoutId: string, expectedVersion: number, currentVersion: number): void {
    if (expectedVersion !== currentVersion) {
        throw new LayoutConcurrencyError(layoutId);
    }
}

function validateDate(value: Date | string | undefined | null, field: string): Date {
    const date = value instanceof Date || typeof value === "string" ? toDateOrUndefined(value) : undefined;
    if (!date) {
        throw new BadRequest(`${field} must be a valid date`, "400");
    }
    return date;
}

function validatePeriod(activeFrom: Date, activeUntil: Date | undefined): void {
    if (activeUntil && activeUntil.getTime() <= activeFrom.getTime()) {
        throw new BadRequest("activeUntil must be after activeFrom", "400");
    }
}

function validateCoordinate(value: unknown, field: string): number {
    if (typeof value !== "number" || !Number.isInteger(value) || value < 0) {
        throw new BadRequest(`${field} must be a non-negative integer in cm`, "400");
    }
    return value;
}

function validateRotation(value: unknown): Rotation {
    if (!isRotation(value)) {
        throw new BadRequest("rotation must be one of 0, 90, 180, 270", "400");
    }
    return value;
}

function validatePlacementChanges(changes: PlacementChange[]): PlacementChange[] {
    if (!Array.isArray(changes) || changes.length === 0) {
        throw new BadRequest("placements must be a non-empty array", "400");
    }
    const seen = new Set<string>();
    return changes.map(change => {
        if (!change || typeof change !== "object") {
            throw new BadRequest("placement change must be an object", "400");
        }
        const tableId = validateText(change.tableId, "tableId");
        if (seen.has(tableId)) {
            throw new BadRequest(`Duplicate tableId ${tableId} in placements`, "400");
        }
        seen.add(tableId);
        if (change.placement === null) {
            return {tableId, placement: null};
        }
        const placement = change.placement;
        if (!placement || typeof placement !== "object") {
            throw new BadRequest("placement must be an object or null", "400");
        }
        return {
            tableId,
            placement: {
                zoneId: validateText(placement.zoneId, "zoneId"),
                x: validateCoordinate(placement.x, "x"),
                y: validateCoordinate(placement.y, "y"),
                rotation: validateRotation(placement.rotation)
            }
        };
    });
}

function samePlacement(a: TablePlacement, b: TablePlacement): boolean {
    return a.zoneId === b.zoneId && a.x === b.x && a.y === b.y && a.rotation === b.rotation;
}

function decidePlacementEvent(
    layout: Layout,
    change: PlacementChange,
    reason: string,
    createdBy: string,
    now: Date
): LayoutHistoryEvent | null {
    const current = layout.placements.find(placement => placement.tableId === change.tableId);
    if (change.placement === null) {
        return current
            ? createTableUnplacedEvent(layout.id, createdBy, now, {tableId: change.tableId}, reason)
            : null;
    }
    const next: TablePlacement = {
        tableId: change.tableId,
        ...change.placement,
        rotation: change.placement.rotation as Rotation
    };
    if (current && samePlacement(current, next)) {
        return null;
    }
    return createTablePlacedEvent(layout.id, createdBy, now, next, reason);
}

function decidePlacementEvents(
    layout: Layout,
    changes: PlacementChange[],
    reason: string,
    createdBy: string,
    now: Date
): LayoutHistoryEvent[] {
    return changes
        .map(change => decidePlacementEvent(layout, change, reason, createdBy, now))
        .filter((event): event is LayoutHistoryEvent => event !== null);
}

function decideUpdateEvents(layout: Layout, command: UpdateLayoutCommand, createdBy: string, now: Date): LayoutHistoryEvent[] {
    const events: LayoutHistoryEvent[] = [];
    if (layout.name !== command.name) {
        events.push(createLayoutRenamedEvent(
            layout.id,
            createdBy,
            now,
            {oldName: layout.name, newName: command.name},
            command.reason
        ));
    }
    if (layout.isActive !== command.isActive) {
        events.push(command.isActive
            ? createLayoutActivatedEvent(layout.id, createdBy, now, command.reason)
            : createLayoutDeactivatedEvent(layout.id, createdBy, now, command.reason));
    }
    return events;
}
