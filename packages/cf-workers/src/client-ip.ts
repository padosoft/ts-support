const headersOf = (source: Request | Headers): Headers =>
	source instanceof Headers ? source : source.headers;

/**
 * The visitor's IP, from `CF-Connecting-IP` only: Cloudflare sets it, while a
 * client can send any other IP header. `null` when absent, as in local
 * development. Behind another CDN it is that CDN's address.
 */
export const clientIp = (source: Request | Headers): string | null =>
	headersOf(source).get("CF-Connecting-IP")?.trim() || null;

/**
 * Puts the visitor's IP into the custom header `name` of an outgoing request.
 * Whatever `headers` already holds under that name is removed first.
 */
export const forwardClientIp = (
	headers: Headers,
	name: string,
	incoming: Request | Headers,
): void => {
	const ip = clientIp(incoming);
	headers.delete(name);
	if (ip) headers.set(name, ip);
};
