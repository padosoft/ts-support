import { describe, expect, it } from "bun:test";
import { botSignals } from "../src/bot";

const BROWSER =
	"Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36";
const CRAWLER =
	"Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)";

const request = (
	headers: Record<string, string> = { "User-Agent": BROWSER },
	cf?: object,
): Request =>
	Object.assign(new Request("https://example.test/", { headers }), { cf });

const managed = (botManagement: object, agent = BROWSER): Request =>
	request({ "User-Agent": agent }, { botManagement });

describe("botSignals", () => {
	it("suspects nothing about an ordinary browser without Bot Management", () => {
		expect(botSignals(request())).toEqual({
			suspected: false,
			verified: false,
			score: null,
			reason: null,
		});
		expect(botSignals(request(undefined, {})).suspected).toBe(false);
	});

	it("treats a missing or zero score as unknown, not as the lowest score", () => {
		for (const botManagement of [{}, { score: 0 }, { score: undefined }]) {
			const result = botSignals(managed(botManagement));
			expect(result.suspected).toBe(false);
			expect(result.score).toBeNull();
		}
	});

	it("suspects a score under the threshold", () => {
		expect(botSignals(managed({ score: 29 }))).toEqual({
			suspected: true,
			verified: false,
			score: 29,
			reason: "bot-score",
		});
		expect(botSignals(managed({ score: 30 })).suspected).toBe(false);
		expect(
			botSignals(managed({ score: 30 }), { scoreThreshold: 50 }).suspected,
		).toBe(true);
	});

	it("never suspects a verified crawler", () => {
		const asked = { userAgent: true };
		const result = botSignals(
			managed({ score: 1, verifiedBot: true }, CRAWLER),
			asked,
		);
		expect(result).toEqual({
			suspected: false,
			verified: true,
			score: 1,
			reason: null,
		});
		const byCategory = request(
			{ "User-Agent": CRAWLER },
			{ verifiedBotCategory: "Search Engine Crawler" },
		);
		expect(botSignals(byCategory, asked).suspected).toBe(false);
		expect(
			botSignals(
				request({ "User-Agent": CRAWLER }, { verifiedBotCategory: "" }),
				asked,
			).verified,
		).toBe(false);
	});

	it("does not suspect a search crawler for its user agent alone unless asked", () => {
		expect(botSignals(request({ "User-Agent": CRAWLER }))).toEqual({
			suspected: false,
			verified: false,
			score: null,
			reason: null,
		});
	});

	it("reports, when asked, a user agent that declares itself a bot, even with a good score", () => {
		const asked = { userAgent: true };
		expect(
			botSignals(request({ "User-Agent": "curl/8.7.1" }), asked).reason,
		).toBe("user-agent");
		expect(botSignals(managed({ score: 90 }, CRAWLER), asked).reason).toBe(
			"user-agent",
		);
	});

	it("reads a score header only when the caller names one", () => {
		const scored = request({ "User-Agent": BROWSER, "cf-score": "5" });
		expect(botSignals(scored).suspected).toBe(false);
		expect(botSignals(scored, { scoreHeader: "cf-score" })).toEqual({
			suspected: true,
			verified: false,
			score: 5,
			reason: "score-header",
		});
	});

	it.each(["", "0", "100", "-3", "12abc", "nonsense"])(
		"ignores the score header value %p",
		(value) => {
			const scored = request({ "User-Agent": BROWSER, "cf-score": value });
			expect(botSignals(scored, { scoreHeader: "cf-score" }).suspected).toBe(
				false,
			);
		},
	);

	it("does not let a good header score clear a low Bot Management score", () => {
		const both = request(
			{ "User-Agent": BROWSER, "cf-score": "99" },
			{ botManagement: { score: 2 } },
		);
		expect(botSignals(both, { scoreHeader: "cf-score" }).reason).toBe(
			"bot-score",
		);
	});
});
