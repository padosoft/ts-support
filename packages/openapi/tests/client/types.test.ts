import { expect, expectTypeOf, test } from "bun:test";
import { infiniteQueryOptions, QueryClient } from "@tanstack/react-query";

import type { ApiError } from "../../src/client/index";
import type { Problem } from "../../src/index";
import { json } from "../fetch/harness";
import { NotesClient, notesPageQueries } from "./generated";
import { BASE } from "./serve";

const api = new NotesClient({
	baseUrl: BASE,
	fetch: async () =>
		json(200, { items: [{ revision: 1, text: "a" }], next_cursor: null }),
});

// Never run: each line is a claim about types.
const claims = async () => {
	const params = { note_id: "n" };
	type Item = { revision: number; text: string };

	for await (const item of api.notes.list().items()) {
		expectTypeOf(item).toEqualTypeOf<Item>();
	}
	for await (const page of api.notes.list().pages()) {
		expectTypeOf(page.items).toEqualTypeOf<Item[]>();
		expectTypeOf(page.next_cursor).toEqualTypeOf<string | null>();
	}

	const rendered = await api.notes.render({ params }).wait({
		onProgress: (operation) => {
			expectTypeOf(operation.progress.percent).toEqualTypeOf<number | null>();
			expectTypeOf(operation.result).toEqualTypeOf<{ url: string } | null>();
		},
	});
	expectTypeOf(rendered).toEqualTypeOf<{ url: string }>();
	expectTypeOf(
		await api.notes.render({ params }).waitForApproval(),
	).toEqualTypeOf<{ url: string }>();

	for await (const event of api.notes.watch()) {
		if (event.type === "changed") {
			expectTypeOf(event.data).toEqualTypeOf<Item>();
			expectTypeOf(event.id).toEqualTypeOf<string>();
		} else {
			expectTypeOf(event).toEqualTypeOf<{ readonly type: "reset" }>();
		}
	}

	// @ts-expect-error only paged endpoints have pages
	api.notes.create({ body: { text: "a" } }).pages();
	// @ts-expect-error only operations can be waited for
	api.notes.list().wait();
	// @ts-expect-error a plain call cannot be iterated
	for await (const _nothing of api.notes.decide({ params })) {
		break;
	}
	// @ts-expect-error only endpoints with concurrency take `ifMatch`
	api.notes.create({ body: { text: "a" } }, { ifMatch: "1" });
	// @ts-expect-error only endpoints with idempotency take a key
	api.notes.decide({ params }, { idempotencyKey: "k" });
	// @ts-expect-error `If-Match` is required
	api.notes.update({ body: { text: "a" }, params });
	// @ts-expect-error `If-Match` is required
	api.notes.update({ body: { text: "a" }, params }, {});
};

const narrowing = (
	error: ApiError<
		| Problem<"approval_stale", 409, { current_revision: number }>
		| Problem<"not_found", 404, undefined>
	>,
) => {
	if (error.is("approval_stale")) {
		expectTypeOf(error.problem.details).toEqualTypeOf<
			{ current_revision: number } | undefined
		>();
	}
	expectTypeOf(error.retryAfter).toEqualTypeOf<Date | undefined>();
};

test("the types hold", () => {
	expect([claims, narrowing]).toHaveLength(2);
});

test("the options work with TanStack Query", async () => {
	const options = infiniteQueryOptions(notesPageQueries.list(api));
	const data = await new QueryClient().fetchInfiniteQuery(options);
	expect(data.pageParams).toEqual([null]);
	expectTypeOf(data.pages[0]?.items[0]?.text).toEqualTypeOf<
		string | undefined
	>();
});
