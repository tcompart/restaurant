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
import {createZoneRoute, getZonesRoute, updateZoneRoute} from "./zone/zone.routes";
import {getFloorPlanRoute} from "./floorPlan/floorPlan.routes";
import {
  createLayoutRoute,
  getLayoutByIdRoute,
  getLayoutsRoute,
  updateLayoutRoute,
  updatePlacementsRoute
} from "./layout/layout.routes";
import {completeReservationTaskRoute, getReservationTasksRoute} from "./reservationTask/reservation.task.routes";
import {
  completeRegistrationRoute,
  listUsersRoute,
  loginRoute,
  promoteInitialAdminRoute,
  registerInitialAdminRoute,
  registerRoute,
  updateUserRolesRoute,
  verifyTokenRoute
} from "./auth/auth.routes";
import {bootstrapAdminSetup} from "./auth/admin.setup";
import TableInitializationService from "./table/table.initialization.service";
require('node:events').EventEmitter.defaultMaxListeners = 15;

const express = require('express')
const bodyParser = require('body-parser')

import os from "node:os";
import {
  closeDatabaseConnections,
  getAdminSetupPageUrl,
  getAdminSetupStore,
  getAuthRepository,
  getConfiguration,
  getTableEventStore
} from "./bootstrap/service-injection";
import {getPort, isProduction} from "./bootstrap/environment";
import {frontendCors} from "./http/frontend-cors";
import {authenticate} from "./auth/authenticate";
import {requireRole} from "./auth/requireRole";

const app = express()
app.disable("x-powered-by");
app.use(frontendCors);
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
      new Link("urn:register", host + "/auth/register"),
      new Link("urn:completeRegistration", host + "/auth/verify"),
      new Link("urn:login", host + "/auth/login"),
      new Link("urn:verifyToken", host + "/auth/verify"),
      new Link("urn:addReservation", host + "/reservations"),
      new Link("urn:reservations", host + "/reservations"),
      new Link("urn:reservationAvailability", host + "/reservations/availability"),
      new Link("urn:reservationCalendar", host + "/reservations/calendar"),
      new Link("urn:reservation", host + "/reservations/{id}"),
      new Link("urn:changeReservationStatus", host + "/reservations/{id}/status"),
      new Link("urn:tables", host + "/tables"),
      new Link("urn:changeTableStatus", host + "/tables/{tableId}/status"),
      new Link("urn:zones", host + "/zones"),
      new Link("urn:updateZone", host + "/zones/{zoneId}"),
      new Link("urn:layouts", host + "/layouts"),
      new Link("urn:layout", host + "/layouts/{layoutId}"),
      new Link("urn:updateLayoutPlacements", host + "/layouts/{layoutId}/placements"),
      new Link("urn:floorPlan", host + "/floorplan"),
      new Link("urn:reservationTasks", host + "/tables/tasks"),
      new Link("urn:completeReservationTask", host + "/tables/tasks/{taskId}/complete")
  ]));
})

app.post('/auth/register', registerRoute());
app.post('/auth/verify', completeRegistrationRoute());
app.post('/auth/login', loginRoute());
app.get('/auth/verify', verifyTokenRoute());
app.post('/auth/admin/setup/register', registerInitialAdminRoute());
app.post('/auth/admin/setup/promote', promoteInitialAdminRoute());
app.get('/admin/users', authenticate(), requireRole('ADMIN'), listUsersRoute());
app.patch('/admin/users/:id/roles', authenticate(), requireRole('ADMIN'), updateUserRolesRoute());

app.post('/reservations', authenticate(), createReservationRoute());
app.get('/reservations/availability', createAvailabilityRoute());
app.get('/reservations/calendar', createCalendarRoute());
app.get('/reservations', authenticate(), getReservationsRoute());
app.get('/reservations/:id', authenticate(), getReservationRoute());
app.patch('/reservations/:id/status', authenticate(), requireRole('STAFF', 'ADMIN'), changeReservationStatusRoute());
app.get('/tables', authenticate(), requireRole('STAFF', 'ADMIN'), getTablesRoute());
app.patch('/tables/:tableId/status', authenticate(), requireRole('STAFF', 'ADMIN'), changeTableStatusRoute());
app.get('/zones', authenticate(), requireRole('STAFF', 'ADMIN'), getZonesRoute());
app.post('/zones', authenticate(), requireRole('STAFF', 'ADMIN'), createZoneRoute());
app.patch('/zones/:zoneId', authenticate(), requireRole('STAFF', 'ADMIN'), updateZoneRoute());

app.get('/layouts', authenticate(), requireRole('STAFF', 'ADMIN'), getLayoutsRoute());
app.get('/layouts/:layoutId', authenticate(), requireRole('STAFF', 'ADMIN'), getLayoutByIdRoute());
app.post('/layouts', authenticate(), requireRole('STAFF', 'ADMIN'), createLayoutRoute());
app.patch('/layouts/:layoutId', authenticate(), requireRole('STAFF', 'ADMIN'), updateLayoutRoute());
app.patch('/layouts/:layoutId/placements', authenticate(), requireRole('STAFF', 'ADMIN'), updatePlacementsRoute());

app.get('/floorplan', getFloorPlanRoute());
app.get('/tables/tasks', authenticate(), requireRole('STAFF', 'ADMIN'), getReservationTasksRoute());
app.patch('/tables/tasks/:taskId/complete', authenticate(), requireRole('STAFF', 'ADMIN'), completeReservationTaskRoute());

export async function startServer(
  tableEvents = getTableEventStore(),
  authRepository = getAuthRepository(),
  adminSetup = getAdminSetupStore()
) {
  const initializationService = new TableInitializationService(tableEvents);
  await initializationService.initializeTables(getConfiguration().tables);
  await bootstrapAdminSetup(authRepository, adminSetup, getAdminSetupPageUrl());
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