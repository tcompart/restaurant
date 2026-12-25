import crypto from "node:crypto";
import {Zone} from "./zone";
import {
    createZoneActivatedEvent,
    createZoneCreatedEvent,
    createZoneDeactivatedEvent,
    createZoneRenamedEvent,
    createZoneResizedEvent,
    ZoneHistoryEvent
} from "./history/zone.event";
import {ZoneEventStore} from "./history/zone.event.repository";
import {ZoneView, ZoneViewService} from "./history/zone.view.service";
import {BadRequest} from "../error/errorHandling";

export type CreateZoneCommand = {
    name: string;
    width: number;
    depth: number;
};

export type UpdateZoneCommand = {
    name: string;
    width: number;
    depth: number;
    isActive: boolean;
    reason: string;
};

const MAX_TEXT_LENGTH = 255;
const SYSTEM = "system";

function validateText(value: string | undefined, field: string): string {
    const trimmed = value?.trim() ?? "";
    if (trimmed === "") {
        throw new BadRequest(`${field} is required`, "400");
    }
    if (trimmed.length > MAX_TEXT_LENGTH) {
        throw new BadRequest(`${field} must not exceed ${MAX_TEXT_LENGTH} characters`, "400");
    }
    return trimmed;
}

function validateDimension(value: number, field: string): void {
    if (!Number.isInteger(value) || value < 1) {
        throw new BadRequest(`${field} must be a positive integer in cm`, "400");
    }
}

function decideUpdateEvents(zone: Zone, command: UpdateZoneCommand, createdBy: string, now: Date): ZoneHistoryEvent[] {
    const events: ZoneHistoryEvent[] = [];
    if (zone.name !== command.name) {
        events.push(createZoneRenamedEvent(
            zone.id,
            createdBy,
            now,
            {oldName: zone.name, newName: command.name},
            command.reason
        ));
    }
    if (zone.width !== command.width || zone.depth !== command.depth) {
        events.push(createZoneResizedEvent(
            zone.id,
            createdBy,
            now,
            {
                oldWidth: zone.width,
                oldDepth: zone.depth,
                newWidth: command.width,
                newDepth: command.depth
            },
            command.reason
        ));
    }
    if (zone.isActive !== command.isActive) {
        events.push(command.isActive
            ? createZoneActivatedEvent(zone.id, createdBy, now, command.reason)
            : createZoneDeactivatedEvent(zone.id, createdBy, now, command.reason));
    }
    return events;
}

export default class ZoneService {
    constructor(
        private readonly eventStore: ZoneEventStore,
        private readonly zoneView: ZoneView = new ZoneViewService(eventStore)
    ) {}

    async createZone(command: CreateZoneCommand, createdBy = SYSTEM): Promise<Zone> {
        const name = validateText(command.name, "Zone name");
        validateDimension(command.width, "width");
        validateDimension(command.depth, "depth");

        const zoneId = crypto.randomUUID();
        const event = createZoneCreatedEvent(zoneId, createdBy, new Date(), {
            name,
            width: command.width,
            depth: command.depth,
            isActive: true
        });
        await this.eventStore.append([event]);
        return {id: zoneId, name, width: command.width, depth: command.depth, isActive: true};
    }

    async updateZone(zoneId: string, command: UpdateZoneCommand, createdBy = SYSTEM): Promise<Zone> {
        const name = validateText(command.name, "Zone name");
        const reason = validateText(command.reason, "Reason");
        validateDimension(command.width, "width");
        validateDimension(command.depth, "depth");

        const normalized: UpdateZoneCommand = {...command, name, reason};
        return this.eventStore.withLockedZones([zoneId], async lockedStore => {
            const lockedView = new ZoneViewService(lockedStore);
            const {zone, version} = await lockedView.getZoneWithVersion(zoneId);
            const events = decideUpdateEvents(zone, normalized, createdBy, new Date());
            if (events.length > 0) {
                await lockedStore.append(events, version);
            }
            return lockedView.getZoneById(zoneId);
        });
    }

    async getAllZones(): Promise<Zone[]> {
        return this.zoneView.getAllZones();
    }

    async getZoneById(zoneId: string): Promise<Zone> {
        return this.zoneView.getZoneById(zoneId);
    }
}
