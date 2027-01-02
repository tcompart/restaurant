const mockInitializeTables = jest.fn();
const mockListen = jest.fn();

jest.mock("./table/table.initialization.service", () => ({
    __esModule: true,
    default: jest.fn().mockImplementation(() => ({initializeTables: mockInitializeTables}))
}));

jest.mock("express", () => () => ({
    disable: jest.fn(),
    use: jest.fn(),
    get: jest.fn(),
    post: jest.fn(),
    patch: jest.fn(),
    delete: jest.fn(),
    listen: mockListen
}));

describe("server startup", () => {
    beforeEach(() => {
        jest.resetModules();
        mockInitializeTables.mockReset();
        mockListen.mockReset();
    });

    afterEach(() => {
        jest.restoreAllMocks();
    });

    test("does not listen until initialization completes", async () => {
        let complete!: () => void;
        mockInitializeTables.mockReturnValue(new Promise<void>(resolve => { complete = resolve; }));
        const server = {once: jest.fn(), off: jest.fn(), close: jest.fn()};
        mockListen.mockImplementation((_port, callback) => {
            queueMicrotask(callback);
            return server;
        });

        const {startServer} = require("./app");
        const serverReady = startServer();
        expect(mockListen).not.toHaveBeenCalled();
        complete();
        await serverReady;
        expect(mockListen).toHaveBeenCalledTimes(1);
    });

    test("propagates initialization errors without listening", async () => {
        const failure = new Error("initialization failed");
        mockInitializeTables.mockRejectedValue(failure);
        const {startServer} = require("./app");
        await expect(startServer()).rejects.toBe(failure);
        expect(mockListen).not.toHaveBeenCalled();
    });
});
