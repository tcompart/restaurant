import {createSevenIoSmsNotifier} from "./seven.sms.notifier";

describe("seven.io SMS notifier", () => {
    const originalFetch = global.fetch;

    afterEach(() => {
        global.fetch = originalFetch;
    });

    function mockFetch(response: Partial<Response> & {json?: () => Promise<unknown>}): jest.Mock {
        const fetchMock = jest.fn().mockResolvedValue({ok: true, status: 200, json: async () => ({success: "100"}), ...response});
        global.fetch = fetchMock as unknown as typeof fetch;
        return fetchMock;
    }

    it("posts the message with the API key and without the leading plus", async () => {
        const fetchMock = mockFetch({});
        await createSevenIoSmsNotifier({apiKey: "key", sender: "Restaurant"}).sendSms("+491701234567", "Dein Code: 123456");

        expect(fetchMock).toHaveBeenCalledTimes(1);
        const [url, init] = fetchMock.mock.calls[0]!;
        expect(url).toBe("https://gateway.seven.io/api/sms");
        expect(init.method).toBe("POST");
        expect(init.headers["X-Api-Key"]).toBe("key");
        expect(JSON.parse(init.body)).toEqual({to: "491701234567", text: "Dein Code: 123456", from: "Restaurant"});
    });

    it("omits the sender when none is configured", async () => {
        const fetchMock = mockFetch({json: async () => ({messages: [{success: true}]})});
        await createSevenIoSmsNotifier({apiKey: "key"}).sendSms("+491701234567", "text");
        expect(JSON.parse(fetchMock.mock.calls[0]![1].body)).toEqual({to: "491701234567", text: "text"});
    });

    it("fails on HTTP errors", async () => {
        mockFetch({ok: false, status: 401});
        await expect(createSevenIoSmsNotifier({apiKey: "bad"}).sendSms("+491701234567", "text"))
            .rejects.toThrow("seven.io HTTP error: 401");
    });

    it("fails when seven.io rejects the message", async () => {
        mockFetch({json: async () => ({success: "201", messages: [{success: false, error_text: "not enough balance"}]})});
        await expect(createSevenIoSmsNotifier({apiKey: "key"}).sendSms("+491701234567", "text"))
            .rejects.toThrow("seven.io delivery rejected: not enough balance");
    });
});
