import { lookup } from "node:dns";
import { request as httpsRequest } from "node:https";
import { BlockList, isIP, type LookupFunction } from "node:net";

// From the IANA special-purpose registries, plus the platform address of Azure.
const refused = new BlockList();
for (const block of [
	"0.0.0.0/8 10.0.0.0/8 100.64.0.0/10 127.0.0.0/8 169.254.0.0/16",
	"172.16.0.0/12 192.0.0.0/24 192.0.2.0/24 192.31.196.0/24",
	"192.52.193.0/24 192.88.99.0/24 192.168.0.0/16 192.175.48.0/24",
	"198.18.0.0/15 198.51.100.0/24 203.0.113.0/24 224.0.0.0/4 240.0.0.0/4",
	"168.63.129.16/32 2001::/23 2001:db8::/32 2002::/16",
	"2620:4f:8000::/48 3fff::/20",
].flatMap((line) => line.split(" "))) {
	const [address = "", bits] = block.split("/");
	refused.addSubnet(
		address,
		Number(bits),
		isIP(address) === 6 ? "ipv6" : "ipv4",
	);
}
// Every other IPv6 address that is public is in this block.
const globalV6 = new BlockList();
globalV6.addSubnet("2000::", 3, "ipv6");

export const isPublicAddress = (address: string): boolean =>
	isIP(address) === 4
		? !refused.check(address)
		: globalV6.check(address, "ipv6") && !refused.check(address, "ipv6");

// The connection asks this, so the address checked is the address used.
const publicLookup: LookupFunction = (hostname, options, callback) => {
	lookup(hostname, { ...options, all: true }, (error, found) => {
		const [first] = error ? [] : found;
		if (!first || !found.every(({ address }) => isPublicAddress(address))) {
			callback(error ?? new Error("The address is not public."), "", 4);
		} else if (options.all) {
			callback(null, found);
		} else {
			callback(null, first.address, first.family);
		}
	});
};

/** A `fetch` for sending: public addresses only, and no redirect followed. */
export const publicFetch = async (request: Request): Promise<Response> => {
	const body = new Uint8Array(await request.arrayBuffer());

	return await new Promise((resolve, reject) => {
		const sent = httpsRequest(
			request.url,
			{
				agent: false,
				headers: Object.fromEntries(request.headers),
				lookup: publicLookup,
				method: request.method,
				signal: request.signal,
			},
			(answer) => {
				const { statusCode = 502 } = answer;
				const retryAfter = answer.headers["retry-after"];
				// The body is not needed, and could be endless.
				answer.destroy();
				resolve(
					new Response(null, {
						headers: retryAfter ? { "retry-after": retryAfter } : {},
						status: statusCode >= 200 && statusCode <= 599 ? statusCode : 502,
					}),
				);
			},
		);
		sent.on("error", reject);
		sent.end(body);
	});
};

// An address written as numbers is connected to without any lookup.
export const checkNodeTarget = (url: URL): boolean =>
	!url.hostname.startsWith("[") && isIP(url.hostname) === 0;
