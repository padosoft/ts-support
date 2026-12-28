import type { EndpointDetails } from "../index";
import { builtInErrors, ContractError } from "../index";

import { readIdempotencyKey } from "./idempotency";

/** Reads the idempotency key of a request, when the endpoint takes one. */
export const readKey = (
	{ idempotency }: EndpointDetails,
	request: Request,
): string | undefined => {
	if (!idempotency) {
		return undefined;
	}

	const value = request.headers.get("idempotency-key");

	if (!value) {
		if (idempotency === "required") {
			throw new ContractError(builtInErrors.idempotencyKeyMissing);
		}

		return undefined;
	}

	const key = readIdempotencyKey(value);

	if (key === undefined) {
		throw new ContractError(builtInErrors.validationFailed, {
			issues: [
				{
					message: "Expected a quoted string of up to 255 characters.",
					path: "headers.idempotency-key",
					pointer: "/headers/idempotency-key",
				},
			],
		});
	}

	return key;
};

/** Reads `If-Match`, which an endpoint with `concurrency` requires. */
export const readIfMatch = (
	{ concurrency }: EndpointDetails,
	request: Request,
): string | undefined => {
	if (!concurrency) {
		return undefined;
	}

	const value = request.headers.get("if-match");

	if (!value) {
		throw new ContractError(builtInErrors.preconditionRequired);
	}

	return value;
};
