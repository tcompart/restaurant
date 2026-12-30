/**
 * Every stream type of the central event store. A stream holds the events of exactly one object
 * (one table, later one zone or layout) and may only be opened by its creation event.
 */
export const STREAM_TYPES = {
    TABLE: {label: "Table", openingEvent: "TABLE_CREATED"},
} as const satisfies Record<string, { label: string; openingEvent: string }>;

export type StreamType = keyof typeof STREAM_TYPES;

export function isStreamType(value: unknown): value is StreamType {
    return typeof value === "string" && Object.hasOwn(STREAM_TYPES, value);
}

/**
 * A fact that already happened (past tense), recorded in the stream identified by streamType and streamId.
 * The version numbers the events of one stream gaplessly, starting with 1; the position numbers all events
 * of the store gaplessly in commit order. Both are assigned by the store when appending.
 */
export type DomainEvent<S extends StreamType = StreamType, T extends string = string, P = unknown> = {
    streamType: S;
    streamId: string;
    eventType: T;
    version?: number;
    position?: number;
    createdAt: Date;
    createdBy: string;
    occurredAt: Date;
    reason?: string;
    payload: P;
};
