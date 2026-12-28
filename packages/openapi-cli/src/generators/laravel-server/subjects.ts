import type { Report } from "./classes";
import type { PlacedEndpoint } from "./layout";
import { singular, snake, words } from "./names";
import type { LaravelServerOptions, LaravelSubject } from "./options";

/**
 * The kind of record of a path: the singular of the segment before its last
 * parameter, so `/books/{book_id}/loans` acts on a `book`.
 */
export const findSubject = (path: string): LaravelSubject | undefined => {
	const segments = path.split("/").filter(Boolean);
	for (let index = segments.length - 1; index > 0; index -= 1) {
		const parameter = /^\{(\w+)\}$/u.exec(segments[index] ?? "")?.[1];
		const before = segments[index - 1] ?? "";
		if (parameter && !before.startsWith("{")) {
			const names = words(before);
			const last = names.at(-1);
			return last
				? {
						kind: snake([...names.slice(0, -1), singular(last)].join(" ")),
						parameter,
					}
				: undefined;
		}
	}
	return undefined;
};

/**
 * `If-Match` is compared with the revision of the subject, so a wrong guess
 * checks the wrong record. A guess is therefore always said aloud.
 */
export const checkSubjects = (
	placed: readonly PlacedEndpoint[],
	{ subjects }: LaravelServerOptions,
	report: Report,
): void => {
	for (const { endpoint, isPublic, subject } of placed) {
		const { concurrency, id, path } = endpoint;
		if (isPublic) {
			continue;
		}
		const named = subjects?.[id];
		if (named && !path.includes(`{${named.parameter}}`)) {
			report(
				"unknown_subject",
				`${id}: \`subjects\` names the parameter "${named.parameter}", which ${path} does not have.`,
				"Name a parameter of the path.",
				{ endpoint: id },
			);
		}
		if (!concurrency) {
			continue;
		}
		if (!subject) {
			report(
				"unknown_subject",
				`${id}: \`If-Match\` needs a record, and the path does not tell which.`,
				"Name it in `subjects`, as { kind, parameter }.",
				{ endpoint: id },
			);
		} else if (named === undefined) {
			report(
				"assumed_subject",
				`${id}: \`If-Match\` is checked against the \`${subject.kind}\` named by \`{${subject.parameter}}\`.`,
				`If that record holds the revision, confirm it: \`subjects: { "${id}": { kind: "${subject.kind}", parameter: "${subject.parameter}" } }\`. If not, name the right one there.`,
				{ endpoint: id, severity: "warning" },
			);
		}
	}
};
