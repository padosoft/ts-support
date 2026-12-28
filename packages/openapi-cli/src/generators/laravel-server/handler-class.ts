import { type BuiltEndpoint, classOf, PACKAGE } from "./context";
import { createImports, type Imports, phpClass, phpComment } from "./php";

/** The signatures of the methods of a handler, as this file writes them. */
export const handlerMethods = (
	built: BuiltEndpoint,
	imports: Imports,
): {
	readonly handle: string;
	readonly rules: readonly {
		readonly name: string;
		readonly signature: string;
	}[];
} => {
	const input = imports.use(classOf(built, "Input"));
	const context = imports.use(
		`${PACKAGE}\\Http\\${built.placed.isPublic ? "PublicRequestContext" : "RequestContext"}`,
	);
	const parameters = `(${input} $input, ${context} $context)`;
	return {
		handle: `public function handle${parameters}: ${imports.use(classOf(built, "Reply"))}`,
		rules: built.placed.rules.map(({ method, name }) => ({
			name,
			signature: `public function ${method}${parameters}: array`,
		})),
	};
};

/** The `…Handler` interface the application implements. */
export const writeHandler = (built: BuiltEndpoint): string => {
	const { namespace, placed } = built;
	const declared = `${placed.name}Handler`;
	const imports = createImports(namespace, declared);
	const { handle, rules } = handlerMethods(built, imports);
	const issue =
		rules.length > 0 ? imports.use(`${PACKAGE}\\Problems\\Issue`) : "";
	const methods = rules.map(
		({ name, signature }) => `
    /**
     * Server rule \`${phpComment(name)}\`.
     *
     * @return list<${issue}>
     */
    ${signature};
`,
	);
	const texts = [placed.endpoint.summary, placed.endpoint.description]
		.map(phpComment)
		.filter(Boolean)
		.map((text) => ` * ${text}\n`)
		.join(" *\n");
	const doc = texts ? `/**\n${texts} */\n` : "";
	return phpClass(
		namespace,
		imports,
		`${doc}interface ${declared}
{
    ${handle};
${methods.join("")}}
`,
	);
};
