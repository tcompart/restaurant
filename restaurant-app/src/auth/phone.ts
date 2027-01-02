import {parsePhoneNumberFromString} from "libphonenumber-js";
import {InvalidAuthRequestError} from "./auth.errors";

export const DEFAULT_PHONE_COUNTRY = "DE";

// removes whitespace and validates the phone number, returning it in E.164 format
export function normalizePhoneNumber(raw: unknown): string {
    const parsed = typeof raw === "string"
        ? parsePhoneNumberFromString(raw.trim(), DEFAULT_PHONE_COUNTRY)
        : undefined;
    if (!parsed?.isValid()) {
        throw new InvalidAuthRequestError("A valid phone number is required.");
    }
    return parsed.number;
}