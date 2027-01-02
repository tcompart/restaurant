import {InvalidAuthRequestError} from "./auth.errors";
import {normalizePhoneNumber} from "./phone";

describe("normalizePhoneNumber", () => {
    it.each([
        ["0170 1234567", "+491701234567"],
        ["+49 170 1234567", "+491701234567"],
        ["+49 (170) 123-45 67", "+491701234567"],
        ["0049 170 1234567", "+491701234567"],
        ["  +491701234567  ", "+491701234567"]
    ])("normalizes %s to %s", (input, expected) => {
        expect(normalizePhoneNumber(input)).toBe(expected);
    });

    it.each([["+15551234567"], ["+1 (555) 123-4567"], ["12"], ["not a phone"], [""], [undefined], [42]])(
        "rejects %p",
        input => {
            expect(() => normalizePhoneNumber(input)).toThrow(InvalidAuthRequestError);
        }
    );
});
