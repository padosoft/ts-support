/**
 * A new random identifier: a UUID, or four random numbers where browsers offer
 * no `randomUUID`, as on pages that are not secure.
 */
export const randomId = (): string =>
	crypto.randomUUID?.() ?? crypto.getRandomValues(new Uint32Array(4)).join("-");
