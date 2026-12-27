import {mkdtempSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {loadTables} from "./configuration";

describe("table configuration", () => {
    let directory: string;
    let path: string;

    const tableTypes = [
        {name: "Rundtisch", shape: "round", minCapacity: 1, maxCapacity: 8, quantity: 1, communityTable: false},
        {name: "Zweiertisch", shape: "square", minCapacity: 1, maxCapacity: 2, quantity: 2, communityTable: false},
        {name: "Gemeinschaftstisch", shape: "oval", minCapacity: 1, maxCapacity: 12, quantity: 1, communityTable: true}
    ];

    beforeEach(() => {
        directory = mkdtempSync(join(tmpdir(), "restaurant-tables-"));
        path = join(directory, "tables.json");
    });

    afterEach(() => {
        rmSync(directory, {recursive: true, force: true});
    });

    test("expands configured quotas into tables with their properties", () => {
        writeFileSync(path, JSON.stringify({tableTypes}));

        const tables = loadTables(path);

        expect(tables.map(table => [table.name, table.shape, table.minCapacity, table.maxCapacity, table.isCommunityTable]))
            .toEqual([
                ["Rundtisch", "round", 1, 8, false],
                ["Zweiertisch", "square", 1, 2, false],
                ["Zweiertisch", "square", 1, 2, false],
                ["Gemeinschaftstisch", "oval", 1, 12, true]
            ]);
    });

    test("accepts explicit dimensions and applies shape defaults to legacy entries", () => {
        writeFileSync(path, JSON.stringify({tableTypes: [
            {...tableTypes[0], width: 140, depth: 140, height: 72},
            tableTypes[1],
            {...tableTypes[1], shape: "rectangle"},
            {...tableTypes[1], shape: "unspecified"}
        ]}));
        expect(loadTables(path).map(({width, depth, height}) => [width, depth, height])).toEqual([
            [140, 140, 72], [80, 80, 75], [80, 80, 75], [120, 80, 75], [120, 80, 75], [80, 80, 75], [80, 80, 75]
        ]);
    });

    test.each([
        ["missing table types", {}],
        ["empty table types", {tableTypes: []}],
        ["zero minimum", {tableTypes: [{...tableTypes[0], minCapacity: 0}]}],
        ["minimum larger than maximum", {tableTypes: [{...tableTypes[0], minCapacity: 9}]}],
        ["fractional capacity", {tableTypes: [{...tableTypes[0], maxCapacity: 8.5}]}],
        ["zero quantity", {tableTypes: [{...tableTypes[0], quantity: 0}]}],
        ["excessive quantity", {tableTypes: [{...tableTypes[0], quantity: 10001}]}],
        ["invalid shape", {tableTypes: [{...tableTypes[0], shape: ""}]}],
        ["invalid community flag", {tableTypes: [{...tableTypes[0], communityTable: "false"}]}],
        ["partial dimensions", {tableTypes: [{...tableTypes[0], width: 100}]}],
        ["non-positive dimension", {tableTypes: [{...tableTypes[0], width: 0, depth: 100, height: 75}]}],
        ["non-circular round table", {tableTypes: [{...tableTypes[0], width: 100, depth: 90, height: 75}]}]
    ])("rejects %s", (_description, configuration) => {
        writeFileSync(path, JSON.stringify(configuration));
        expect(() => loadTables(path)).toThrow("Invalid table configuration");
    });

    test("reports unreadable and malformed files", () => {
        expect(() => loadTables(path)).toThrow("Cannot read table configuration");
        writeFileSync(path, "{");
        expect(() => loadTables(path)).toThrow("Cannot read table configuration");
    });
});