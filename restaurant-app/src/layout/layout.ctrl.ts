import {Layout} from "./layout";
import LayoutService, {CreateLayoutCommand, UpdateLayoutCommand, UpdatePlacementsCommand} from "./layout.service";
import {LayoutEventStore} from "./history/layout.event.repository";
import {LayoutViewService} from "./history/layout.view.service";
import {EventStore} from "../table/history/event.repository";
import {TableViewService} from "../table/history/table.view.service";
import {ZoneEventStore} from "../zone/history/zone.event.repository";
import {ZoneViewService} from "../zone/history/zone.view.service";

export class LayoutController {
    private readonly service: LayoutService;

    constructor(
        layoutEvents: LayoutEventStore,
        tableEvents: EventStore,
        zoneEvents: ZoneEventStore
    ) {
        this.service = new LayoutService(
            layoutEvents,
            new LayoutViewService(layoutEvents),
            new TableViewService(tableEvents),
            new ZoneViewService(zoneEvents)
        );
    }

    getAllLayouts(): Promise<Layout[]> {
        return this.service.getAllLayouts();
    }

    getLayoutById(layoutId: string): Promise<Layout> {
        return this.service.getLayoutById(layoutId);
    }

    createLayout(command: CreateLayoutCommand, createdBy: string): Promise<Layout> {
        return this.service.createLayout(command, createdBy);
    }

    updateLayout(layoutId: string, command: UpdateLayoutCommand, createdBy: string): Promise<Layout> {
        return this.service.updateLayout(layoutId, command, createdBy);
    }

    updatePlacements(layoutId: string, command: UpdatePlacementsCommand, createdBy: string): Promise<Layout> {
        return this.service.updatePlacements(layoutId, command, createdBy);
    }
}
