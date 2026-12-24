const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Backend ids are UUIDs: anything else in the URL is "not found" without a request. */
export const isUuid = (value: string) => UUID.test(value);
