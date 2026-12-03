import { isbot } from "isbot";

export interface BotSignalOptions {
	/** Scores below this are suspicious. Default `30`. */
	scoreThreshold?: number;
	/**
	 * A request header carrying a bot score. Name it only when a rule on the zone
	 * sets it and overwrites whatever the client sent.
	 */
	scoreHeader?: string;
	/**
	 * Also suspect a client whose user agent calls itself a bot. Default `false`:
	 * without Cloudflare's verification, real search crawlers match it too.
	 */
	userAgent?: boolean;
}

export interface BotSignals {
	/** Something says this is unwanted automation. Never true for a verified bot. */
	suspected: boolean;
	/** Cloudflare verified the bot, for example a search engine crawler. */
	verified: boolean;
	/** The score from Bot Management or the score header; `null` when unknown. */
	score: number | null;
	/** `user-agent` only means that the client calls itself a bot. */
	reason: "bot-score" | "score-header" | "user-agent" | null;
}

interface CloudflareBotProperties {
	cf?: {
		verifiedBotCategory?: unknown;
		botManagement?: { score?: unknown; verifiedBot?: unknown };
	};
}

// Scores run from 1 to 99; 0 means that none was computed.
const validScore = (value: unknown): number | null =>
	typeof value === "number" && value >= 1 && value <= 99 ? value : null;

const headerScore = (value: string | null): number | null =>
	value !== null && /^\d{1,2}$/.test(value) ? validScore(Number(value)) : null;

/**
 * Hints about whether a request comes from a bot. A missing score is unknown,
 * not low, so a zone without Bot Management suspects nobody for it.
 */
export const botSignals = (
	request: Request,
	options: BotSignalOptions = {},
): BotSignals => {
	const { scoreThreshold = 30, scoreHeader, userAgent = false } = options;
	const { cf } = request as Request & CloudflareBotProperties;

	const verified =
		cf?.botManagement?.verifiedBot === true ||
		(typeof cf?.verifiedBotCategory === "string" &&
			cf.verifiedBotCategory !== "");
	const managed = validScore(cf?.botManagement?.score);
	const forwarded = scoreHeader
		? headerScore(request.headers.get(scoreHeader))
		: null;

	let reason: BotSignals["reason"] = null;
	if (!verified) {
		if (managed !== null && managed < scoreThreshold) {
			reason = "bot-score";
		} else if (forwarded !== null && forwarded < scoreThreshold) {
			reason = "score-header";
		} else if (userAgent && isbot(request.headers.get("User-Agent"))) {
			reason = "user-agent";
		}
	}

	return {
		suspected: reason !== null,
		verified,
		score: managed ?? forwarded,
		reason,
	};
};
