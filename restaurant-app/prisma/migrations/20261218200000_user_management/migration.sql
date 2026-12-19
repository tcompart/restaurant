BEGIN;

-- Roles (passwords are set at deployment, not in the migration)
DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'auth_service') THEN
    CREATE ROLE auth_service LOGIN;
  END IF;
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'reservation_service') THEN
    CREATE ROLE reservation_service LOGIN;
  END IF;
END $$;

-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "auth";

-- CreateEnum
CREATE TYPE "auth"."UserRole" AS ENUM ('USER', 'STAFF', 'ADMIN');

-- CreateEnum
CREATE TYPE "auth"."VerificationsMode" AS ENUM ('EMAIL_VERIFY', 'PHONE_VERIFY', 'PASSWORD_RESET');

-- AlterTable
-- Offline migration: existing reservations cannot be associated with an auth user.
-- Dependent reservation tasks and table assignments are deleted by cascade.
DELETE FROM "public"."Reservation";
ALTER TABLE "public"."Reservation"
DROP COLUMN "email",
DROP COLUMN "name",
ADD COLUMN "userId" TEXT NOT NULL;

-- CreateTable
CREATE TABLE "auth"."User" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "emailEnc" TEXT NOT NULL,
    "emailHash" TEXT NOT NULL,
    "is_email_verified" BOOLEAN NOT NULL DEFAULT false,
    "phoneEnc" TEXT NOT NULL,
    "phoneHash" TEXT NOT NULL,
    "is_phone_verified" BOOLEAN NOT NULL DEFAULT false,
    "role" "auth"."UserRole" NOT NULL DEFAULT 'USER',
    "passwordHash" TEXT NOT NULL,
    "totpSecret" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "is_verified" BOOLEAN NOT NULL DEFAULT false,
    "is_2fa_enabled" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "User_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "auth"."VerificationToken" (
    "id" TEXT NOT NULL,
    "token" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "type" "auth"."VerificationsMode" NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "VerificationToken_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "auth"."AuthBackupCode" (
    "id" TEXT NOT NULL,
    "code_hash" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "used" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AuthBackupCode_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "User_emailHash_key" ON "auth"."User"("emailHash");
CREATE UNIQUE INDEX "User_phoneHash_key" ON "auth"."User"("phoneHash");
CREATE UNIQUE INDEX "User_passwordHash_key" ON "auth"."User"("passwordHash");
CREATE UNIQUE INDEX "VerificationToken_token_key" ON "auth"."VerificationToken"("token");
CREATE UNIQUE INDEX "AuthBackupCode_code_hash_key" ON "auth"."AuthBackupCode"("code_hash");

ALTER TABLE "auth"."VerificationToken" ADD CONSTRAINT "VerificationToken_userId_fkey" FOREIGN KEY ("userId") REFERENCES "auth"."User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "auth"."AuthBackupCode" ADD CONSTRAINT "AuthBackupCode_userId_fkey" FOREIGN KEY ("userId") REFERENCES "auth"."User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "public"."Reservation" ADD CONSTRAINT "Reservation_userId_fkey" FOREIGN KEY ("userId") REFERENCES "auth"."User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

REVOKE ALL ON SCHEMA "auth" FROM PUBLIC;
GRANT USAGE ON SCHEMA "auth" TO auth_service;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA "auth" TO auth_service;
ALTER DEFAULT PRIVILEGES IN SCHEMA "auth" GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO auth_service;

-- reservation_service gets no privilege on schema auth; FK checks run with the table owner's rights

REVOKE ALL ON SCHEMA "public" FROM PUBLIC;
GRANT USAGE ON SCHEMA "public" TO reservation_service;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA "public" TO reservation_service;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA "public" TO reservation_service;
ALTER DEFAULT PRIVILEGES IN SCHEMA "public" GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO reservation_service;
ALTER DEFAULT PRIVILEGES IN SCHEMA "public" GRANT USAGE, SELECT ON SEQUENCES TO reservation_service;

COMMIT;
