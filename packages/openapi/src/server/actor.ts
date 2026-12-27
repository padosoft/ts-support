import type { ActorType } from "../index";

/** Who is calling. The application finds it out from the credentials. */
export interface Actor {
	readonly id: string;
	/** Permissions the caller holds. Without them, it holds none. */
	readonly scopes?: readonly string[];
	/** Part of the scope of idempotency keys, when one API serves several tenants. */
	readonly tenant?: string;
	readonly type: ActorType;
}
