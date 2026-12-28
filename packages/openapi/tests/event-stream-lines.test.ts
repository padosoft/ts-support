import { expect, test } from "bun:test";

import { createEventStream } from "../src/server/index";

const read = async (event: { id: string; type?: string }): Promise<string> =>
	await createEventStream(
		async function* one() {
			yield { data: 1, ...event };
		},
		{ request: new Request("http://api.test/events") },
	).text();

// A line break would start a field of the sender's choosing, or a new event.
test.each([
	{ id: "1\ndata: forged" },
	{ id: "1\rretry: 0" },
	{ id: "1\0" },
	{ id: "1", type: "a\n\nid: 2" },
	{ id: "1", type: "a\r" },
])("an id or type with a line break is never sent: %j", async (event) => {
	await expect(read(event)).rejects.toThrow("on one line");
});
