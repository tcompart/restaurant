import {Link, ResponseBody} from "./reservation/responsebody";
import "dotenv/config";
import {configuration, createReservationRoute, createAvailabilityRoute, createCalendarRoute, getReservationsRoute} from "./routes";
import {DatabaseTableRepository} from "./table/table.repository";
import TableInitializationService from "./table/table.initialization.service";
require('node:events').EventEmitter.defaultMaxListeners = 15;

const express = require('express')
const bodyParser = require('body-parser')

import os from "node:os";
import {getTableRepository} from "./reservation/service-injection";

const app = express()
app.disable("x-powered-by");
app.use(bodyParser.json())
const port = `${process.env.PORT}`;

function buildHost(s: string): string {
  s = s.toLowerCase();
  return `${process.env.NODE_ENV === 'prod' ? 'https' : 'http' }://${s}:${port}`;
}

const host = buildHost(os.hostname());
let shuttingDown = false;

app.get('/', (_req: any, res: any) => {
  res.setHeader('Content-Type', 'application/json;charset=utf-8');
  res.send(new ResponseBody([
      new Link("urn:addReservation", new URL(host + "/reservation")),
      new Link("urn:reservations", new URL(host + "/reservations")),
      new Link("urn:reservationAvailability", new URL(host + "/reservations/availability")),
      new Link("urn:reservationCalendar", new URL(host + "/reservations/calendar"))
  ]));
})

app.post('/reservations', createReservationRoute());
app.post('/reservations/availability', createAvailabilityRoute());
app.get('/reservations/calendar', createCalendarRoute());
app.get('/reservations', getReservationsRoute());

export async function startServer(tableRepository = getTableRepository()) {
  console.log(`Starting server in ${process.env.NODE_ENV} mode on ${host}`);
  const initializationService = new TableInitializationService(tableRepository);
  console.log(`Initializing tables with configuration: ${JSON.stringify(configuration.tables)}`);
  try {
    await initializationService.initializeTables(configuration.tables);
  } finally {
    if (tableRepository instanceof DatabaseTableRepository) {
      await tableRepository.disconnect();
    }
  }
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
  if (!app.server) return;
  app.server.close(function () {
    console.log('HTTP server closed');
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