// The webhook endpoint: size and signature, then content, then each event once.

import type { EventData, EventDefinition } from "../event-definition";

import {
	BATCH_MEDIA_TYPE,
	type CloudEvent,
	type CreateEventOptions,
	createEvent,
	DEFAULT_MAX_BATCH,
	decodeJson,
	EVENT_MEDIA_TYPE,
	type EventIssue,
	InvalidEventError,
	toBatch,
	toEvent,
} from "./envelope";
import type { Inbox } from "./inbox";
import { createKeySet, type KeyResolver } from "./keys";
import { readLimited } from "./read-limited";
import {
	createEventReader,
	type EventReaderOptions,
	MAX_ISSUES,
} from "./reader";
import {
	createSignatureVerifier,
	DEFAULT_MAX_BYTES,
	type EventVerifier,
	type SignatureCheck,
	type SignatureRejection,
} from "./signature";
import { canonicalWebhookUrl } from "./url";

/** Events with a higher `hopcount` are taken to be a loop. */
export const MAX_HOPS = 8;

/** What the handler of one event gets. */
export interface EventHandlerContext<Data, Transaction> {
	/**
	 * The one of the receiver's addresses that the sender signed. Decide by this,
	 * never by `request.url`, which the caller chooses.
	 */
	readonly address: string;
	/**
	 * Makes an event caused by this one: the correlation is copied and the hop
	 * count raised. Use it in a handler in place of `createEvent`.
	 */
	readonly create: <Event extends EventDefinition>(
		definition: Event,
		options: CreateEventOptions<Event>,
	) => Promise<CloudEvent<EventData<Event>>>;
	/** The name of the sender in `senders`; `default` where there is only one. */
	readonly sender: string;
	/** Use `time` and `subject` to judge order: deliveries can arrive out of order. */
	readonly event: CloudEvent<Data> & { readonly data: Data };
	readonly request: Request;
	/** Do the work in it, so that it and the event id are saved together. */
	readonly transaction: Transaction;
}

/** One handler for every event, by its wire type. */
export type EventHandlers<
	Events extends readonly EventDefinition[],
	Transaction,
> = {
	readonly [Type in Events[number]["wireType"]]: (
		context: EventHandlerContext<
			EventData<Extract<Events[number], { readonly wireType: Type }>>,
			Transaction
		>,
	) => Promise<void> | void;
};

/** How the deliveries of one sender are verified. */
type SenderProof =
	| {
			/** Keys of the sender. */
			readonly keys: KeyResolver;
			readonly verifier?: never;
	  }
	| {
			readonly keys?: never;
			/** Another signature scheme. The body must still be a CloudEvent. */
			readonly verifier: EventVerifier;
	  };

/**
 * The `source` values a sender may use, or `any`, which has to be written out.
 * With several senders each source belongs to exactly one, and `any` is refused.
 */
export type AllowedSources = readonly string[] | "any";

/** Why no sender was found for a delivery to a receiver with several. */
export type UnroutedReason =
	"body_unreadable" | "source_unknown" | "sources_of_several_senders";

/** One of several senders: what proves who it is, and what it may send. */
export type SenderProfile<Type extends string = string> = SenderProof & {
	readonly allowedSources: AllowedSources;
	/** The event types it may send, by wire type. */
	readonly types: readonly Type[];
};

export type ReceiverOptions<
	Events extends readonly EventDefinition[],
	Transaction,
> = Pick<EventReaderOptions, "converters" | "onUnknownFields"> & {
	readonly events: Events;
	readonly handlers: EventHandlers<Events, Transaction>;
	readonly inbox: Inbox<Transaction>;
	readonly maxBatch?: number;
	readonly maxBytes?: number;
	readonly maxHops?: number;
	/** Milliseconds since 1970, to check signatures made with `keys`. For tests. */
	readonly now?: () => number;
	/** A handler, the inbox or the verifier failed. The answer is 500. */
	readonly onError: (error: unknown) => void;
	/** An event went over the hop limit: a loop between systems is likely. Raise an alert. */
	readonly onHopLimit?: (event: CloudEvent<unknown>) => void;
	/** A signature (401), a content type (415) or a body (422) was refused. For the log. */
	readonly onRejected?: (
		rejection:
			| {
					readonly keyId?: string | undefined;
					readonly reason: SignatureRejection | UnroutedReason;
					readonly status: 401;
			  }
			| {
					readonly issues: readonly EventIssue[];
					readonly status: 415 | 422;
			  },
	) => void;
	/** An event of a type that is not in `events`. It is recorded as received. */
	readonly onUnhandled?: (event: CloudEvent<unknown>) => void;
	/**
	 * The public address of this receiver, as its senders call it, or several.
	 * A signature must be made for one of them. The address of the request is
	 * never used, because the caller chooses its `Host`.
	 */
	readonly url: string | readonly string[];
} & (
		| (SenderProof & {
				/** For the one sender of this receiver. */
				readonly allowedSources: AllowedSources;
				readonly senders?: never;
		  })
		| {
				readonly allowedSources?: never;
				readonly keys?: never;
				/** Several senders, by a name of your choice. The inbox records it. */
				readonly senders: Readonly<
					Record<string, SenderProfile<Events[number]["wireType"]>>
				>;
				readonly verifier?: never;
		  }
	);

interface Sender {
	readonly name: string;
	readonly sources: AllowedSources;
	/** Left out for the only sender, which may send any type. */
	readonly types?: readonly string[];
	readonly verifier: EventVerifier;
}

/** The addresses in the form that senders sign. */
const readAddresses = (url: string | readonly string[]): string[] => {
	const given: readonly unknown[] = Array.isArray(url) ? url : [url];
	const addresses = given.map((address) =>
		typeof address === "string"
			? canonicalWebhookUrl(address, { allowHttp: true })
			: undefined,
	);
	const usable = addresses.filter((address) => address !== undefined);
	if (usable.length === 0 || usable.length !== addresses.length) {
		throw new TypeError(
			"Expected `url`: the public address of this receiver, such as https://app.example/webhooks, or a list of them.",
		);
	}
	return usable;
};

const readSender = (
	name: string,
	{ allowedSources, keys, types, verifier }: Partial<SenderProfile>,
	{ maxBytes, now }: { maxBytes: number; now: (() => number) | undefined },
): Sender => {
	if (
		allowedSources !== "any" &&
		!(Array.isArray(allowedSources) && allowedSources.length > 0)
	) {
		throw new TypeError(
			`Expected \`allowedSources\` of sender "${name}": a list of sources, or "any".`,
		);
	}
	const checker =
		verifier ??
		(keys &&
			createSignatureVerifier({
				keys,
				maxBytes,
				...(now ? { now } : undefined),
			}));
	if (!checker) {
		throw new TypeError(
			`Expected \`keys\` or a \`verifier\` of sender "${name}".`,
		);
	}
	return {
		name,
		sources: allowedSources,
		...(types ? { types } : undefined),
		verifier: checker,
	};
};

const readSenders = <Events extends readonly EventDefinition[], Transaction>(
	options: ReceiverOptions<Events, Transaction>,
	maxBytes: number,
): Sender[] => {
	const settings = { maxBytes, now: options.now };
	if (!options.senders) {
		const { allowedSources, keys, verifier } = options;
		const proof = verifier ? { verifier } : { keys };
		return [readSender("default", { allowedSources, ...proof }, settings)];
	}
	const senders = Object.entries(options.senders).map(([name, profile]) => {
		if (!Array.isArray(profile.types)) {
			throw new TypeError(`Expected \`types\` of sender "${name}": a list.`);
		}
		return readSender(name, profile, settings);
	});
	if (senders.length === 0) {
		throw new TypeError("Expected at least one sender in `senders`.");
	}
	return senders;
};

/** The one sender of each source, where there are several senders. */
const readOwners = (
	senders: readonly Sender[],
): ReadonlyMap<string, Sender> => {
	const owners = new Map<string, Sender>();
	for (const sender of senders) {
		if (sender.sources === "any") {
			throw new TypeError(
				`Expected a list in \`allowedSources\` of sender "${sender.name}": the source of an event names its sender, so "any" is only for a receiver with one.`,
			);
		}
		for (const source of sender.sources) {
			const other = owners.get(source);
			if (other && other !== sender) {
				throw new TypeError(
					`Expected each source to belong to one sender, found "${source}" of both "${other.name}" and "${sender.name}".`,
				);
			}
			owners.set(source, sender);
		}
	}
	return owners;
};

/**
 * Finds the sender that the sources of a body belong to. The body is not
 * trusted yet: this only chooses whose keys check the signature over it.
 */
const route = (
	body: Uint8Array,
	owners: ReadonlyMap<string, Sender>,
):
	| { readonly sender: Sender; readonly value: unknown }
	| { readonly reason: UnroutedReason } => {
	let value: unknown;
	try {
		value = decodeJson(body);
	} catch (error) {
		if (!(error instanceof InvalidEventError)) {
			throw error;
		}
		return { reason: "body_unreadable" };
	}

	let found: Sender | undefined;
	for (const entry of Array.isArray(value) ? value : [value]) {
		const { source } = Object(entry);
		if (typeof source !== "string") {
			return { reason: "body_unreadable" };
		}
		const sender = owners.get(source);
		if (!sender) {
			return { reason: "source_unknown" };
		}
		if (found && found !== sender) {
			return { reason: "sources_of_several_senders" };
		}
		found = sender;
	}

	return found ? { sender: found, value } : { reason: "body_unreadable" };
};

const problem = (
	status: number,
	title: string,
	issues?: readonly EventIssue[],
	headers?: Readonly<Record<string, string>>,
): Response =>
	new Response(
		JSON.stringify({
			type: "about:blank",
			title,
			status,
			...(issues ? { issues } : undefined),
		}),
		{
			headers: { "content-type": "application/problem+json", ...headers },
			status,
		},
	);

const WRONG_TYPE: readonly EventIssue[] = [
	{ path: "content-type", rule: "must be a CloudEvents JSON media type" },
];

/**
 * Makes the webhook endpoint of a receiver, as a function from `Request` to
 * `Response`. In order: 413 for a body over the limit, 401 for a signature, 415
 * for a content type, 422 for content, then each event in its own transaction. A repeated delivery is
 * answered 204 and does nothing. A handler that throws gives 500 and leaves no
 * trace, so the sender tries again.
 *
 * Deliveries are at least once and can arrive out of order.
 *
 * @throws {Error} When a data schema cannot be turned into JSON Schema.
 * @example
 * const receive = createWebhookReceiver({
 *   events: [noteSaved],
 *   url: "https://app.example/webhooks",
 *   keys: createRemoteKeySet({ url: "https://api.example/.well-known/jwks.json" }),
 *   allowedSources: ["urn:example:notes"],
 *   inbox,
 *   handlers: {
 *     "com.example.note.saved.v1": ({ event, transaction }) =>
 *       saveNote(event.data, transaction),
 *   },
 *   onError: (error) => logger.error("Webhook failed", { error }),
 * });
 */
export const createWebhookReceiver = <
	const Events extends readonly EventDefinition[],
	Transaction,
>(
	options: ReceiverOptions<Events, Transaction>,
): ((request: Request) => Promise<Response>) => {
	const {
		events,
		handlers,
		inbox,
		maxBatch = DEFAULT_MAX_BATCH,
		maxBytes = DEFAULT_MAX_BYTES,
		maxHops = MAX_HOPS,
	} = options;
	const senders = readSenders(options, maxBytes);
	// SAFETY: `readSenders` returns at least one.
	const only = senders[0] as Sender;
	const owners = senders.length > 1 ? readOwners(senders) : undefined;
	// Checks a delivery that has no sender, so that refusing it takes the same
	// work as refusing a signature.
	const nobody: Sender = {
		name: "",
		sources: [],
		verifier: createSignatureVerifier({ keys: createKeySet([]), maxBytes }),
	};
	const addresses = readAddresses(options.url);
	const check = createEventReader(options);
	// SAFETY: the mapped type gives each event a handler for its own data; the reader has validated the data by that event's schema before the handler is called.
	const byType = handlers as unknown as Readonly<
		Record<
			string,
			(
				context: EventHandlerContext<unknown, Transaction>,
			) => Promise<void> | void
		>
	>;
	const defined = new Set<string>(events.map(({ wireType }) => wireType));

	type Refused = {
		readonly keyId?: string | undefined;
		readonly reason: SignatureRejection | UnroutedReason;
	};
	type Identified =
		| {
				readonly address: string;
				readonly sender: Sender;
				/** The body, where it was parsed to find the sender. */
				readonly value?: unknown;
		  }
		| { readonly refused: Refused };

	/** Checks the signature with each address in turn. */
	const attempt = async (
		sender: Sender,
		body: Uint8Array<ArrayBuffer>,
		request: Request,
	): Promise<Identified> => {
		let refused: Refused = { reason: "bad_signature" };
		for (const targetUri of addresses) {
			const signature: SignatureCheck = await sender.verifier.verify({
				body,
				headers: request.headers,
				method: request.method,
				targetUri,
			});
			if (signature.ok) {
				return { address: targetUri, sender };
			}
			refused = signature;
			// Nothing else depends on the address.
			if (signature.reason !== "bad_signature") {
				break;
			}
		}
		return { refused };
	};

	/** Whose delivery this is. Only that sender's keys are asked. */
	const identify = async (
		body: Uint8Array<ArrayBuffer>,
		request: Request,
	): Promise<Identified> => {
		if (!owners) {
			return attempt(only, body, request);
		}
		const routed = route(body, owners);
		if ("reason" in routed) {
			await attempt(nobody, body, request);
			return { refused: routed };
		}
		const found = await attempt(routed.sender, body, request);
		return "refused" in found ? found : { ...found, value: routed.value };
	};

	const checkAll = async (
		received: readonly CloudEvent[],
		sender: Sender,
	): Promise<{
		readonly events: readonly CloudEvent<unknown>[];
		readonly issues: readonly EventIssue[];
	}> => {
		const checked: CloudEvent<unknown>[] = [];
		const issues: EventIssue[] = [];

		for (const [index, event] of received.entries()) {
			const prefix = received.length > 1 ? `${index}.` : "";
			if (event.hopcount > maxHops) {
				options.onHopLimit?.(event);
				issues.push({ path: `${prefix}hopcount`, rule: "maximum" });
				continue;
			}
			if (sender.types && !sender.types.includes(event.type)) {
				issues.push({
					path: `${prefix}type`,
					rule: "is not allowed for this sender",
				});
				continue;
			}
			if (sender.sources !== "any" && !sender.sources.includes(event.source)) {
				issues.push({
					path: `${prefix}source`,
					rule: "is not allowed for this sender",
				});
				continue;
			}
			const result = await check(event);
			if (result.issues) {
				issues.push(
					...result.issues.map(({ path, rule }) => ({
						path: `${prefix}${path}`,
						rule,
					})),
				);
			} else {
				checked.push(result.event);
			}
		}

		return { events: checked, issues };
	};

	const handle = (
		event: CloudEvent<unknown>,
		{ address, sender }: { readonly address: string; readonly sender: string },
		request: Request,
	): Promise<void> =>
		inbox.transaction(async (transaction) => {
			const claim = await inbox.claim(
				sender,
				event.source,
				event.id,
				transaction,
			);
			if (claim === "duplicate") {
				return;
			}
			const handler = defined.has(event.type) ? byType[event.type] : undefined;
			if (!handler) {
				options.onUnhandled?.(event);
				return;
			}
			await handler({
				address,
				create: (definition, eventOptions) =>
					createEvent(definition, {
						...eventOptions,
						causedBy: eventOptions.causedBy ?? event,
					}),
				// SAFETY: the reader has validated the data by the schema of this event.
				event: event as CloudEvent<unknown> & { readonly data: unknown },
				request,
				sender,
				transaction,
			});
		});

	const refuse = (issues: readonly EventIssue[]): Response => {
		const first = issues.slice(0, MAX_ISSUES);
		options.onRejected?.({ issues: first, status: 422 });
		return problem(422, "Unprocessable Content", first);
	};

	const receive = async (request: Request): Promise<Response> => {
		// Refused on the declared length, before the body is read.
		if (Number(request.headers.get("content-length") ?? 0) > maxBytes) {
			return problem(413, "Content Too Large");
		}
		const { bytes, truncated } = await readLimited(request.body, maxBytes);
		if (truncated) {
			return problem(413, "Content Too Large");
		}
		if (request.method !== "POST") {
			return problem(405, "Method Not Allowed", undefined, { allow: "POST" });
		}
		const found = await identify(bytes, request);
		if ("refused" in found) {
			options.onRejected?.({
				keyId: found.refused.keyId?.slice(0, 64),
				reason: found.refused.reason,
				status: 401,
			});
			// RFC 9110 requires a challenge. It names the scheme and nothing else.
			return problem(401, "Unauthorized", undefined, {
				"www-authenticate": "Signature",
			});
		}
		const { address, sender, value } = found;

		const media = request.headers
			.get("content-type")
			?.split(";")[0]
			?.trim()
			.toLowerCase();
		if (media !== EVENT_MEDIA_TYPE && media !== BATCH_MEDIA_TYPE) {
			options.onRejected?.({ issues: WRONG_TYPE, status: 415 });
			return problem(415, "Unsupported Media Type", WRONG_TYPE);
		}
		let received: CloudEvent[];
		try {
			// Parsed once: what chose the sender is what is read.
			const parsed = value === undefined ? decodeJson(bytes) : value;
			received =
				media === EVENT_MEDIA_TYPE
					? [toEvent(parsed)]
					: toBatch(parsed, maxBatch);
		} catch (error) {
			if (!(error instanceof InvalidEventError)) {
				throw error;
			}
			return refuse(error.issues);
		}
		const { events: checked, issues } = await checkAll(received, sender);
		if (issues.length > 0) {
			return refuse(issues);
		}
		for (const event of checked) {
			await handle(event, { address, sender: sender.name }, request);
		}

		return new Response(null, { status: 204 });
	};

	return async (request) => {
		try {
			return await receive(request);
		} catch (error) {
			// Always 500, so that the sender keeps trying.
			options.onError(error);
			return problem(500, "Internal Server Error");
		}
	};
};
