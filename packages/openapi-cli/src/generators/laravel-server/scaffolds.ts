import type { GeneratedFile } from "../types";
import { type BuiltEndpoint, classOf } from "./context";
import { handlerMethods } from "./handler-class";
import type { LaravelHandlers } from "./options";
import { createImports, phpString } from "./php";

const file = (path: string, content: string): GeneratedFile => ({
	content,
	ownership: "scaffold",
	path,
});

const header = (namespace: string, uses: string, declaration: string): string =>
	`<?php

declare(strict_types=1);

namespace ${namespace};

${uses}
${declaration}`;

const handler = (namespace: string, built: BuiltEndpoint): string => {
	const { endpoint, name } = built.placed;
	const imports = createImports(namespace, name);
	const contract = imports.use(classOf(built, "Handler"));
	const { handle, rules } = handlerMethods(built, imports);
	const failure = imports.use("LogicException");
	const methods = [handle, ...rules.map(({ signature }) => signature)]
		.map(
			(signature) => `    ${signature}
    {
        throw new ${failure}(${phpString(`${endpoint.id} is not implemented yet.`)});
    }
`,
		)
		.join("\n");
	return header(
		namespace,
		imports.render(),
		`final class ${name} implements ${contract}
{
${methods}}
`,
	);
};

const test = (
	namespace: string,
	built: BuiltEndpoint,
	testCase: string,
): string => {
	const { endpoint, name } = built.placed;
	const imports = createImports(namespace, `${name}Test`);
	const base = imports.use(testCase);
	return header(
		namespace,
		imports.render(),
		`final class ${name}Test extends ${base}
{
    public function test_it_answers(): void
    {
        $this->fail(${phpString(`Write the test of ${endpoint.id}.`)});
    }
}
`,
	);
};

/**
 * A handler and a failing test for each endpoint. The runtime finds the handler
 * by this name, when `openapi.handlers` maps the two namespaces.
 */
export const writeScaffolds = (
	{ dir, namespace, testCase = "Tests\\TestCase" }: LaravelHandlers,
	endpoints: readonly BuiltEndpoint[],
): readonly GeneratedFile[] =>
	endpoints.flatMap((built) => {
		const { folders, name } = built.placed;
		const inside = [namespace, ...folders].join("\\");
		const folder = [dir, ...folders].join("/");
		return [
			file(`${folder}/${name}.php`, handler(inside, built)),
			file(`${folder}/${name}Test.php`, test(inside, built, testCase)),
		];
	});
