import {
	defineApi,
	defineEndpoint,
	defineEndpointGroup,
	defineEvent,
	defineRequest,
	defineResponse,
	type EndpointConfig,
} from "@padosoft/openapi";
import { openEnum } from "@padosoft/openapi/validation/zod";
import { z } from "zod";

export const one = (
	group: string,
	endpoints: Parameters<typeof defineEndpointGroup>[0]["endpoints"],
	more: { readonly events?: readonly ReturnType<typeof defineEvent>[] } = {},
) =>
	defineApi({
		description: "Checks.",
		groups: [
			defineEndpointGroup({
				description: "Checks.",
				endpoints,
				id: group,
				path: `/${group}`,
				title: group,
			}),
		],
		title: "Check",
		version: "1",
		...more,
	});

export const plain = {
	agent: { effect: "read", expose: true },
	description: "Plain.",
	responses: { 204: defineResponse({ description: "Done." }) },
	summary: "Plain",
} as const;

export const read204 = (path: `/${string}`, changes: object = {}) =>
	// SAFETY: built without the compile-time checks, to hold mistakes on purpose.
	defineEndpoint({
		...plain,
		method: "GET",
		path,
		...changes,
	} as unknown as EndpointConfig);

/** Text that would run, were it written outside a string or a comment. */
const attack = `'"\\ \${zzpwn()} {$zzpwn} */ ?> <?php zzpwn(); #[\r\nzzpwn(); /*`;

export const hostile = one(
	"things",
	{
		create: defineEndpoint({
			agent: {
				describe: attack.replaceAll(/[{}]/gu, ""),
				effect: "write",
				expose: true,
			},
			deprecated: {
				reason: attack,
				replacement: attack,
				since: "2026-01-01",
			},
			description: attack,
			method: "POST",
			path: "/",
			request: defineRequest({
				body: z.object({
					"a'b": z.string(),
					$x: z.string(),
					class: z.string(),
					this: z.string(),
					[attack]: z.string(),
					kind: openEnum([attack, "class", "1", ""]),
				}),
			}),
			responses: {
				200: defineResponse({
					body: z.object({ kind: openEnum([attack]), "*/": z.string() }),
					description: attack,
				}),
			},
			summary: attack,
		}),
	},
	{
		events: [
			defineEvent({
				data: z.object({
					"a'b": z.string(),
					this: z.string(),
					[attack]: z.string(),
				}),
				description: attack,
				// Every character a source may hold that means something in PHP.
				source: "urn:a:'$x/*#[{this}:{factory}:{data}]{this}",
				type: "com.example.thing.happened",
				version: 1,
			}),
		],
	},
);

export const php = Bun.which("php");

/** Fails on a broken file, or on a hostile word that PHP would call. */
export const PROBE = `<?php
foreach (array_slice($argv, 1) as $file) {
    $tokens = array_values(array_filter(
        token_get_all(file_get_contents($file), TOKEN_PARSE),
        fn ($t) => ! is_array($t) || $t[0] !== T_WHITESPACE,
    ));
    foreach ($tokens as $i => $t) {
        if (! is_array($t)) {
            continue;
        }
        $call = $t[0] === T_STRING && str_contains($t[1], 'zzpwn') && ($tokens[$i + 1] ?? '') === '(';
        if ($call || $t[0] === T_CLOSE_TAG || $t[0] === T_ENCAPSED_AND_WHITESPACE || ($i > 0 && $t[0] === T_OPEN_TAG)) {
            fwrite(STDERR, $file.': '.token_name($t[0]).' '.$t[1]);
            exit(1);
        }
    }
}
`;
