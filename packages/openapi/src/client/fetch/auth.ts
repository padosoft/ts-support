import { discard, ignore, untilAbort } from "./abort";
import { fromElsewhere } from "./from-elsewhere";
import { problemCode } from "./problem-code";
import { replayOf } from "./replay";
import type { FetchPolicy } from "./types";

type Awaitable<Value> = Promise<Value> | Value;

/** Where tokens come from. The app decides where they live. */
export interface AuthOptions {
	/** Called for every request. Return nothing to send it without a token. */
	readonly getToken: () => Awaitable<string | null | undefined>;
	/** The server asks for a stronger sign-in. The request is not sent again. */
	readonly onStepUp?: (response: Response) => Awaitable<void>;
	/**
	 * Gets a new token after a 401. Do not send its request through this same
	 * `fetch`: a 401 there would wait for itself.
	 */
	readonly refresh: () => Awaitable<unknown>;
}

const isStepUp = async (response: Response): Promise<boolean> => {
	if (response.status !== 401 && response.status !== 403) {
		return false;
	}

	const code = await problemCode(response);

	return code === "step_up_required" || code === "stepUpRequired";
};

/**
 * Adds a bearer token. After a 401 it refreshes once, however many requests
 * failed together, and sends the request once more. A request that already has
 * an `Authorization` header is left alone.
 */
export const auth = ({
	getToken,
	onStepUp,
	refresh,
}: AuthOptions): FetchPolicy => ({
	name: "auth",
	wrap: (next) => {
		/** How many refreshes have ended. A request remembers the number it saw. */
		let generation = 0;
		let lastSucceeded = false;
		let pending: Promise<boolean> | undefined;

		const run = async (): Promise<boolean> => {
			let succeeded = false;

			try {
				await refresh();
				succeeded = true;
			} catch {
				// The waiting requests get their own 401 back.
			}

			generation += 1;
			lastSucceeded = succeeded;
			pending = undefined;

			return succeeded;
		};

		/** Whether there is a newer token than the one a request was sent with. */
		const renew = (seen: number): Promise<boolean> => {
			if (seen !== generation) {
				return Promise.resolve(lastSucceeded);
			}

			pending ??= run();

			return pending;
		};

		const authorize = async (request: Request): Promise<void> => {
			const token = await getToken();

			if (token) {
				request.headers.set("authorization", `Bearer ${token}`);
			} else {
				request.headers.delete("authorization");
			}
		};

		const reportStepUp = (response: Response): void => {
			if (onStepUp) {
				const copy = response.clone();
				new Promise((resolve) => {
					resolve(onStepUp(copy));
				}).catch(ignore);
			}
		};

		return async (request) => {
			if (request.headers.has("authorization")) {
				const response = await next(request);

				if (await isStepUp(response)) {
					reportStepUp(response);
				}

				return response;
			}

			const replay = replayOf(request);

			try {
				const seen = generation;
				await untilAbort(authorize(request), request.signal);
				const first = replay.take(true);
				const response = await next(first);

				if (await isStepUp(response)) {
					reportStepUp(response);
					return response;
				}

				if (
					response.status !== 401 ||
					fromElsewhere(response, first) ||
					!(await untilAbort(renew(seen), request.signal)) ||
					!replay.possible
				) {
					return response;
				}

				discard(response);
				const second = replay.take(false);
				await untilAbort(authorize(second), second.signal);
				const retried = await next(second);

				if (await isStepUp(retried)) {
					reportStepUp(retried);
				}

				return retried;
			} finally {
				replay.release();
			}
		};
	},
});
