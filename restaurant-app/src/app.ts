import {Link, ResponseBody} from "./http/response";
import "./configuration/local.env";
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
import {
  completeRegistrationRoute,
  confirmPasswordResetRoute,
  listUsersRoute,
  loginRoute,
  promoteInitialAdminRoute,
  registerInitialAdminRoute,
  registerRoute,
  requestPasswordResetRoute,
  updateUserRolesRoute,
  verifyTokenRoute,
  requestPhoneVerificationRoute,
  confirmPhoneVerificationRoute,
  twoFactorStatusRoute,
  startTotpSetupRoute,
  confirmTotpSetupRoute,
  requestTwoFactorSmsCodeRoute,
  disableTwoFactorRoute,
  regenerateBackupCodesRoute,
  requestLoginSmsCodeRoute,
  completeLoginTwoFactorRoute,
  requestPasswordResetSmsCodeRoute,
  resetPasswordWithTwoFactorRoute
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
  getEventStore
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
      new Link("urn:requestPasswordReset", host + "/auth/password-reset"),
      new Link("urn:confirmPasswordReset", host + "/auth/password-reset/confirm"),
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

app.post('/auth/register', registerRoute());
app.post('/auth/verify', completeRegistrationRoute());
app.post('/auth/login', loginRoute());
app.get('/auth/verify', verifyTokenRoute());
app.post('/auth/password-reset', requestPasswordResetRoute());
app.post('/auth/password-reset/confirm', confirmPasswordResetRoute());
app.post('/auth/password-reset/2fa/sms', requestPasswordResetSmsCodeRoute());
app.post('/auth/password-reset/confirm/2fa', resetPasswordWithTwoFactorRoute());
app.post('/auth/login/2fa/sms', requestLoginSmsCodeRoute());
app.post('/auth/login/2fa', completeLoginTwoFactorRoute());
app.post('/auth/phone/verification', authenticate(), requestPhoneVerificationRoute());
app.post('/auth/phone/verification/confirm', authenticate(), confirmPhoneVerificationRoute());
app.get('/auth/2fa', authenticate(), twoFactorStatusRoute());
app.post('/auth/2fa/totp/setup', authenticate(), startTotpSetupRoute());
app.post('/auth/2fa/totp/confirm', authenticate(), confirmTotpSetupRoute());
app.post('/auth/2fa/sms/code', authenticate(), requestTwoFactorSmsCodeRoute());
app.delete('/auth/2fa', authenticate(), disableTwoFactorRoute());
app.post('/auth/2fa/backup-codes', authenticate(), regenerateBackupCodesRoute());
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
app.get('/tables/tasks', authenticate(), requireRole('STAFF', 'ADMIN'), getReservationTasksRoute());
app.patch('/tables/tasks/:taskId/complete', authenticate(), requireRole('STAFF', 'ADMIN'), completeReservationTaskRoute());

export async function startServer(
  tableEvents = getEventStore(),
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