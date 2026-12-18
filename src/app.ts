import {Link, ResponseBody} from "./http/response";
import "dotenv/config";
import {
  changeReservationStatusRoute,
  createAvailabilityRoute,
  createCalendarRoute,
  createReservationRoute,
  getReservationRoute,
  getReservationsRoute
} from "./reservation/reservation.routes";
import {changeTableStatusRoute, getTablesRoute} from "./table/table.routes";
import {completeReservationTaskRoute, getReservationTasksRoute} from "./reservationTask/reservation.task.routes";
import TableInitializationService from "./table/table.initialization.service";
require('node:events').EventEmitter.defaultMaxListeners = 15;

const express = require('express')
const bodyParser = require('body-parser')

import os from "node:os";
import {closeDatabaseConnections, getConfiguration, getTableEventStore} from "./bootstrap/service-injection";
import {getPort, isProduction} from "./bootstrap/environment";

const app = express()
app.disable("x-powered-by");
app.use(bodyParser.json())
const port = getPort();

function buildHost(s: string): string {
  s = s.toLowerCase();
  return `${isProduction() ? 'https' : 'http' }://${s}:${port}`;
}

const host = buildHost(os.hostname());
let shuttingDown = false;

app.get('/', (_req: any, res: any) => {
  res.setHeader('Content-Type', 'application/json;charset=utf-8');
  res.send(new ResponseBody([
      new Link("urn:addReservation", host + "/reservations"),
      new Link("urn:reservations", host + "/reservations"),
      new Link("urn:reservationAvailability", host + "/reservations/availability"),
      new Link("urn:reservationCalendar", host + "/reservations/calendar"),
      new Link("urn:reservation", host + "/reservations/{id}"),
      new Link("urn:changeReservationStatus", host + "/reservations/{id}/status"),
      new Link("urn:tables", host + "/tables"),
      new Link("urn:changeTableStatus", host + "/tables/{tableId}/status"),
      new Link("urn:reservationTasks", host + "/tables/tasks"),
      new Link("urn:completeReservationTask", host + "/tables/tasks/{taskId}/complete")
  ]));
})

app.post('/reservations', createReservationRoute());
app.get('/reservations/availability', createAvailabilityRoute());
app.get('/reservations/calendar', createCalendarRoute());
app.get('/reservations', getReservationsRoute());
app.get('/reservations/:id', getReservationRoute());
app.patch('/reservations/:id/status', changeReservationStatusRoute());
app.get('/tables', getTablesRoute());
app.patch('/tables/:tableId/status', changeTableStatusRoute());
app.get('/tables/tasks', getReservationTasksRoute());
app.patch('/tables/tasks/:taskId/complete', completeReservationTaskRoute());

export async function startServer(tableEvents = getTableEventStore()) {
  const initializationService = new TableInitializationService(tableEvents);
  await initializationService.initializeTables(getConfiguration().tables);
  if (shuttingDown) return;

  await new Promise<void>((resolve, reject) => {
    const onError = (error: Error) => reject(error);
    app.server = app.listen(port, () => {
      app.server.off("error", onError);
      console.log(`Server is running on ${host}`);
      resolve();
    });
    app.server.once("error", onError);
  });
}

function handleExit(signal: any) {
  console.log(`Received ${signal}. Closing server properly.`);
  shuttingDown = true;
  if (!app.server) {
    void closeDatabaseConnections();
    return;
  }
  app.server.close(function () {
    console.log('HTTP server closed');
    closeDatabaseConnections()
      .then(() => console.log('Database connections closed'))
      .catch(error => {
        console.error('Failed to close database connections:', error);
        process.exitCode = 1;
      });
  });
}

if (require.main === module) {
  process.on('SIGINT', handleExit);
  process.on('SIGQUIT', handleExit);
  process.on('SIGTERM', handleExit);
  void startServer().catch(error => {
    console.error("Failed to start server:", error);
    process.exitCode = 1;
  });
}

export default app;