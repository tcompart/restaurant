import {createMailerSendNotifier} from "./mailsender.notifier";

describe("MailerSend notifier", () => {
    const config = {apiToken: "test-api-token", fromEmail: "sender@example.com", fromName: "Restaurant"};
    const message = {
        toEmail: "guest@example.com",
        subject: "Bestätigung",
        text: "Text",
        html: "<p>Text</p>"
    };

    afterEach(() => jest.restoreAllMocks());

    it("sends a verification email using the configured sender", async () => {
        const fetchMock = jest.spyOn(globalThis, "fetch").mockResolvedValue(new Response(null, {status: 202}));
        await createMailerSendNotifier(config).sendVerificationEmail(message);

        expect(fetchMock).toHaveBeenCalledTimes(1);
        const [url, options] = fetchMock.mock.calls[0]!;
        expect(url).toBe("https://api.mailersend.com/v1/email");
        expect(options?.headers).toMatchObject({
            Authorization: "Bearer test-api-token",
            "Content-Type": "application/json"
        });
        expect(JSON.parse(String(options?.body))).toMatchObject({
            from: {email: config.fromEmail, name: config.fromName},
            to: [{email: message.toEmail}],
            subject: message.subject,
            text: message.text,
            html: message.html
        });
    });

    it("rejects unsuccessful provider responses", async () => {
        jest.spyOn(globalThis, "fetch").mockResolvedValue(new Response(null, {status: 401}));
        await expect(createMailerSendNotifier(config).sendVerificationEmail(message))
            .rejects.toThrow("MailerSend HTTP error 401");
    });
});
