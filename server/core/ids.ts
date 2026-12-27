/**
 * Ids are opaque strings in the contract; this server makes them UUIDs. A path parameter that is not one cannot name
 * anything, so routes answer `not_found` for it without asking the old hosted database (which would refuse the cast).
 */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const isUuid = (value: string): boolean => UUID.test(value);
