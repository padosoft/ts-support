import { logger as sharedLogger } from "@padosoft/logger/shared";

/** An `ExecutionContext`, or anything else that can outlive the response. */
export interface WaitUntilContext {
	waitUntil(promise: Promise<unknown>): void;
}

/** Satisfied by a `@padosoft/logger` `Logger` and by `console`. */
export interface WorkerLogger {
	debug(...args: unknown[]): unknown;
	warn(...args: unknown[]): unknown;
	error(...args: unknown[]): unknown;
}

const MAX_MESSAGE_LENGTH = 120;

/**
 * The shared logger, or the console while the project has given it no transport:
 * a message must not disappear.
 */
export const defaultLogger = (): WorkerLogger =>
	sharedLogger.transports.length > 0 ? sharedLogger : console;

const describeError = (error: unknown): string =>
	error instanceof Error
		? `${error.name}: ${error.message.slice(0, MAX_MESSAGE_LENGTH)}`
		: "unknown error";

/**
 * Runs work the response does not wait for, such as a cache write that only
 * later requests read. It is handed to `waitUntil`, and its failure is logged,
 * never thrown. Not for a value the current request reads back.
 */
export const runInBackground = (
	ctx: WaitUntilContext | undefined,
	label: string,
	task: () => unknown,
	logger?: Pick<WorkerLogger, "warn">,
): void => {
	// An async wrapper starts the task at once and turns a throw into a rejection.
	const guarded = (async () => {
		await task();
	})().catch((error: unknown) => {
		(logger ?? defaultLogger()).warn(
			`[background] ${label} failed (${describeError(error)})`,
		);
	});

	try {
		ctx?.waitUntil(guarded);
	} catch {
		// The context no longer accepts work: the promise keeps running and its
		// failure is already handled.
	}
};
