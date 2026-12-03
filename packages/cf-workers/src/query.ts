/**
 * Rules for query strings: which parameters a Worker lets through and what
 * their values must look like. Rules are plain data. Names come from the
 * request, so only own properties of the rules are rules.
 */

/**
 * The shapes a parameter's key may take:
 * `plain` `name`; `list` `name[]`, `name[0]`; `map` `name[k]`, `name[k][]`,
 * `name[k][0]`; `dot` `name.k.v`, whose value must be `v`.
 * In `map` and `dot`, the key segments are checked like a value. A key that is
 * both, like `name[0]`, counts as `list` when the rule allows it.
 */
export type KeyForm = "plain" | "list" | "map" | "dot";

export type QueryRule = {
	/** Allowed key shapes. `plain` only, unless given. */
	forms?: readonly KeyForm[];
} & (
	| { type: "integer"; min?: number; max?: number }
	/** `comma`: a comma is a decimal separator too, as in `12,5`. */
	| { type: "decimal"; min?: number; max?: number; comma?: boolean }
	/** `min` and `max` bound the length. */
	| { type: "string"; min?: number; max?: number }
	/** `true`, `false`, `1` or `0`. */
	| { type: "boolean" }
	/** A value in square brackets. */
	| { type: "array" }
);

export type QueryRules = Readonly<Record<string, QueryRule>>;

/** Which parameter was refused and why. Never holds its value. */
export type QueryProblem = { key: string; reason: string };

type Match = {
	rule: QueryRule;
	/** The key segments to check like values; `undefined`: form not allowed. */
	parts?: string[] | undefined;
	/** The value the key requires, in the `dot` form. */
	repeated?: string | undefined;
};

// In order of precedence. Each captures the key segments to check. None nests a
// quantifier, so a long key costs linear time.
const PATTERNS: readonly [Exclude<KeyForm, "plain">, RegExp][] = [
	["list", /^\[\d*\]$/],
	["map", /^\[([^[\]]+)\](?:\[\d*\])?$/],
	["dot", /^\.([^.]+)\.([^.]+)$/],
];

const ruleOf = (rules: QueryRules, name: string): QueryRule | undefined =>
	Object.hasOwn(rules, name) ? rules[name] : undefined;

/** The rule a key falls under, or `undefined` when its name is not declared. */
const matchKey = (key: string, rules: QueryRules): Match | undefined => {
	const exact = ruleOf(rules, key);
	if (exact) {
		const plain = (exact.forms ?? ["plain"]).includes("plain");
		return { rule: exact, parts: plain ? [] : undefined };
	}

	const end = key.search(/[[.]/);
	const rule = end < 0 ? undefined : ruleOf(rules, key.slice(0, end));
	if (!rule) return undefined;

	const rest = key.slice(end);
	for (const [form, pattern] of PATTERNS) {
		const found = rule.forms?.includes(form) ? pattern.exec(rest) : null;
		if (!found) continue;
		const repeated = form === "dot" ? found[2] : undefined;
		return { rule, parts: found.slice(1), repeated };
	}
	return { rule };
};

const outOfRange = (
	amount: number,
	{ min, max }: { min?: number; max?: number },
	below: string,
	above: string,
): string | undefined => {
	if (min !== undefined && amount < min) return `${below} ${min}`;
	if (max !== undefined && amount > max) return `${above} ${max}`;
	return undefined;
};

/** Why `text` does not satisfy `rule`, or `undefined` when it does. */
const refusal = (text: string, rule: QueryRule): string | undefined => {
	switch (rule.type) {
		case "integer": {
			const number = Number(text);
			if (!/^\d+$/.test(text) || !Number.isSafeInteger(number)) {
				return "not an integer";
			}
			return outOfRange(number, rule, "below", "above");
		}
		case "decimal": {
			const dotted = rule.comma ? text.replace(",", ".") : text;
			const number = Number(dotted);
			if (!/^\d+(?:\.\d+)?$/.test(dotted) || !Number.isFinite(number)) {
				return "not a number";
			}
			return outOfRange(number, rule, "below", "above");
		}
		case "string":
			return outOfRange(text.length, rule, "shorter than", "longer than");
		case "boolean":
			return ["true", "false", "1", "0"].includes(text)
				? undefined
				: "not a boolean";
		case "array":
			return text.startsWith("[") && text.endsWith("]")
				? undefined
				: "not an array";
		default:
			// Rules read from data may carry a type this version does not know.
			return "unknown type";
	}
};

const problemOf = (value: string, match: Match): string | undefined => {
	const { rule, parts, repeated } = match;
	if (!parts) return "form not allowed";

	for (const part of parts) {
		const reason = refusal(part, rule);
		if (reason) return `key: ${reason}`;
	}
	// An empty value means the parameter is not set: only its key was checked.
	if (value === "") return undefined;
	if (repeated !== undefined && value !== repeated) {
		return "value differs from the key";
	}
	return refusal(value, rule);
};

/**
 * Every declared parameter that breaks its rule; empty: the query passes.
 * Undeclared names are not checked, and neither is an empty value, though its key
 * is. A declared name in a form its rule does not allow is a problem, so an
 * unusual key cannot skip the check. `sanitizeQuery` removes such a key: to
 * refuse the request, check the query before sanitizing it.
 */
export const checkQuery = (
	query: URLSearchParams,
	rules: QueryRules,
): QueryProblem[] => {
	const problems: QueryProblem[] = [];
	query.forEach((value, key) => {
		const match = matchKey(key, rules);
		if (!match) return;
		const reason = problemOf(value, match);
		if (reason) problems.push({ key, reason });
	});
	return problems;
};

/**
 * A copy of `query` with only the declared parameters, in an allowed form, and
 * the names in `keep`. Order and repeats stay; values are not looked at.
 */
export const sanitizeQuery = (
	query: URLSearchParams,
	rules: QueryRules,
	options: { keep?: readonly string[] | undefined } = {},
): URLSearchParams => {
	const kept = new URLSearchParams();
	query.forEach((value, key) => {
		if (options.keep?.includes(key) || matchKey(key, rules)?.parts) {
			kept.append(key, value);
		}
	});
	return kept;
};
