import { abortReason, ignore } from "./abort";

/** What is used of a body's reader. The declared types differ by platform. */
export interface ByteReader {
	readonly cancel: (reason?: unknown) => Promise<unknown>;
	readonly read: () => Promise<{
		readonly done: boolean;
		readonly value?: Uint8Array | undefined;
	}>;
}

/** What to do with a body while it is read. */
export interface Follow {
	/**
	 * Called once, when the body has ended, failed or been given up. `stopped`
	 * says that it was cancelled or aborted.
	 */
	readonly onEnd: (stopped: boolean, reason: unknown) => void;
	/** Aborting this request's signal ends the body with the signal's reason. */
	readonly stopWith?: Request;
}

/** A new `Response` forgets where it came from, so that is put back. */
const keepOrigin = (copy: Response, from: Response): Response =>
	Object.defineProperties(copy, {
		clone: {
			value: () => keepOrigin(Response.prototype.clone.call(copy), from),
		},
		redirected: { value: from.redirected },
		type: { value: from.type },
		url: { value: from.url },
	});

/**
 * The same answer with a body whose end can be seen, and that a signal can end.
 * The listener on the signal is removed when the body ends. An answer without a
 * body stream is returned as it is.
 */
export const followBody = (
	response: Response,
	{ onEnd, stopWith }: Follow,
): Response => {
	const reader: ByteReader | undefined = response.body?.getReader();

	if (!reader) {
		onEnd(false, undefined);
		return response;
	}

	let ended = false;
	let output: ReadableStreamDefaultController<Uint8Array> | undefined;

	const end = (stopped: boolean, reason?: unknown): void => {
		if (!ended) {
			ended = true;
			// The request is held here so that its signal keeps following the caller.
			stopWith?.signal.removeEventListener("abort", stop);
			onEnd(stopped, reason);
		}
	};
	const giveUp = (reason: unknown): void => {
		end(true, reason);
		reader.cancel(reason).catch(ignore);
	};
	const stop = (): void => {
		if (stopWith) {
			const reason = abortReason(stopWith.signal);
			output?.error(reason);
			giveUp(reason);
		}
	};
	const body = new ReadableStream<Uint8Array>(
		{
			// Not awaited: a copy's cancel only settles when every copy is cancelled.
			cancel: giveUp,
			pull: async (controller) => {
				try {
					const { done, value } = await reader.read();

					if (ended) {
						return;
					}

					if (done || !value) {
						end(false);
						controller.close();
					} else {
						controller.enqueue(value);
					}
				} catch (error) {
					if (!ended) {
						end(false);
						controller.error(error);
					}
				}
			},
			start: (controller) => {
				output = controller;
			},
		},
		// Reads from the network only when the caller asks.
		{ highWaterMark: 0 },
	);

	if (stopWith?.signal.aborted) {
		stop();
	} else {
		stopWith?.signal.addEventListener("abort", stop, { once: true });
	}

	return keepOrigin(
		new Response(body, {
			headers: response.headers,
			status: response.status,
			statusText: response.statusText,
		}),
		response,
	);
};
