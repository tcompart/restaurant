import {Zone} from "./zone";
import ZoneService, {CreateZoneCommand, UpdateZoneCommand} from "./zone.service";
import {InMemoryZoneEventStore, ZoneEventStore} from "./history/zone.event.repository";
import {ZoneViewService} from "./history/zone.view.service";

export class ZoneController {
    private readonly service: ZoneService;

    constructor(zoneEventStore: ZoneEventStore = new InMemoryZoneEventStore()) {
        this.service = new ZoneService(
            zoneEventStore,
            new ZoneViewService(zoneEventStore)
        );
    }

    getAllZones(): Promise<Zone[]> {
        return this.service.getAllZones();
    }

    createZone(command: CreateZoneCommand, createdBy: string): Promise<Zone> {
        return this.service.createZone(command, createdBy);
    }

    updateZone(zoneId: string, command: UpdateZoneCommand, createdBy: string): Promise<Zone> {
        return this.service.updateZone(zoneId, command, createdBy);
    }
}
