import {FloorPlanLayout} from "./floorPlan";
import FloorPlanService from "./floorPlanService";
import {ZoneEventStore} from "../zone/history/zone.event.repository";
import {ZoneViewService} from "../zone/history/zone.view.service";
import {EventStore} from "../table/history/event.repository";
import {TableViewService} from "../table/history/table.view.service";
import {LayoutEventStore} from "../layout/history/layout.event.repository";
import {LayoutViewService} from "../layout/history/layout.view.service";

export class FloorPlanController {
    private readonly service: FloorPlanService;

    constructor(
        zoneEventStore: ZoneEventStore,
        tableEventStore: EventStore,
        layoutEventStore: LayoutEventStore
    ) {
        this.service = new FloorPlanService(
            new ZoneViewService(zoneEventStore),
            new TableViewService(tableEventStore),
            new LayoutViewService(layoutEventStore)
        );
    }

    getFloorPlan(layoutId?: string): Promise<FloorPlanLayout> {
        return this.service.getFloorPlan(layoutId);
    }
}
