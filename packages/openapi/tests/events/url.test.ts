import { describe, expect, test } from "bun:test";

import { canonicalWebhookUrl, serializeEvent } from "../../src/events/index";
import { buildSignatureBase } from "../../src/events/signature";
import table from "./vectors/webhook-urls.json" with { type: "json" };

describe("the URL table shared with PHP", () => {
	test("is written the same", () => {
		const written = table.cases.map(({ input }) => ({
			canonical: canonicalWebhookUrl(input) ?? null,
			input,
		}));
		expect(written).toEqual(table.cases);
	});
});

// The long s and the Kelvin sign fold to "s" and "k".
const FOLDING = ["\u017F", "\u212A"];

test.each(FOLDING)(
	"no letter is read as ASCII by folding its case: %s",
	(letter) => {
		for (const url of [
			`https://${letter}.com/`,
			`https://a.com/${letter}`,
			`https://a.com/?q=${letter}`,
			`http${letter}://a.com/`,
		]) {
			expect(canonicalWebhookUrl(url)).toBeUndefined();
		}
		expect(() =>
			serializeEvent({
				datacontenttype: `application/${letter}+json`,
				hopcount: 0,
				id: "a",
				source: "/notes",
				specversion: "1.0",
				type: "note.saved",
			}),
		).toThrow("datacontenttype");
		for (const targetUri of [
			`http${letter}://a.com/`,
			`https://${letter}.com/`,
		]) {
			const base = buildSignatureBase(
				{ headers: new Headers(), method: "POST", targetUri },
				{
					items: [{ parameters: new Map(), value: "@authority" }],
					parameters: new Map(),
				},
			);
			expect(base ?? "").not.toMatch(/"@authority": [sk]\.com/u);
		}
	},
);
