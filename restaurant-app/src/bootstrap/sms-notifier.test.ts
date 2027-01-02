import {getSmsNotifier} from "./service-injection";
import {createLocalSmsNotifier} from "../auth/notifier/local.sms.notifier";
import {SmsDeliveryUnavailableError} from "../auth/auth.errors";

describe("SMS notifier selection", () => {
    const previous = {NODE_ENV: process.env.NODE_ENV, SEVEN_IO_API_KEY: process.env.SEVEN_IO_API_KEY};

    afterEach(() => {
        for (const [key, value] of Object.entries(previous)) {
            if (value === undefined) delete process.env[key];
            else process.env[key] = value;
        }
    });

    it("uses the local notifier outside production when no API key is set", async () => {
        process.env.NODE_ENV = "LOCAL";
        delete process.env.SEVEN_IO_API_KEY;
        const log = jest.spyOn(console, "log").mockImplementation(() => undefined);
        await expect(getSmsNotifier().sendSms("+491701234567", "Dein Code: 111111")).resolves.toBeUndefined();
        expect(log).toHaveBeenCalledWith("[local SMS] Dein Code: 111111");
    });

    it("reports SMS as unavailable in production without an API key", () => {
        process.env.NODE_ENV = "PROD";
        delete process.env.SEVEN_IO_API_KEY;
        expect(() => getSmsNotifier()).toThrow(SmsDeliveryUnavailableError);
    });

    it("logs local messages without the recipient", async () => {
        const log = jest.fn();
        await createLocalSmsNotifier(log).sendSms("+491701234567", "Dein Code: 222222");
        expect(log).toHaveBeenCalledWith("[local SMS] Dein Code: 222222");
    });
});
