/** Words PHP does not take as the name of a class, and names the output needs itself. */
const RESERVED = new Set(
	`__halt_compiler abstract and array as bool break callable case catch class clone const
	continue declare default do echo else elseif empty enddeclare endfor endforeach endif
	endswitch endwhile enum eval exit extends false final finally float fn for foreach function
	global goto if implements include include_once instanceof insteadof int interface isset
	iterable list match mixed namespace never new null numeric object or parent print private
	protected public readonly require require_once resource return self static stdclass string
	switch throw trait true try unset use var void while xor yield`.split(/\s+/u),
);

export const isReserved = (name: string): boolean =>
	RESERVED.has(name.toLowerCase());

/** `X-Library-Branch`, `listOpen` and `HTTPServer` as their words. */
export const words = (text: string): string[] =>
	text
		.replaceAll(/([a-z0-9])([A-Z])/gu, "$1 $2")
		.replaceAll(/([A-Z])([A-Z][a-z])/gu, "$1 $2")
		.split(/[^A-Za-z0-9]+/u)
		.filter(Boolean);

const capital = (word: string): string => {
	const rest = word.slice(1);
	const shout = word === word.toUpperCase();
	return `${word.charAt(0).toUpperCase()}${shout ? rest.toLowerCase() : rest}`;
};

export const studly = (text: string): string =>
	words(text).map(capital).join("");

export const lowerFirst = (text: string): string =>
	`${text.charAt(0).toLowerCase()}${text.slice(1)}`;

export const camel = (text: string): string => lowerFirst(studly(text));

export const snake = (text: string): string =>
	words(text).join("_").toLowerCase();

export const kebab = (text: string): string =>
	words(text).join("-").toLowerCase();

/** A name that can start a PHP identifier. */
export const identifier = (name: string, fallback: string): string => {
	if (!name) {
		return fallback;
	}
	return /^\d/u.test(name) ? `_${name}` : name;
};

/** The singular of an English plural, as far as simple endings tell. */
export const singular = (word: string): string => {
	if (/[^aeiou]ies$/iu.test(word)) {
		return `${word.slice(0, -3)}y`;
	}
	if (/(?:ss|us|x|ch|sh)es$/iu.test(word)) {
		return word.slice(0, -2);
	}
	return /[^su]s$/iu.test(word) ? word.slice(0, -1) : word;
};

/** Gives out names that differ even when case is ignored, as PHP and Windows need. */
export const createNameSet = (
	taken: readonly string[] = [],
): {
	readonly has: (name: string) => boolean;
	readonly take: (name: string) => string;
} => {
	const used = new Set(taken.map((name) => name.toLowerCase()));
	const has = (name: string): boolean => used.has(name.toLowerCase());
	return {
		has,
		take: (name) => {
			let found = name;
			for (let number = 2; has(found); number += 1) {
				found = `${name}${number}`;
			}
			used.add(found.toLowerCase());
			return found;
		},
	};
};
