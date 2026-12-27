/**
 * Classifies what `fetch` throws. React Native's polyfill throws
 * `TypeError("Network request failed")` and `AbortError`; expo/fetch throws a
 * plain `Error` named "Error" for everything, including aborts, with a message
 * starting "fetch failed:". Use these instead of checking names or classes.
 */

/** Start of an expo/fetch `FetchError` message, and all of an undici one. */
const FETCH_FAILED_PREFIX = "fetch failed";

/**
 * Messages of network `TypeError`s: React Native ("Network request failed"),
 * browsers ("Failed to fetch"), WebKit ("Load failed"). Not any `TypeError`: a
 * bug in the code is not a network condition.
 */
const NETWORK_TYPEERROR_PATTERN =
	/network request failed|failed to fetch|\bload failed\b/i;

/** How expo/fetch words a cancelled request inside its `FetchError`. */
const CANCELLATION_MESSAGE_PATTERN = /\baborted\b|\bcancell?ed\b/i;

/**
 * iOS `NSURLErrorNetworkConnectionLost` (-1005): a reused keep-alive socket was
 * already dead. expo/fetch keeps only Apple's message, in the device language,
 * so each alternative is a distinctive piece of it (en, it, de, es, fr, ja, ko,
 * zh). An unlisted language means no retry, never a wrong one.
 */
const CONNECTION_LOST_PATTERN = new RegExp(
	[
		"network connection was lost",
		"the connection was lost",
		"connessione.{0,20}persa",
		"verbindung wurde unterbrochen",
		"perdido la conexión",
		"perdió la conexión",
		"connexion.{0,20}perdue",
		"接続が(切れ|失われ)ました",
		"연결이 끊어졌",
		"连接已(中断|丢失)",
	].join("|"),
	"i",
);

const errorMessage = (e: unknown): string =>
	e instanceof Error && typeof e.message === "string" ? e.message : "";

const isFetchFailedShaped = (e: unknown): boolean =>
	errorMessage(e).toLowerCase().startsWith(FETCH_FAILED_PREFIX);

/**
 * The request was aborted: a timeout or the caller's `AbortController`. Never a
 * rejection by the server.
 */
export const isFetchCancellation = (e: unknown): boolean => {
	if (typeof e !== "object" || e === null) return false;
	if ("name" in e && (e.name === "AbortError" || e.name === "TimeoutError")) {
		return true;
	}
	return (
		isFetchFailedShaped(e) && CANCELLATION_MESSAGE_PATTERN.test(errorMessage(e))
	);
};

/**
 * DNS, connection, TLS or socket failure: no HTTP response arrived. Exclusive
 * with `isFetchCancellation`.
 */
export const isNetworkFailure = (e: unknown): boolean => {
	if (isFetchCancellation(e)) return false;
	if (isFetchFailedShaped(e)) return true;
	return e instanceof TypeError && NETWORK_TYPEERROR_PATTERN.test(e.message);
};

/**
 * The reused socket dropped before any response, so trying again cannot apply a
 * request twice.
 */
export const isConnectionLost = (e: unknown): boolean =>
	isFetchFailedShaped(e) && CONNECTION_LOST_PATTERN.test(errorMessage(e));

/**
 * Aborted or failed on the way: local state and tokens are still good, so retry
 * later instead of signing out or showing a raw error.
 */
export const isTransientNetworkError = (e: unknown): boolean =>
	isFetchCancellation(e) || isNetworkFailure(e);
