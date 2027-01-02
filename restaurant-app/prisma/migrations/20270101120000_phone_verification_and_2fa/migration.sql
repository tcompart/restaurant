-- Phone verification and optional two-factor authentication.
-- The new enum values are not used in this migration, so they can be added within the same transaction.
ALTER TYPE "auth"."VerificationsMode" ADD VALUE IF NOT EXISTS 'LOGIN_2FA';
ALTER TYPE "auth"."VerificationsMode" ADD VALUE IF NOT EXISTS 'PASSWORD_RESET_2FA';

ALTER TABLE "auth"."VerificationToken"
ADD COLUMN "attempts" INTEGER NOT NULL DEFAULT 0;

-- Two-factor authentication is derived from the confirmed TOTP secret and the verified phone number.
ALTER TABLE "auth"."User"
ADD COLUMN "totpPendingSecret" TEXT,
DROP COLUMN "is_2fa_enabled";

-- SMS rate limiting: records every SMS sent to a user, independent of the stored code.
CREATE TABLE "auth"."SmsSend" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "purpose" "auth"."VerificationsMode" NOT NULL,
    "sentAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SmsSend_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "SmsSend_userId_sentAt_idx" ON "auth"."SmsSend"("userId", "sentAt");

ALTER TABLE "auth"."SmsSend" ADD CONSTRAINT "SmsSend_userId_fkey" FOREIGN KEY ("userId") REFERENCES "auth"."User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
