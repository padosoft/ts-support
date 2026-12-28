import type { PaginationConfig } from "../internal";
import { builtInErrors, ContractError, paginationFields } from "../internal";

import { canonicalJson, fromBase64Url, sha256, toBase64Url } from "./canonical";

export interface CursorOptions {
	/** Name of the query parameter, used in the issue of a bad cursor. Defaults to `cursor`. */
	readonly parameter?: string;
	/** Signing secret of at least 16 characters, the same on every instance. */
	readonly secret: string;
}

/** The list a cursor belongs to. */
export interface CursorScope {
	/** Id of the endpoint, such as `notes.list`. */
	readonly endpoint: string;
	/** Tenant of the caller, when one API serves several. */
	readonly tenant?: string | undefined;
}

/**
 * Makes and reads cursors. A cursor is signed, so it cannot be changed, and is
 * bound to the list and the filters it was made with. It is not encrypted: put nothing secret in it.
 */
export interface CursorCodec {
	/**
	 * Returns the position held by a cursor.
	 *
	 * @throws {ContractError} `validationFailed` when the cursor was changed, belongs to
	 * another list or tenant, or the filters differ.
	 */
	readonly decode: (
		cursor: string,
		filters: unknown,
		scope: CursorScope,
	) => Promise<unknown>;
	/**
	 * @param position - Where the next page starts: any JSON value, such as the sort values of the last item.
	 * @param filters - What selects the list. The same must be given to `decode`.
	 * @param scope - Which list it is. The same must be given to `decode`.
	 */
	readonly encode: (
		position: unknown,
		filters: unknown,
		scope: CursorScope,
	) => Promise<string>;
}

const MIN_SECRET_LENGTH = 16;

const scopeText = ({ endpoint, tenant }: CursorScope): string =>
	canonicalJson([endpoint, tenant ?? null]);

/** The query without the cursor and the limit: what selects the list. */
export const filtersOf = (
	query: unknown,
	pagination: { readonly def: PaginationConfig },
): Record<string, unknown> => {
	const fields = paginationFields(pagination.def);
	const paging = new Set([
		fields.limit,
		fields.style === "cursor" ? fields.cursor : fields.offset,
	]);

	return Object.fromEntries(
		Object.entries(
			typeof query === "object" && query !== null ? query : {},
		).filter(([name, value]) => !paging.has(name) && value !== undefined),
	);
};

/**
 * Builds the codec of the cursors of an API, with HMAC-SHA-256 from Web Crypto.
 *
 * @throws {Error} When the secret is shorter than 16 characters.
 * @example
 * const cursors = createCursorCodec({ secret: env.CURSOR_SECRET });
 * const filters = filtersOf(input.query, cursorPages);
 * const scope = { endpoint: "books.list", tenant: actor?.tenant };
 * const after = input.query.cursor && (await cursors.decode(input.query.cursor, filters, scope));
 */
export const createCursorCodec = ({
	parameter = "cursor",
	secret,
}: CursorOptions): CursorCodec => {
	if (secret.length < MIN_SECRET_LENGTH) {
		throw new Error(
			`Expected a cursor secret of at least ${MIN_SECRET_LENGTH} characters, found ${secret.length}.`,
		);
	}

	const encoder = new TextEncoder();
	const key = crypto.subtle.importKey(
		"raw",
		encoder.encode(secret),
		{ hash: "SHA-256", name: "HMAC" },
		false,
		["sign", "verify"],
	);

	const refuse = (code: string, message: string): ContractError =>
		new ContractError(builtInErrors.validationFailed, {
			issues: [
				{
					code,
					message,
					path: `query.${parameter}`,
					pointer: `/query/${parameter}`,
				},
			],
		});

	return {
		decode: async (cursor, filters, scope) => {
			const [payload = "", signature = "", ...rest] = cursor.split(".");
			let data: { f?: unknown; p?: unknown; s?: unknown } | undefined;

			try {
				const valid =
					rest.length === 0 &&
					(await crypto.subtle.verify(
						"HMAC",
						await key,
						fromBase64Url(signature),
						encoder.encode(payload),
					));
				data = valid
					? JSON.parse(new TextDecoder().decode(fromBase64Url(payload)))
					: undefined;
			} catch {
				data = undefined;
			}

			if (!data || data.s !== (await sha256(scopeText(scope)))) {
				throw refuse("invalid_cursor", "The cursor is not valid.");
			}

			if (data.f !== (await sha256(canonicalJson(filters)))) {
				throw refuse(
					"cursor_filters_changed",
					"The filters changed. Start again without a cursor.",
				);
			}

			return data.p;
		},
		encode: async (position, filters, scope) => {
			const payload = toBase64Url(
				encoder.encode(
					JSON.stringify({
						f: await sha256(canonicalJson(filters)),
						p: position,
						s: await sha256(scopeText(scope)),
					}),
				),
			);
			const signature = await crypto.subtle.sign(
				"HMAC",
				await key,
				encoder.encode(payload),
			);

			return `${payload}.${toBase64Url(new Uint8Array(signature))}`;
		},
	};
};
