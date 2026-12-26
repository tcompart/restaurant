import {Layout} from "../layout";
import {LayoutHistoryEvent} from "./layout.event";
import {LayoutEventStore, toDateOrUndefined} from "./layout.event.repository";
import {LayoutNotFoundError} from "../../error/errorHandling";

export function applyLayoutEvent(layout: Layout | undefined, event: LayoutHistoryEvent): Layout {
    if (event.eventType === "LAYOUT_CREATED") {
        const activeUntil = toDateOrUndefined(event.payload.activeUntil);
        return {
            id: event.layoutId,
            name: event.payload.name,
            isActive: event.payload.isActive,
            activeFrom: toDateOrUndefined(event.payload.activeFrom) ?? new Date(0),
            ...(activeUntil ? {activeUntil} : {}),
            placements: []
        };
    }
    if (!layout) {
        throw new Error(`Received ${event.eventType} for unknown layout ${event.layoutId}`);
    }
    switch (event.eventType) {
        case "LAYOUT_RENAMED":
            return {...layout, name: event.payload.newName};
        case "LAYOUT_ACTIVATED":
            return {...layout, isActive: true};
        case "LAYOUT_DEACTIVATED":
            return {...layout, isActive: false};
        case "TABLE_PLACED": {
            const {tableId, zoneId, x, y, rotation} = event.payload;
            // At most one placement per tableId: a new placement replaces the previous one (move within/across zones).
            return {
                ...layout,
                placements: [
                    ...layout.placements.filter(placement => placement.tableId !== tableId),
                    {tableId, zoneId, x, y, rotation}
                ]
            };
        }
        case "TABLE_UNPLACED":
            return {
                ...layout,
                placements: layout.placements.filter(placement => placement.tableId !== event.payload.tableId)
            };
    }
}

export function replayLayouts(events: LayoutHistoryEvent[]): Layout[] {
    const layouts = new Map<string, Layout>();
    for (const event of events) {
        layouts.set(event.layoutId, applyLayoutEvent(layouts.get(event.layoutId), event));
    }
    return [...layouts.values()];
}

export interface LayoutView {
    getAllLayouts(): Promise<Layout[]>;

    findLayoutById(layoutId: string): Promise<Layout | null>;

    getLayoutById(layoutId: string): Promise<Layout>;

    getLayoutWithVersion(layoutId: string): Promise<{ layout: Layout; version: number }>;
}

export class LayoutViewService implements LayoutView {
    constructor(private readonly eventStore: LayoutEventStore) {}

    async getAllLayouts(): Promise<Layout[]> {
        return replayLayouts(await this.eventStore.getEvents());
    }

    async findLayoutById(layoutId: string): Promise<Layout | null> {
        const events = await this.eventStore.getEventsById(layoutId);
        return events.length === 0 ? null : replayLayouts(events)[0];
    }

    async getLayoutById(layoutId: string): Promise<Layout> {
        const layout = await this.findLayoutById(layoutId);
        if (!layout) {
            throw new LayoutNotFoundError(layoutId);
        }
        return layout;
    }

    async getLayoutWithVersion(layoutId: string): Promise<{ layout: Layout; version: number }> {
        const events = await this.eventStore.getEventsById(layoutId);
        if (events.length === 0) {
            throw new LayoutNotFoundError(layoutId);
        }
        return {layout: replayLayouts(events)[0], version: events.at(-1)?.version ?? 0};
    }
}
