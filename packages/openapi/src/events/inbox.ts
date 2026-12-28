// The port that makes a repeated delivery have no effect.

/**
 * Remembers which events were handled.
 *
 * The contract lets the id and the work be saved together:
 * - `transaction` runs `work` in one transaction: what it does is kept when it
 *   resolves, and undone, the claim included, when it rejects.
 * - `claim` records `sender`, `source` and `id` in that transaction. It answers
 *   `duplicate` when a committed transaction recorded them. While another
 *   transaction holds them uncommitted, it waits or rejects; it never answers
 *   `new` to both. A unique index on the three columns does this.
 *   The sender is part of it, so that one cannot make another's event look
 *   like a duplicate.
 *
 * With a SQL database, `Transaction` is the connection the handler must use.
 */
export interface Inbox<Transaction = unknown> {
	readonly claim: (
		sender: string,
		source: string,
		id: string,
		transaction: Transaction,
	) => Promise<"duplicate" | "new">;
	readonly transaction: <Result>(
		work: (transaction: Transaction) => Promise<Result>,
	) => Promise<Result>;
}

/** The transaction of {@link createMemoryInbox}. */
export interface MemoryTransaction {
	/** Runs when the transaction is kept. Put changes of a test here. */
	readonly onCommit: (change: () => void) => void;
}

/**
 * An inbox that lives in memory, for tests. It forgets everything on restart and
 * is not shared between instances, so never use it in production.
 */
export const createMemoryInbox = (): Inbox<MemoryTransaction> => {
	const committed = new Set<string>();
	/** Claims of transactions that have not ended, with what resolves when they do. */
	const held = new Map<
		string,
		{ readonly ended: Promise<void>; readonly end: () => void }
	>();
	const claims = new WeakMap<MemoryTransaction, Set<string>>();

	return {
		claim: async (sender, source, id, transaction) => {
			const name = JSON.stringify([sender, source, id]);
			const own = claims.get(transaction);

			if (!own) {
				throw new Error("Expected `claim` inside `transaction`.");
			}
			if (own.has(name)) {
				return "duplicate";
			}
			let other = held.get(name);
			while (other) {
				await other.ended;
				other = held.get(name);
			}
			if (committed.has(name)) {
				return "duplicate";
			}
			own.add(name);
			let end = (): void => undefined;
			const ended = new Promise<void>((resolve) => {
				end = resolve;
			});
			held.set(name, { ended, end });

			return "new";
		},
		transaction: async (work) => {
			const changes: (() => void)[] = [];
			const own = new Set<string>();
			const transaction: MemoryTransaction = {
				onCommit: (change) => {
					changes.push(change);
				},
			};
			claims.set(transaction, own);
			let kept = false;

			try {
				const result = await work(transaction);
				for (const change of changes) {
					change();
				}
				kept = true;
				return result;
			} finally {
				for (const name of own) {
					if (kept) {
						committed.add(name);
					}
					const claim = held.get(name);
					held.delete(name);
					claim?.end();
				}
				claims.delete(transaction);
			}
		},
	};
};
