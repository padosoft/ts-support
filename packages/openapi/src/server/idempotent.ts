import type { EndpointDetails } from "../index";
import { builtInErrors, ContractError } from "../index";

import type { Call, Progress } from "./call";
import { canonicalJson, sha256 } from "./canonical";
import type {
	IdempotencyKey,
	IdempotencyStore,
	StoredAnswer,
} from "./idempotency";
import type { DeclaredNames } from "./port-checks";
import type { Problems } from "./problems";
import { readCookies } from "./read-request";

/**
 * Answers after which the same key must be able to run the action again, as in
 * the Laravel server. Every other answer below 500 is final.
 */
const RETRYABLE: ReadonlySet<number> = new Set([401, 403, 408, 425, 429]);

const isFinalStatus = (status: number): boolean =>
	status < 500 && !RETRYABLE.has(status);

/** Digest of what a request asks for. The same key must always come with the same one. */
export const fingerprintOf = async (
	request: Request,
	ifMatch: string | undefined,
	rawBody: unknown,
	declared?: DeclaredNames,
): Promise<string> => {
	const { pathname, searchParams } = new URL(request.url);
	searchParams.sort();
	const body =
		rawBody instanceof Blob
			? [
					rawBody.type,
					await sha256(new Uint8Array(await rawBody.arrayBuffer())),
				]
			: (rawBody ?? null);

	return await sha256(
		canonicalJson([
			request.method,
			pathname,
			searchParams.toString(),
			ifMatch ?? null,
			body,
			declared?.headers.map((name) => [name, request.headers.get(name)]) ?? [],
			declared?.cookies.map((name) => [
				name,
				readCookies(request.headers.get("cookie"))[name] ?? null,
			]) ?? [],
		]),
	);
};

const toStoredAnswer = async (response: Response): Promise<StoredAnswer> => ({
	body: response.body
		? new Uint8Array(await response.clone().arrayBuffer())
		: null,
	headers: [...response.headers],
	status: response.status,
});

const replay = ({ body, headers, status }: StoredAnswer): Response =>
	new Response(body, {
		headers: headers.map(([name, value]): [string, string] => [name, value]),
		status,
	});

export interface ActOnceArguments<Context> extends Problems {
	/** Runs the action, and says how far it got. */
	readonly act: (call: Call<Context>, progress: Progress) => Promise<Response>;
	readonly call: Call<Context>;
	readonly fingerprint: string;
	readonly key: IdempotencyKey;
	readonly onError: (
		error: unknown,
		endpoint: EndpointDetails,
		instance: string,
	) => void;
	readonly store: IdempotencyStore;
}

/** Runs the action once for one idempotency key, and replays its answer. */
export const actOnce = async <Context>({
	act,
	call,
	expected,
	fingerprint,
	key,
	onError,
	store,
	toProblem,
}: ActOnceArguments<Context>): Promise<Response> => {
	const claim = await store.claim(key, fingerprint);

	if (claim.state === "taken") {
		if (claim.fingerprint !== fingerprint) {
			throw new ContractError(builtInErrors.idempotencyKeyReused);
		}

		if (!claim.answer) {
			throw new ContractError(builtInErrors.idempotencyInProgress);
		}

		return replay(claim.answer);
	}

	const { endpoint, instance } = call;
	const save = async (response: Response): Promise<Response> => {
		try {
			await store.complete(key, await toStoredAnswer(response));
		} catch (error) {
			// The action happened, so its answer still goes out.
			onError(error, endpoint, instance);
		}

		return response;
	};
	const release = async (): Promise<void> => {
		try {
			await store.release(key);
		} catch (error) {
			onError(error, endpoint, instance);
		}
	};
	const progress: Progress = { phase: "before" };

	try {
		const response = await act(call, progress);

		// The handler or the policy has answered.
		if (isFinalStatus(response.status)) {
			return await save(response);
		}

		await release();

		return response;
	} catch (error) {
		const known = expected(error, endpoint);
		const status = known?.definition.status ?? 500;
		// An answer of the handler is final. So is anything after it ran: it must not run twice.
		const isFinal =
			progress.phase === "answered" ||
			(progress.phase === "handler" && isFinalStatus(status));

		if (isFinal) {
			return await save(toProblem(error, endpoint, instance));
		}

		await release();
		throw error;
	}
};
