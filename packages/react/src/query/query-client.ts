import {
	MutationCache,
	type MutationKey,
	QueryClient,
	type QueryKey,
} from "@tanstack/react-query";

export type MutationMeta = {
	/** Show no toast for this mutation. */
	skipToast?: boolean;
	successMessage?: string | ((data: unknown) => string | undefined);
	successTitle?: string;
	errorMessage?: string | ((error: Error) => string | undefined);
	errorTitle?: string;
	/** Key prefixes to invalidate once the mutation settles. */
	invalidates?: readonly QueryKey[];
};

declare module "@tanstack/react-query" {
	interface Register {
		mutationMeta: MutationMeta;
	}
}

export interface QueryCacheTimes {
	staleTime?: number;
	gcTime?: number;
}

/** The app's toast: `sonner` on the web, its own on React Native. */
export interface MutationNotifier {
	success?: (message: string, title?: string) => void;
	error?: (message: string, title?: string) => void;
}

export interface CreateQueryClientOptions extends QueryCacheTimes {
	notify?: MutationNotifier;
	/** Every failed mutation, for logging. */
	onMutationError?: (error: Error, mutationKey?: MutationKey) => void;
}

/**
 * A `QueryClient` whose mutations toast, log and invalidate from their `meta`.
 * A mutation stays pending until its invalidated queries have refetched.
 */
export const createQueryClient = ({
	staleTime,
	gcTime,
	notify,
	onMutationError,
}: CreateQueryClientOptions = {}): QueryClient => {
	const client: QueryClient = new QueryClient({
		defaultOptions: {
			queries: {
				...(staleTime !== undefined && { staleTime }),
				...(gcTime !== undefined && { gcTime }),
			},
		},
		mutationCache: new MutationCache({
			onSuccess: (data, _variables, _result, mutation) => {
				const meta = mutation.meta;
				if (!meta || meta.skipToast) return;
				const message =
					typeof meta.successMessage === "function"
						? meta.successMessage(data)
						: meta.successMessage;
				if (message) notify?.success?.(message, meta.successTitle);
			},
			onError: (error, _variables, _result, mutation) => {
				onMutationError?.(error, mutation.options.mutationKey);
				const meta = mutation.meta;
				if (!meta || meta.skipToast) return;
				const message =
					typeof meta.errorMessage === "function"
						? meta.errorMessage(error)
						: meta.errorMessage;
				if (message) notify?.error?.(message, meta.errorTitle);
			},
			onSettled: async (_data, _error, _variables, _result, mutation) => {
				await Promise.all(
					(mutation.meta?.invalidates ?? []).map((queryKey) =>
						client.invalidateQueries({ queryKey }),
					),
				);
			},
		}),
	});
	return client;
};
