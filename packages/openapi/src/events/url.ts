// The URL form that both languages sign. Both cases are listed, not flagged: the
// `i` and `u` flags together also take "\u017F" for "s" and "\u212A" for "k".

const URL_FORM =
	/^([Hh][Tt][Tt][Pp][Ss]?):\/\/(\[[0-9A-Fa-f:.]+\]|[A-Za-z0-9._-]+)(?::([0-9]{1,5}))?((?:\/(?:[A-Za-z0-9\-._~!$&'()*+,;=:@/]|%[0-9A-Fa-f]{2})*)?)((?:\?(?:[A-Za-z0-9\-._~!$&'()*+,;=:@/?]|%[0-9A-Fa-f]{2})*)?)$/u;
const IPV4 =
	/^(?:(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.){3}(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)$/u;
const NUMBER = /^(?:0x[0-9a-f]*|[0-9]+)$/u;
const MAX_LENGTH = 2048;

/**
 * Writes a webhook URL in the form that is sent and signed: scheme and host in
 * lower case, no default port, `/` for an empty path, the query as written.
 *
 * It only checks the form. It does not say where a host name leads.
 *
 * @param url - A plain `https` URL, without user info or fragment.
 * @param options - `allowHttp` also accepts `http` and `localhost`, for development.
 * @returns The URL, or `undefined` when it cannot be used.
 */
export const canonicalWebhookUrl = (
	url: string,
	{ allowHttp = false }: { readonly allowHttp?: boolean } = {},
): string | undefined => {
	const match = url.length <= MAX_LENGTH ? URL_FORM.exec(url) : null;
	if (!match) {
		return undefined;
	}
	const [, rawScheme = "", rawHost = "", port, path, query] = match;
	const scheme = rawScheme.toLowerCase();
	const host = rawHost.toLowerCase();
	const defaultPort = scheme === "https" ? 443 : 80;
	const number = port ? Number(port) : defaultPort;

	if (number < 1 || number > 65_535 || (scheme !== "https" && !allowHttp)) {
		return undefined;
	}
	if (!host.startsWith("[")) {
		const labels = host.split(".");
		const last = labels.at(-1) ?? "";
		// "2130706433", "0x7f.1" and "0177.0.0.1" are all 127.0.0.1 to some resolvers.
		if (
			host.length > 253 ||
			labels.includes("") ||
			(NUMBER.test(last) && !IPV4.test(host)) ||
			(last === "localhost" && !allowHttp)
		) {
			return undefined;
		}
	}
	const canonical = `${scheme}://${host}${number === defaultPort ? "" : `:${number}`}${path || "/"}${query === "?" ? "" : query}`;

	try {
		// What `fetch` sends can differ, for example `'` in a query. Sign what is sent.
		return new URL(canonical).href;
	} catch {
		return undefined;
	}
};
