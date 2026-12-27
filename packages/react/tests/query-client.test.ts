import { describe, expect, test } from "bun:test";
import type { MutationOptions, QueryClient } from "@tanstack/react-query";
import { createQueryClient } from "../src/query";

const run = (
	client: QueryClient,
	options: MutationOptions<string, Error, void>,
) => client.getMutationCache().build(client, options).execute();

const recorder = () => {
	const toasts: unknown[][] = [];
	return {
		toasts,
		notify: {
			success: (...args: unknown[]) => toasts.push(["success", ...args]),
			error: (...args: unknown[]) => toasts.push(["error", ...args]),
		},
	};
};

const ok = async () => "done";
const boom = async (): Promise<string> => {
	throw new Error("boom");
};

describe("createQueryClient", () => {
	test("keeps the default cache times", () => {
		const client = createQueryClient({ staleTime: 5, gcTime: 10 });
		expect(client.getDefaultOptions().queries).toEqual({
			staleTime: 5,
			gcTime: 10,
		});
	});

	test("shows the success and error messages from meta", async () => {
		const { toasts, notify } = recorder();
		const client = createQueryClient({ notify });
		await run(client, {
			mutationFn: ok,
			meta: { successMessage: (data) => `${data}!`, successTitle: "Cart" },
		});
		await run(client, {
			mutationFn: boom,
			meta: { errorMessage: (error) => error.message },
		}).catch(() => {});
		expect(toasts).toEqual([
			["success", "done!", "Cart"],
			["error", "boom", undefined],
		]);
	});

	test("says nothing without a message or with `skipToast`", async () => {
		const { toasts, notify } = recorder();
		const client = createQueryClient({ notify });
		await run(client, { mutationFn: ok });
		await run(client, {
			mutationFn: ok,
			meta: { successMessage: "Saved", skipToast: true },
		});
		expect(toasts).toEqual([]);
	});

	test("reports every mutation error, with or without a toast", async () => {
		const errors: string[] = [];
		const client = createQueryClient({
			onMutationError: (error) => errors.push(error.message),
		});
		await run(client, {
			mutationFn: boom,
			meta: { skipToast: true },
		}).catch(() => {});
		expect(errors).toEqual(["boom"]);
	});

	test("waits for every invalidation, on success and on error", async () => {
		const client = createQueryClient();
		const invalidated: unknown[] = [];
		client.invalidateQueries = async (filters) => {
			await new Promise((resolve) => setTimeout(resolve, 5));
			invalidated.push(filters?.queryKey);
		};
		const meta = { invalidates: [["cart"], ["stock"]] };
		await run(client, { mutationFn: ok, meta });
		expect(invalidated).toEqual([["cart"], ["stock"]]);
		await run(client, { mutationFn: boom, meta }).catch(() => {});
		expect(invalidated).toHaveLength(4);
	});
});
