import {getVerificationDelivery} from "./service-injection";
import {VerificationDeliveryUnavailableError} from "../auth/auth.errors";

describe("verification delivery configuration", () => {
    const originalEnv = process.env;

    beforeEach(() => {
        process.env = {
            ...originalEnv,
            NODE_ENV: "LOCAL",
            EMAIL_PROVIDER: "mailersend",
            MAILERSEND_API_TOKEN: "test-token",
            VERIFICATION_PAGE_URL: "http://localhost:3000/verifizierung/"
        };
    });

    afterEach(() => { process.env = originalEnv; });

    it("accepts a local frontend URL", () => {
        expect(getVerificationDelivery().pageUrl).toBe("http://localhost:3000/verifizierung/");
    });

    it("uses Mailpit locally without an API token or sender configuration", () => {
        delete process.env.EMAIL_PROVIDER;
        delete process.env.MAILERSEND_API_TOKEN;
        delete process.env.VERIFICATION_PAGE_URL;
        expect(getVerificationDelivery().pageUrl).toBe("http://localhost:3000/verifizierung/");
    });

    it("rejects unknown email providers", () => {
        process.env.EMAIL_PROVIDER = "unknown";
        expect(() => getVerificationDelivery()).toThrow("Unknown EMAIL_PROVIDER");
    });

    it("rejects missing configuration", () => {
        delete process.env.MAILERSEND_API_TOKEN;
        expect(() => getVerificationDelivery()).toThrow(VerificationDeliveryUnavailableError);
    });

    it("requires an explicit frontend URL for MailerSend outside production", () => {
        delete process.env.VERIFICATION_PAGE_URL;
        expect(() => getVerificationDelivery()).toThrow(VerificationDeliveryUnavailableError);
    });

    it("uses the production verification URL even if local settings are present", () => {
        process.env.NODE_ENV = "PROD";
        process.env.EMAIL_PROVIDER = "mailpit";
        expect(getVerificationDelivery().pageUrl).toBe("https://app.nicoco.de/verifizierung/");
    });

    it("requires the MailerSend API token in production", () => {
        process.env.NODE_ENV = "PROD";
        delete process.env.MAILERSEND_API_TOKEN;
        expect(() => getVerificationDelivery()).toThrow(VerificationDeliveryUnavailableError);
    });

    it.each([
        "not-a-url",
        "http://example.com/verifizierung/",
        "https://example.com/#token=old",
        "https://user:password@example.com/",
        "ftp://example.com/"
    ])(
        "rejects an unsafe or invalid URL: %s", url => {
            process.env.VERIFICATION_PAGE_URL = url;
            expect(() => getVerificationDelivery()).toThrow();
        }
    );

    it.each(["http://127.0.0.1:3000/", "http://[::1]:3000/", "https://example.com/"])(
        "accepts a safe verification URL: %s", url => {
            process.env.VERIFICATION_PAGE_URL = url;
            expect(getVerificationDelivery().pageUrl).toBe(url);
        }
    );
});
