import dayjs from "dayjs";
import {Reservation, ReservationDTO, ReservationImpl, StoredReservation} from "./reservation";
import {isReservationStatus} from "./reservation.status";
import {isValidDate} from "../validation/validator.date";
import {TableView} from "../table/history/table.view.service";
import ReservationService from "./reservation.service";
import {
  InMemoryReservationTaskRepository,
  ReservationTaskRepository
} from "../reservationTask/reservation.task.repository";
import {ReservationRepository} from "./reservation.repository";
import {Configuration, Default} from "../configuration/configuration";
import {BadRequest} from "../error/errorHandling";
import type {ReservationScope} from "../auth/authenticate";

const duration = require('dayjs/plugin/duration')
dayjs.extend(duration)

export class ReservationController {
  private readonly _service: ReservationService;

  constructor(
      db: ReservationRepository,
      tableView: TableView,
      configuration: Configuration = new Default(),
      taskRepository: ReservationTaskRepository = new InMemoryReservationTaskRepository(),
      scope?: ReservationScope
  ) {
    this._service = new ReservationService(db, tableView, configuration, taskRepository, scope);
  }

  async post(reservationDTO: ReservationDTO): Promise<ReservationImpl> {
    const reservation = this.validateReservation(reservationDTO);
    return this._service.applyReservation(reservation);
  }

  async checkAvailability(at: string, quantity: number): Promise<boolean> {
    if (typeof at !== "string" || !isValidDate(at)) {
      throw new BadRequest("at must be a valid date", "400");
    }
    if (!Number.isInteger(quantity) || quantity < 1) {
      throw new BadRequest("quantity must be a positive integer", "400");
    }

    return this._service.isAvailable(new Date(at), quantity);
  }

  async checkAvailabilityFromTo(from: string, to: string, quantity: number): Promise<Date[]> {
    if (!isValidDate(from) || !isValidDate(to)) {
      throw new BadRequest("from and to must be valid dates", "400");
    }
    if (!Number.isInteger(quantity) || quantity < 1) {
      throw new BadRequest("quantity must be a positive integer", "400");
    }
    const fromDate = new Date(from);
    const toDate = new Date(to);
    if (fromDate.getTime() > toDate.getTime()) {
      throw new BadRequest("from must be before to", "400");
    }
    return await this._service.checkAvailability(fromDate, toDate, quantity);
  }

  private validateReservation(reservationDTO: ReservationDTO): ReservationImpl {
    try {
      return this._service.validateReservation(reservationDTO);
    } catch (error: any) {
      throw new BadRequest(error.message, "400");
    }
  }

  async changeStatus(id: string, status: string): Promise<StoredReservation> {
    if (!isReservationStatus(status)) {
      throw new BadRequest("status must be a known reservation status", "400");
    }
    return this._service.changeStatus(id, status);
  }

  async getById(id: string): Promise<StoredReservation> {
    return this._service.getById(id);
  }

  async get(params? : Map<string, object>) : Promise<Reservation[]> {
    const realMin: Date = dayjs(0).toDate();
    const realMax: Date = dayjs().add(1, 'month').toDate();
    const min = params?.get('min') as unknown as string;
    const max = params?.get('max') as unknown as string;
    return await this._service.getReservations(min == null ? realMin : new Date(min), max == null ? realMax : new Date(max));
  }
}