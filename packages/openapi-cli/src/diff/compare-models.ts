import type { JsonSchema } from "@padosoft/openapi";
import type {
	ApiModel,
	ModelBinary,
	ModelEndpoint,
	ModelRequest,
	ModelResponse,
} from "@padosoft/openapi/model";

import { compareText, toRecord } from "../json";
import type { DiffCode } from "../pages";
import type { Change, Direction, Reporter } from "./changes";
import { createSchemaComparer } from "./compare-schemas";

const EMPTY: JsonSchema = { properties: {}, type: "object" };

const lowerNames = (schema: JsonSchema): JsonSchema => ({
	...schema,
	properties: Object.fromEntries(
		Object.entries(toRecord(schema["properties"])).map(([name, value]) => [
			name.toLowerCase(),
			value,
		]),
	),
	required: Array.isArray(schema["required"])
		? schema["required"].map((name) => String(name).toLowerCase())
		: [],
});

const compareSchema = (
	direction: Direction,
	reporter: Reporter,
	location: string,
	before: JsonSchema | undefined,
	after: JsonSchema | undefined,
): void => {
	createSchemaComparer(
		direction,
		reporter,
		before ?? EMPTY,
		after ?? EMPTY,
	)(location);
};

const compareBinary = (
	direction: Direction,
	reporter: Reporter,
	at: string,
	before: ModelBinary,
	after: ModelBinary,
): void => {
	const removed = before.contentTypes.filter(
		(type) => !after.contentTypes.includes(type),
	);
	const added = after.contentTypes.filter(
		(type) => !before.contentTypes.includes(type),
	);
	for (const type of removed) {
		if (direction === "request") {
			reporter.add(
				"content_type_removed",
				at,
				`${at} no longer takes ${type}.`,
			);
		} else {
			reporter.allow(at, `${at} no longer sends ${type}.`);
		}
	}
	for (const type of added) {
		if (direction === "response") {
			reporter.add("content_type_added", at, `${at} may now send ${type}.`);
		} else {
			reporter.allow(at, `${at} also takes ${type}.`);
		}
	}
	const old = before.maxBytes ?? Number.POSITIVE_INFINITY;
	const next = after.maxBytes ?? Number.POSITIVE_INFINITY;
	if (next < old) {
		if (direction === "request") {
			reporter.add(
				"limit_tightened",
				at,
				`The largest size of ${at} is smaller.`,
			);
		} else {
			reporter.allow(at, `The largest size of ${at} is smaller.`);
		}
	} else if (next > old) {
		if (direction === "response") {
			reporter.add(
				"limit_loosened",
				at,
				`The largest size of ${at} is bigger.`,
				"warning",
			);
		} else {
			reporter.allow(at, `The largest size of ${at} is bigger.`);
		}
	}
};

/** A parameter read as a list, or no longer, although both versions have it. */
const compareArrays = (
	reporter: Reporter,
	before: ModelRequest,
	after: ModelRequest,
): void => {
	const old = toRecord(before.query?.schema["properties"]);
	const next = toRecord(after.query?.schema["properties"]);
	for (const name of Object.keys(old)) {
		const was = before.query?.arrays.includes(name);
		if (
			Object.hasOwn(next, name) &&
			was !== after.query?.arrays.includes(name)
		) {
			reporter.add(
				"type_changed",
				`request query.${name}`,
				`request query.${name} is ${was ? "no longer" : "now"} read as a list.`,
			);
		}
	}
};

const compareRequest = (
	reporter: Reporter,
	before: ModelRequest,
	after: ModelRequest,
): void => {
	for (const part of ["params", "query", "headers", "cookies"] as const) {
		const schemaOf = (request: ModelRequest): JsonSchema | undefined => {
			const schema = part === "query" ? request.query?.schema : request[part];
			return schema && part === "headers" ? lowerNames(schema) : schema;
		};
		const old = schemaOf(before);
		const next = schemaOf(after);
		if (old || next) {
			compareSchema("request", reporter, `request ${part}`, old, next);
		}
	}
	compareArrays(reporter, before, after);
	const at = "request body";
	const old = before.body;
	const next = after.body;
	if (!(old && next)) {
		if (old) {
			reporter.add("body_removed", at, "The request body is gone.");
		} else if (
			next?.kind === "binary" ||
			(next?.kind === "json" && next.required)
		) {
			reporter.add(
				"body_added_required",
				at,
				"A request body is now required.",
			);
		} else if (next) {
			reporter.allow(at, "An optional request body was added.");
		}
		return;
	}
	if (old.kind === "binary" && next.kind === "binary") {
		compareBinary("request", reporter, at, old, next);
	} else if (old.kind === "json" && next.kind === "json") {
		if (!old.required && next.required) {
			reporter.add(
				"body_added_required",
				at,
				"The request body is now required.",
			);
		} else if (old.required && !next.required) {
			reporter.allow(at, "The request body is now optional.");
		}
		compareSchema("request", reporter, at, old.schema, next.schema);
	} else {
		reporter.add("body_kind_changed", at, "The kind of request body changed.");
	}
};

const compareResponse = (
	reporter: Reporter,
	before: ModelResponse,
	after: ModelResponse,
): void => {
	const name = `response ${before.status}`;
	const at = `${name} body`;
	const old = before.body;
	const next = after.body;
	if (!old && next) {
		reporter.allow(at, `${name} now has a body.`);
	} else if (old && !next) {
		reporter.add("body_removed", at, `${name} has no body any more.`);
	} else if (old && next) {
		if (old.kind === "binary" && next.kind === "binary") {
			compareBinary("response", reporter, at, old, next);
		} else if (old.kind === "json" && next.kind === "json") {
			compareSchema("response", reporter, at, old.schema, next.schema);
		} else if (old.kind !== next.kind) {
			reporter.add("body_kind_changed", at, `The kind of ${at} changed.`);
		}
	}
	for (const part of ["headers", "cookies"] as const) {
		const schemaOf = (response: ModelResponse): JsonSchema | undefined => {
			const schema = response[part];
			return schema && part === "headers" ? lowerNames(schema) : schema;
		};
		const oldPart = schemaOf(before);
		const newPart = schemaOf(after);
		if (oldPart || newPart) {
			compareSchema("response", reporter, `${name} ${part}`, oldPart, newPart);
		}
	}
};

const byKey = <Value>(
	values: readonly Value[],
	key: (value: Value) => number | string,
): ReadonlyMap<number | string, Value> =>
	new Map(values.map((value) => [key(value), value]));

const compareAnswers = (
	reporter: Reporter,
	before: ModelEndpoint,
	after: ModelEndpoint,
): void => {
	const next = byKey(after.responses, ({ status }) => status);
	const old = byKey(before.responses, ({ status }) => status);
	for (const response of before.responses) {
		const found = next.get(response.status);
		if (found) {
			compareResponse(reporter, response, found);
		} else {
			reporter.add(
				"response_status_removed",
				`response ${response.status}`,
				`Status ${response.status} is no longer sent.`,
			);
		}
	}
	for (const { status } of after.responses) {
		if (!old.has(status)) {
			reporter.add(
				"response_status_added",
				`response ${status}`,
				`Status ${status} is new.`,
			);
		}
	}
	const errors = byKey(after.errors, ({ code }) => code);
	// An endpoint that became public has no sign-in to fail; `access` says so.
	const opened = after.access === "public" && before.access !== "public";
	for (const error of before.errors) {
		const at = `error ${error.code}`;
		const found = errors.get(error.code);
		if (
			!found &&
			opened &&
			["forbidden", "unauthorized"].includes(error.code)
		) {
			reporter.allow(at, `The error ${error.code} cannot happen any more.`);
			continue;
		}
		if (!found) {
			reporter.add(
				"error_code_removed",
				at,
				`The error ${error.code} is no longer listed.`,
				"warning",
			);
			continue;
		}
		if (found.status !== error.status) {
			reporter.add(
				"error_status_changed",
				at,
				`${error.code} changed from ${error.status} to ${found.status}.`,
			);
		}
		if (error.details && !found.details) {
			reporter.add("field_removed", `${at} details`, "The details are gone.");
		} else if (error.details && found.details) {
			compareSchema(
				"response",
				reporter,
				`${at} details`,
				error.details,
				found.details,
			);
		}
	}
	const known = new Set(before.errors.map(({ code }) => code));
	for (const { code } of after.errors) {
		if (!known.has(code)) {
			reporter.allow(`error ${code}`, `The error ${code} is new.`);
		}
	}
	const oldEvents = before.stream?.events ?? {};
	const newEvents = after.stream?.events ?? {};
	for (const [name, schema] of Object.entries(oldEvents)) {
		const found = newEvents[name];
		if (found) {
			compareSchema("response", reporter, `event ${name}`, schema, found);
		} else {
			reporter.add(
				"stream_event_removed",
				`event ${name}`,
				`The event ${name} is no longer sent.`,
			);
		}
	}
	for (const name of Object.keys(newEvents)) {
		if (before.stream && !Object.hasOwn(oldEvents, name)) {
			reporter.add(
				"stream_event_added",
				`event ${name}`,
				`The event ${name} is new.`,
				"warning",
			);
		}
	}
};

const actorsOf = ({ actors }: ModelEndpoint): readonly string[] =>
	actors ?? ["agent", "person", "service"];

const compareAccess = (
	reporter: Reporter,
	before: ModelEndpoint,
	after: ModelEndpoint,
): void => {
	for (const scope of after.scopes) {
		if (!before.scopes.includes(scope)) {
			reporter.add("scope_added", "scopes", `Now needs the scope ${scope}.`);
		}
	}
	for (const scope of before.scopes) {
		if (!after.scopes.includes(scope)) {
			reporter.allow("scopes", `No longer needs the scope ${scope}.`);
		}
	}
	if (after.access === "public" && before.access !== "public") {
		reporter.add(
			"access_opened",
			"access",
			"Anybody may now call it, signed in or not.",
			"warning",
		);
	} else if (before.access === "public" && after.access !== "public") {
		reporter.add("access_closed", "access", "Callers must now sign in.");
	}
	for (const actor of actorsOf(before)) {
		if (!actorsOf(after).includes(actor)) {
			reporter.add(
				"actor_removed",
				"actors",
				`${actor} may no longer call it.`,
			);
		}
	}
	const old = before.agent;
	const next = after.agent;
	if (old.expose && !next.expose) {
		reporter.add("agent_access_removed", "agent", "Agents are now refused.");
	} else if (!old.expose && next.expose && next.effect !== "read") {
		reporter.add(
			"agent_exposed",
			"agent",
			"Agents may now use an endpoint that writes.",
			"warning",
		);
	}
	if (!(old.expose && next.expose)) {
		return;
	}
	const reach = { propose: 1, read: 0, write: 2 } as const;
	if (reach[next.effect] > reach[old.effect]) {
		reporter.add(
			"agent_effect_widened",
			"agent",
			`The agent effect changed from ${old.effect} to ${next.effect}.`,
			"warning",
		);
	}
	if (old.untrustedContent && !next.untrustedContent) {
		reporter.add(
			"untrusted_content_unmarked",
			"agent.untrustedContent",
			"Agents are no longer told that the answer holds outside text.",
			"warning",
		);
	} else if (!old.untrustedContent && next.untrustedContent) {
		reporter.allow("agent.untrustedContent", "Outside text is now marked.");
	}
};

const compareFeatures = (
	reporter: Reporter,
	before: ModelEndpoint,
	after: ModelEndpoint,
	now: Date,
): void => {
	if (after.idempotency === "required" && before.idempotency !== "required") {
		reporter.add(
			"idempotency_required",
			"idempotency",
			"`Idempotency-Key` is now required.",
		);
	} else if (before.idempotency && !after.idempotency) {
		reporter.add(
			"idempotency_removed",
			"idempotency",
			"A retried request may now act twice.",
		);
	}
	if (after.concurrency && !before.concurrency) {
		reporter.add(
			"concurrency_added",
			"concurrency",
			"`If-Match` is now required.",
		);
	} else if (before.concurrency && !after.concurrency) {
		reporter.add(
			"concurrency_removed",
			"concurrency",
			"Stale edits are no longer refused.",
		);
	}
	const sunset = before.deprecation?.sunset;
	const next = after.deprecation?.sunset;
	if (
		sunset &&
		next &&
		Date.parse(next) < Date.parse(sunset) &&
		Date.parse(sunset) > now.getTime()
	) {
		reporter.add(
			"sunset_moved_earlier",
			"deprecated.sunset",
			`The sunset date moved from ${sunset} to ${next}.`,
		);
	}
	if (before.stability === "stable" && after.stability === "preview") {
		reporter.add(
			"stability_lowered",
			"stability",
			"A stable endpoint is now a preview.",
			"warning",
		);
	}
	comparePagination(reporter, before.pagination, after.pagination);
	for (const rule of after.serverRules ?? []) {
		if (!before.serverRules?.includes(rule)) {
			reporter.add(
				"server_rule_added",
				"serverRules",
				`The server now applies a rule of its own to ${rule}.`,
			);
		}
	}
	for (const rule of before.serverRules ?? []) {
		if (!after.serverRules?.includes(rule)) {
			reporter.allow("serverRules", `The rule of ${rule} is gone.`);
		}
	}
	if (before.operation && !after.operation) {
		reporter.add(
			"operation_removed",
			"operation",
			"It no longer starts an operation.",
		);
	}
	const oldProgress = before.operation?.progress;
	const newProgress = after.operation?.progress;
	if (oldProgress || newProgress) {
		compareSchema(
			"response",
			reporter,
			"operation progress",
			oldProgress,
			newProgress,
		);
	}
};

/** The names of a pagination in any of its forms, and its limits. */
const readPagination = (config: NonNullable<ModelEndpoint["pagination"]>) => {
	const limits = "limits" in config ? config.limits : undefined;
	const names =
		"style" in config
			? { ...config.request, ...config.response, style: config.style }
			: {
					items: config.items,
					limit: config.limit,
					offset: config.offset,
					style: "offset",
					total: config.total,
				};
	return {
		fields: JSON.stringify(
			Object.entries(names).toSorted(([left], [right]) =>
				compareText(left, right),
			),
		),
		max: limits?.max ?? Number.POSITIVE_INFINITY,
		usual: limits?.default ?? Number.POSITIVE_INFINITY,
	};
};

const comparePagination = (
	reporter: Reporter,
	before: ModelEndpoint["pagination"],
	after: ModelEndpoint["pagination"],
): void => {
	const at = "pagination";
	if (!(before && after)) {
		if (before) {
			reporter.add("pagination_removed", at, "The list is no longer paged.");
		} else if (after) {
			reporter.allow(at, "The list is now paged.");
		}
		return;
	}
	const old = readPagination(before);
	const next = readPagination(after);
	if (old.fields !== next.fields) {
		reporter.add("pagination_changed", at, "The names of the pages changed.");
	}
	if (next.max < old.max) {
		reporter.add("limit_tightened", at, "The largest page is smaller.");
	}
	// Every call is still accepted, only answered with another page.
	if (next.usual !== old.usual) {
		reporter.add(
			"default_changed",
			at,
			"A page holds another number of items by default.",
			"warning",
		);
	}
};

/**
 * The data of an event as it is compared. Receivers drop fields they do not
 * know, so whether an object is open or closed is not a difference.
 */
const forReceivers = (schema: JsonSchema): JsonSchema =>
	JSON.parse(
		JSON.stringify(schema, (key, value: unknown) =>
			key === "additionalProperties" && typeof value === "boolean"
				? undefined
				: value,
		),
	);

/**
 * Events are stricter than answers: an older event may still be retried when a
 * receiver knows the new form. So what breaks in either direction breaks, which
 * leaves adding an optional field, adding to an open list of values, and
 * changing descriptions or examples.
 */
const compareData = (
	reporter: Reporter,
	at: string,
	before: JsonSchema,
	after: JsonSchema,
): void => {
	const seen = new Set<string>();
	const strict: Reporter = {
		add: (code, location, message) => {
			const key = `${code} ${location}`;
			if (!seen.has(key)) {
				seen.add(key);
				reporter.add(code, location, message);
			}
		},
		allow: () => undefined,
	};
	for (const direction of ["request", "response"] as const) {
		compareSchema(
			direction,
			strict,
			at,
			forReceivers(before),
			forReceivers(after),
		);
	}
};

/** Events and versions are told apart by their type on the wire. */
const compareEvents = (
	reporter: Reporter,
	before: ApiModel,
	after: ApiModel,
): void => {
	const next = byKey(after.events ?? [], ({ wireType }) => wireType);
	for (const { data, source, wireType } of before.events ?? []) {
		const at = `event ${wireType}`;
		const found = next.get(wireType);
		if (!found) {
			reporter.add("event_removed", at, `The event ${wireType} is gone.`);
			continue;
		}
		if (found.source !== source) {
			reporter.add(
				"event_source_changed",
				`${at} source`,
				`The source of ${wireType} changed from ${source} to ${found.source}.`,
			);
		}
		compareData(reporter, `${at} data`, data, found.data);
	}
	const known = byKey(before.events ?? [], ({ wireType }) => wireType);
	for (const { wireType } of after.events ?? []) {
		if (!known.has(wireType)) {
			reporter.allow(`event ${wireType}`, `The event ${wireType} is new.`);
		}
	}
	const sent = byKey(after.webhooks ?? [], ({ wireType }) => wireType);
	for (const { description, wireType } of before.webhooks ?? []) {
		const webhook = sent.get(wireType);
		if (webhook && webhook.description !== description) {
			reporter.allow(
				`event ${wireType} webhook`,
				`The description of the webhook ${wireType} changed.`,
			);
		}
		// A removed event is reported above.
		if (!webhook && next.has(wireType)) {
			reporter.add(
				"webhook_removed",
				`event ${wireType}`,
				`${wireType} is no longer sent to receivers.`,
			);
		}
	}
};

const SEMVER = /^v?(0|[1-9]\d*)\.\d+\.\d+(?:[-+][\w.+-]*)?$/u;

/** The major part of a semver version. A date or another form has none. */
const majorOf = ({ info }: ApiModel): number | undefined => {
	const major = SEMVER.exec(info.version)?.[1];
	return major === undefined ? undefined : Number(major);
};

const routeOf = ({ method, path }: ModelEndpoint): string =>
	`${method} ${path.replaceAll(/\{\w+\}/gu, "{}")}`;

const compareErrorBase = (
	reporter: Reporter,
	before: ApiModel,
	after: ApiModel,
): void => {
	const baseOf = ({ conventions }: ApiModel): string =>
		conventions?.errorTypeBase ?? "urn:problem:";
	if (baseOf(before) !== baseOf(after)) {
		reporter.add(
			"error_type_base_changed",
			"conventions.errorTypeBase",
			`The start of every error type changed from ${baseOf(before)} to ${baseOf(after)}.`,
		);
	}
};

/** How clients read a proposal again. Its schema is compared with the 202 answers. */
const compareFollow = (
	reporter: Reporter,
	before: ApiModel,
	after: ApiModel,
): void => {
	const old = before.agentApproval?.follow;
	const next = after.agentApproval?.follow;
	const at = "agentApproval.follow";
	if (!old) {
		if (next) {
			reporter.allow(at, "A proposal can now be followed.");
		}
		return;
	}
	const names = ["approved", "operation", "pending", "status"] as const;
	if (!next || names.some((name) => old[name] !== next[name])) {
		reporter.add(
			"approval_follow_changed",
			at,
			"Clients can no longer follow a proposal as before.",
		);
	}
};

/**
 * Lists every change from the released model to the current one.
 *
 * A breaking change is only a warning when the API has a new major version,
 * when the released endpoint was a preview or when its sunset date has passed.
 */
export const compareModels = (
	before: ApiModel,
	after: ApiModel,
	{ now }: { readonly now: Date },
): readonly Change[] => {
	const changes: Change[] = [];
	const oldMajor = majorOf(before);
	const newer = majorOf(after);
	const newMajor =
		oldMajor !== undefined && newer !== undefined && newer > oldMajor;
	const reporterFor = (old: ModelEndpoint | undefined): Reporter => {
		const sunset = old?.deprecation?.sunset;
		let reason: string | undefined;
		if (newMajor) {
			reason = "a new major version";
		} else if (old?.stability === "preview") {
			reason = "a preview endpoint";
		} else if (sunset && Date.parse(sunset) <= now.getTime()) {
			reason = `its sunset date ${sunset} has passed`;
		}
		const push = (
			code: Change["code"],
			compatibility: Change["compatibility"],
			location: string,
			message: string,
		): void => {
			changes.push({
				code,
				compatibility,
				endpoint: old?.id,
				location,
				message,
			});
		};
		return {
			add: (code: DiffCode, location, message, compatibility = "breaking") => {
				const allowed = reason && compatibility === "breaking";
				push(
					code,
					allowed ? "warning" : compatibility,
					location,
					allowed ? `${message} Allowed: ${reason}.` : message,
				);
			},
			allow: (location, message) => {
				push("compatible", "compatible", location, message);
			},
		};
	};

	const global = reporterFor(undefined);
	compareEvents(global, before, after);
	const oldCase = before.conventions?.codeCase ?? "camelCase";
	const newCase = after.conventions?.codeCase ?? "camelCase";
	if (oldCase !== newCase) {
		global.add(
			"code_case_changed",
			"conventions.codeCase",
			`Error codes changed from ${oldCase} to ${newCase}.`,
		);
	}
	if (
		after.conventions?.unknownFields === "reject" &&
		before.conventions?.unknownFields !== "reject"
	) {
		global.add(
			"unknown_fields_rejected",
			"conventions.unknownFields",
			"Requests with unknown fields are now refused.",
		);
	}

	compareErrorBase(global, before, after);
	compareFollow(global, before, after);

	const current = byKey(after.endpoints, ({ id }) => id);
	const released = byKey(before.endpoints, ({ id }) => id);
	const renamed = new Set<string>();
	for (const old of before.endpoints) {
		const reporter = reporterFor(old);
		const found = current.get(old.id);
		if (!found) {
			const moved = after.endpoints.find(
				(other) => !released.has(other.id) && routeOf(other) === routeOf(old),
			);
			if (moved) {
				renamed.add(moved.id);
				reporter.add("endpoint_renamed", "id", `${old.id} is now ${moved.id}.`);
			} else {
				reporter.add("endpoint_removed", "endpoint", `${old.id} is gone.`);
			}
			continue;
		}
		if (old.method !== found.method) {
			reporter.add(
				"method_changed",
				"method",
				`${old.method} is now ${found.method}.`,
			);
		}
		if (
			old.path.replaceAll(/\{\w+\}/gu, "{}") !==
			found.path.replaceAll(/\{\w+\}/gu, "{}")
		) {
			reporter.add("path_changed", "path", `${old.path} is now ${found.path}.`);
		}
		compareRequest(reporter, old.request, found.request);
		compareAnswers(reporter, old, found);
		compareAccess(reporter, old, found);
		compareFeatures(reporter, old, found, now);
	}
	for (const { id } of after.endpoints) {
		if (!(released.has(id) || renamed.has(id))) {
			changes.push({
				code: "compatible",
				compatibility: "compatible",
				endpoint: id,
				location: "endpoint",
				message: `${id} is new.`,
			});
		}
	}
	return changes.toSorted((left, right) =>
		compareText(left.endpoint ?? "", right.endpoint ?? ""),
	);
};
