/** No usable answer arrived: offline, timeout, cancelled, or not from this API. */
export class ConnectionError extends Error {
	override readonly name = "ConnectionError";
	readonly endpointId: string;
	readonly reason: "aborted" | "network" | "timeout" | "unexpectedAnswer";

	constructor(
		endpointId: string,
		reason: ConnectionError["reason"],
		cause?: unknown,
	) {
		super(`Request "${endpointId}" failed: ${reason}`, { cause });
		this.endpointId = endpointId;
		this.reason = reason;
	}
}
