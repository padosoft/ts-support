/**
 * Reads a body up to a limit, without holding more than that in memory.
 *
 * @returns The bytes, and whether there were more.
 */
export const readLimited = async (
	body: ReadableStream<Uint8Array> | null,
	limit: number,
): Promise<{
	readonly bytes: Uint8Array<ArrayBuffer>;
	readonly truncated: boolean;
}> => {
	const chunks: Uint8Array[] = [];
	let size = 0;
	let truncated = false;
	const reader = body?.getReader();

	while (reader) {
		const { done, value } = await reader.read();
		if (done) {
			break;
		}
		const room = limit - size;
		chunks.push(value.subarray(0, room));
		size += Math.min(value.byteLength, room);
		if (value.byteLength > room) {
			truncated = true;
			await reader.cancel();
			break;
		}
	}

	const bytes = new Uint8Array(size);
	let at = 0;
	for (const chunk of chunks) {
		bytes.set(chunk, at);
		at += chunk.byteLength;
	}

	return { bytes, truncated };
};
