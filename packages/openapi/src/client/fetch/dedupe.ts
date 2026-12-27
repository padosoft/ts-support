import { abortReason, discard, ignore } from "./abort";
import { followBody } from "./follow-body";
import { type RequestState, remember, stateOf } from "./request-state";
import type { FetchPolicy, Send } from "./types";

/** One request that several callers wait for. */
interface Shared {
	readonly answer: Promise<Response>;
	readonly controller: AbortController;
	/** Callers that got a body. */
	holders: number;
	readonly state: RequestState;
	/** Callers that gave up their body. */
	stopped: number;
	/** Callers that still want the answer. */
	waiting: number;
}

/** Headers that trace a request and do not change its answer. */
const IGNORED_HEADERS = [
	"traceparent",
	"tracestate",
	"x-correlation-id",
	"x-request-id",
];
/** Such a request can get a partial or empty answer that others cannot use. */
const PERSONAL_HEADERS = [
	"range",
	"if-match",
	"if-none-match",
	"if-modified-since",
	"if-unmodified-since",
	"if-range",
];

/** Request options that can change the answer. */
const KEY_OPTIONS: readonly (
	| "cache"
	| "credentials"
	| "integrity"
	| "mode"
	| "redirect"
	| "referrer"
	| "referrerPolicy"
)[] = [
	"cache",
	"credentials",
	"integrity",
	"mode",
	"redirect",
	"referrer",
	"referrerPolicy",
];

/** Not every runtime has every option, and some throw when one is read. */
const optionOf = (
	request: Request,
	name: (typeof KEY_OPTIONS)[number],
): string => {
	try {
		return String(request[name]);
	} catch {
		return "";
	}
};

/** Cancels the request once nobody waits for it or reads it. */
const release = (shared: Shared, reason: unknown): void => {
	if (shared.waiting === 0 && shared.stopped === shared.holders) {
		shared.controller.abort(reason);

		if (shared.holders === 0) {
			// An answer that just arrived has no reader.
			shared.answer.then(discard, ignore);
		}
	}
};

const isShareable = (request: Request): boolean =>
	request.method === "GET" &&
	!PERSONAL_HEADERS.some((name) => request.headers.has(name)) &&
	!request.headers.get("accept")?.includes("text/event-stream");

/** The part of the shared answer that belongs to one caller. */
const take = (
	shared: Shared,
	response: Response,
	request: Request,
): Response => {
	// The last one gets the original, so no copy is left unread.
	const own = shared.waiting === 0 ? response : response.clone();

	if (!own.body) {
		return own;
	}

	shared.holders += 1;

	return followBody(own, {
		onEnd: (stopped, reason) => {
			if (stopped) {
				shared.stopped += 1;
				release(shared, reason);
			}
		},
		stopWith: request,
	});
};

const join = (shared: Shared, request: Request): Promise<Response> =>
	new Promise<Response>((resolve, reject) => {
		const { signal } = request;
		let left = false;
		const stop = (): void => {
			left = true;
			shared.waiting -= 1;
			release(shared, abortReason(signal));
			reject(abortReason(signal));
		};

		signal.addEventListener("abort", stop, { once: true });
		shared.answer.then(
			(response) => {
				if (left) {
					return;
				}

				signal.removeEventListener("abort", stop);
				shared.waiting -= 1;

				try {
					resolve(take(shared, response, request));
				} catch (error) {
					reject(error);
				}
			},
			(error: unknown) => {
				if (!left) {
					signal.removeEventListener("abort", stop);
					shared.waiting -= 1;
					reject(error);
				}
			},
		);
	});

/**
 * Lets identical `GET`s in flight share one request. Identical means the same
 * URL, the same headers, all of them, and the same `cache`, `credentials`,
 * `integrity`, `mode`, `redirect`, `referrer`, `referrerPolicy` and Cloudflare
 * `cf`. Only `traceparent`, `tracestate`, `x-correlation-id` and `x-request-id`
 * are not compared, plus the headers you name in `ignore`. Each caller gets its
 * own copy of the answer. A caller's abort ends only its own wait and body; the
 * request is cancelled when every caller has given up. The body is passed
 * through a new stream, so it cannot be read with a BYOB reader.
 *
 * What it cannot see, and so can share between callers that differ in it:
 * cookies and HTTP sign-in that the platform adds by itself (they could change
 * while a request is in flight), options only one runtime knows, such as the
 * `dispatcher` of Node, and what a policy placed after this one adds. Put a
 * policy that says who is calling before `dedupe`, or leave `dedupe` out. A
 * `GET` can also join one that was sent before a write ended.
 *
 * @param ignore More headers that never change an answer.
 * @param vary Headers to compare although they are on the list of ignored ones.
 */
export const dedupe = ({
	ignore: more = [],
	vary = [],
}: {
	readonly ignore?: readonly string[];
	readonly vary?: readonly string[];
} = {}): FetchPolicy => ({
	name: "dedupe",
	wrap: (next: Send) => {
		const inFlight = new Map<string, Shared>();
		const lower = (names: readonly string[]): string[] =>
			names.join().toLowerCase().split(",");
		const compared = lower(vary);
		const ignored = lower([...IGNORED_HEADERS, ...more]).filter(
			(name) => !compared.includes(name),
		);

		const start = (key: string, request: Request): Shared => {
			const controller = new AbortController();
			const state: RequestState = { ...stateOf(request) };
			const own = remember(
				new Request(request, { signal: controller.signal }),
				state,
			);
			const forget = (): void => {
				if (inFlight.get(key) === shared) {
					inFlight.delete(key);
				}
			};
			const shared: Shared = {
				answer: next(own).finally(() => {
					forget();
				}),
				controller,
				holders: 0,
				state,
				stopped: 0,
				waiting: 0,
			};

			controller.signal.addEventListener("abort", forget, { once: true });
			inFlight.set(key, shared);

			return shared;
		};

		return async (request) => {
			if (!isShareable(request)) {
				return await next(request);
			}

			if (request.signal.aborted) {
				throw abortReason(request.signal);
			}

			const key = JSON.stringify([
				request.url,
				// Sorted by name, with lower case names, in every runtime.
				[...request.headers].filter(([name]) => !ignored.includes(name)),
				...KEY_OPTIONS.map((name) => optionOf(request, name)),
				Reflect.get(request, "cf"),
			]);
			let shared = inFlight.get(key);

			if (shared) {
				const { deadline } = stateOf(request);
				// The shared request may take as long as its most patient caller.
				shared.state.deadline =
					deadline === undefined || shared.state.deadline === undefined
						? undefined
						: Math.max(deadline, shared.state.deadline);
			} else {
				shared = start(key, request);
			}

			shared.waiting += 1;

			return await join(shared, request);
		};
	},
});
