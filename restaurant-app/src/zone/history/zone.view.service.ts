import {Zone} from "../zone";
import {ZoneHistoryEvent} from "./zone.event";
import {ZoneEventStore} from "./zone.event.repository";
import {ZoneNotFoundError} from "../../error/errorHandling";

export function applyZoneEvent(zone: Zone | undefined, event: ZoneHistoryEvent): Zone {
    if (event.eventType === "ZONE_CREATED") {
        return {
            id: event.zoneId,
            name: event.payload.name,
            width: event.payload.width,
            depth: event.payload.depth,
            isActive: event.payload.isActive
        };
    }
    if (!zone) {
        throw new Error(`Received ${event.eventType} for unknown zone ${event.zoneId}`);
    }
    switch (event.eventType) {
        case "ZONE_RENAMED":
            return {...zone, name: event.payload.newName};
        case "ZONE_RESIZED":
            return {...zone, width: event.payload.newWidth, depth: event.payload.newDepth};
        case "ZONE_ACTIVATED":
            return {...zone, isActive: true};
        case "ZONE_DEACTIVATED":
            return {...zone, isActive: false};
    }
}

export function replayZones(events: ZoneHistoryEvent[]): Zone[] {
    const zones = new Map<string, Zone>();
    for (const event of events) {
        zones.set(event.zoneId, applyZoneEvent(zones.get(event.zoneId), event));
    }
    return [...zones.values()];
}

export interface ZoneView {
    getAllZones(): Promise<Zone[]>;

    findZoneById(zoneId: string): Promise<Zone | null>;

    getZoneById(zoneId: string): Promise<Zone>;

    getZoneWithVersion(zoneId: string): Promise<{ zone: Zone; version: number }>;
}

export class ZoneViewService implements ZoneView {
    constructor(private readonly eventStore: ZoneEventStore) {}

    async getAllZones(): Promise<Zone[]> {
        return replayZones(await this.eventStore.getEvents());
    }

    async findZoneById(zoneId: string): Promise<Zone | null> {
        const events = await this.eventStore.getEventsById(zoneId);
        return events.length === 0 ? null : replayZones(events)[0];
    }

    async getZoneById(zoneId: string): Promise<Zone> {
        const zone = await this.findZoneById(zoneId);
        if (!zone) {
            throw new ZoneNotFoundError(zoneId);
        }
        return zone;
    }

    async getZoneWithVersion(zoneId: string): Promise<{ zone: Zone; version: number }> {
        const events = await this.eventStore.getEventsById(zoneId);
        if (events.length === 0) {
            throw new ZoneNotFoundError(zoneId);
        }
        return {zone: replayZones(events)[0], version: events.at(-1)?.version ?? 0};
    }
}
