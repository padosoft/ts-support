// Written by hand, exactly as `openapi generate` should write it for the API of
// `feature-fixture.ts`.

import {
	type ClientMiddleware,
	type ClientOptions,
	ContractClient,
	type IdempotencyOptions,
	type IfMatchOptions,
	type RequestOptions,
} from "../../src/client/index";
import { infinitePages } from "../../src/client/infinite";
import {
	type ApprovalFollow,
	callApprovableOperation,
} from "../../src/client/operations";
import { callPages, type PageFields } from "../../src/client/pages";
import { openStream, type StreamOptions } from "../../src/client/streams";
import type { EndpointInput } from "../../src/index";
import type { featureApi } from "../feature-fixture";

type Api = typeof featureApi;

/** From `agentApproval` of the API. */
const approval: ApprovalFollow = {
	approved: "approved",
	operation: "operation_url",
	pending: "pending",
	status: "status",
};

/** From `pagination` of the endpoint. */
const listPages: PageFields = {
	cursor: "cursor",
	items: "items",
	next: "next_cursor",
	style: "cursor",
};

/** Notes. */
export class NotesApi {
	readonly #client: ContractClient;

	constructor(client: ContractClient) {
		this.#client = client;
	}

	/** Add a note. */
	create(
		input: EndpointInput<Api, "notes.create">,
		options?: IdempotencyOptions,
	) {
		return this.#client.call<Api, "notes.create">(
			{
				body: "json",
				id: "notes.create",
				idempotency: "required",
				method: "POST",
				path: "/notes",
				responses: { 201: "json", 202: "json" },
			},
			input,
			options,
		);
	}

	/** Approve a note. */
	decide(input: EndpointInput<Api, "notes.decide">, options?: RequestOptions) {
		return this.#client.call<Api, "notes.decide">(
			{
				body: "empty",
				id: "notes.decide",
				method: "POST",
				path: "/notes/{note_id}/approve",
				responses: { 204: "empty" },
			},
			input,
			options,
		);
	}

	/** List notes. */
	list(input: EndpointInput<Api, "notes.list"> = {}, options?: RequestOptions) {
		return callPages<Api, "notes.list">(
			this.#client,
			{
				body: "empty",
				id: "notes.list",
				method: "GET",
				path: "/notes",
				responses: { 200: "json" },
			},
			listPages,
			input,
			options,
		);
	}

	/** Delete a note. */
	remove(input: EndpointInput<Api, "notes.remove">, options?: RequestOptions) {
		return this.#client.call<Api, "notes.remove">(
			{
				body: "empty",
				id: "notes.remove",
				method: "DELETE",
				path: "/notes/{note_id}",
				responses: { 204: "empty" },
			},
			input,
			options,
		);
	}

	/** Render a note. */
	render(input: EndpointInput<Api, "notes.render">, options?: RequestOptions) {
		return callApprovableOperation<Api, "notes.render">(
			this.#client,
			{
				body: "empty",
				id: "notes.render",
				method: "POST",
				path: "/notes/{note_id}/renders",
				responses: { 202: "json" },
			},
			approval,
			input,
			options,
		);
	}

	/**
	 * Update a note.
	 *
	 * @deprecated Too coarse. Use notes.patch instead.
	 */
	update(input: EndpointInput<Api, "notes.update">, options: IfMatchOptions) {
		return this.#client.call<Api, "notes.update">(
			{
				body: "json",
				contentTypes: ["application/merge-patch+json"],
				id: "notes.update",
				method: "PATCH",
				path: "/notes/{note_id}",
				responses: { 200: "json", 202: "json" },
			},
			input,
			options,
		);
	}

	/** Watch notes. */
	watch(options?: StreamOptions) {
		return openStream<Api, "notes.watch">(
			this.#client,
			{
				body: "empty",
				events: ["changed"],
				id: "notes.watch",
				method: "GET",
				path: "/notes/changes",
				responses: { 200: "empty" },
			},
			{},
			options,
		);
	}
}

/** Query keys and options for notes, the part for infinite queries. */
export const notesPageQueries = {
	list: (
		client: NotesClient,
		input: EndpointInput<Api, "notes.list"> = {},
	) => ({
		...infinitePages(listPages, input, (next, options) =>
			client.notes.list(next, options),
		),
		queryKey: ["notes", "list", "pages", input] as const,
	}),
} as const;

/** Every feature. */
export class NotesClient {
	readonly #client: ContractClient;
	/** Notes. */
	readonly notes: NotesApi;

	constructor(options: ClientOptions) {
		this.#client = new ContractClient(options);
		this.notes = new NotesApi(this.#client);
	}

	/** Adds a middleware and returns a function that removes it. */
	use(middleware: ClientMiddleware): () => void {
		return this.#client.use(middleware);
	}

	/** Removes a middleware by name. */
	eject(name: string): void {
		this.#client.eject(name);
	}
}
