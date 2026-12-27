import {assertPlacementsFit, effectiveSize, overlaps, resultingPlacements, TableFootprint} from "./layout.geometry";
import {Rotation, TablePlacement} from "./layout";
import {BadRequest} from "../error/errorHandling";

const placement = (tableId: string, zoneId: string, x: number, y: number, rotation: Rotation = 0): TablePlacement =>
    ({tableId, zoneId, x, y, rotation});

const tables = new Map([
    ["square", {width: 80, depth: 80}],
    ["rect", {width: 120, depth: 80}],
    ["other", {width: 80, depth: 80}]
]);
const zones = new Map([
    ["zone-a", {width: 800, depth: 600}],
    ["zone-b", {width: 500, depth: 400}]
]);

describe("layout geometry", () => {
    describe("effectiveSize", () => {
        test.each<Rotation>([0, 180])("keeps width and depth at rotation %p", rotation => {
            expect(effectiveSize({width: 120, depth: 80}, rotation)).toEqual({width: 120, depth: 80});
        });

        test.each<Rotation>([90, 270])("swaps width and depth at rotation %p", rotation => {
            expect(effectiveSize({width: 120, depth: 80}, rotation)).toEqual({width: 80, depth: 120});
        });
    });

    describe("resultingPlacements", () => {
        test("applies placements, moves and removals to the current state", () => {
            const current = [placement("a", "zone-a", 0, 0), placement("b", "zone-a", 200, 0)];

            expect(resultingPlacements(current, [
                {tableId: "a", placement: null},
                {tableId: "b", placement: {zoneId: "zone-b", x: 10, y: 20, rotation: 90}},
                {tableId: "c", placement: {zoneId: "zone-a", x: 0, y: 0, rotation: 0}}
            ])).toEqual([
                placement("b", "zone-b", 10, 20, 90),
                placement("c", "zone-a", 0, 0)
            ]);
        });

        test("ignores removing a table that is not placed", () => {
            expect(resultingPlacements([], [{tableId: "a", placement: null}])).toEqual([]);
        });
    });

    describe("overlaps", () => {
        const box = (x: number, y: number): TableFootprint => ({tableId: "t", zoneId: "z", x, y, width: 80, depth: 80});

        test("detects strict overlap", () => {
            expect(overlaps(box(0, 0), box(79, 0))).toBe(true);
            expect(overlaps(box(0, 0), box(0, 79))).toBe(true);
        });

        test("allows touching edges", () => {
            expect(overlaps(box(0, 0), box(80, 0))).toBe(false);
            expect(overlaps(box(0, 0), box(0, 80))).toBe(false);
        });
    });

    describe("assertPlacementsFit", () => {
        test("allows a table exactly on the right and bottom edge", () => {
            expect(() => assertPlacementsFit([placement("square", "zone-a", 720, 520)], tables, zones)).not.toThrow();
        });

        test.each([
            ["right edge", 721, 0],
            ["bottom edge", 0, 521]
        ])("rejects a table exceeding the %s", (_label, x, y) => {
            expect(() => assertPlacementsFit([placement("square", "zone-a", x, y)], tables, zones))
                .toThrow(new BadRequest("Table square does not fit inside zone zone-a", "400"));
        });

        test("uses the rotated size: 120x80 rotated 90 fits where 120 would not, and overflows where 80 fit", () => {
            const narrow = new Map([["zone-n", {width: 100, depth: 600}]]);
            const shallow = new Map([["zone-s", {width: 800, depth: 100}]]);

            expect(() => assertPlacementsFit([placement("rect", "zone-n", 0, 0, 90)], tables, narrow)).not.toThrow();
            expect(() => assertPlacementsFit([placement("rect", "zone-n", 0, 0, 270)], tables, narrow)).not.toThrow();
            expect(() => assertPlacementsFit([placement("rect", "zone-n", 0, 0, 0)], tables, narrow))
                .toThrow("Table rect does not fit inside zone zone-n");
            expect(() => assertPlacementsFit([placement("rect", "zone-s", 0, 0, 0)], tables, shallow)).not.toThrow();
            expect(() => assertPlacementsFit([placement("rect", "zone-s", 0, 0, 90)], tables, shallow))
                .toThrow("Table rect does not fit inside zone zone-s");
        });

        test("rejects overlapping tables in the same zone", () => {
            expect(() => assertPlacementsFit([
                placement("square", "zone-a", 0, 0),
                placement("other", "zone-a", 40, 40)
            ], tables, zones)).toThrow(new BadRequest("Table square overlaps table other in zone zone-a", "400"));
        });

        test("allows tables touching edge to edge horizontally and vertically", () => {
            expect(() => assertPlacementsFit([
                placement("square", "zone-a", 0, 0),
                placement("other", "zone-a", 80, 0)
            ], tables, zones)).not.toThrow();
            expect(() => assertPlacementsFit([
                placement("square", "zone-a", 0, 0),
                placement("other", "zone-a", 0, 80)
            ], tables, zones)).not.toThrow();
        });

        test("allows tables at the same coordinates in different zones", () => {
            expect(() => assertPlacementsFit([
                placement("square", "zone-a", 0, 0),
                placement("other", "zone-b", 0, 0)
            ], tables, zones)).not.toThrow();
        });

        test("rejects placements whose table or zone is unknown", () => {
            expect(() => assertPlacementsFit([placement("ghost", "zone-a", 0, 0)], tables, zones))
                .toThrow("Table ghost not found");
            expect(() => assertPlacementsFit([placement("square", "ghost-zone", 0, 0)], tables, zones))
                .toThrow("Zone ghost-zone not found");
        });
    });
});
