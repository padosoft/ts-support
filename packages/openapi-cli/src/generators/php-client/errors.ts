import { declaredType, docType } from "../laravel-server/classes";
import type { WriteError } from "../laravel-server/errors";
import {
	createImports,
	phpClass,
	phpComment,
	phpString,
} from "../laravel-server/php";
import { decoderOf, RUNTIME } from "./decode";

/** The class of a declared error, with its details typed. */
export const writeClientError: WriteError = (
	namespace,
	name,
	error,
	details,
	{ classes },
) => {
	const imports = createImports(namespace, name);
	const base = imports.use(`${RUNTIME}\\ApiError`);
	let body = "";
	if (details) {
		const date = imports.use("DateTimeImmutable");
		const record = imports.use("stdClass");
		const doc = docType(details, imports.use);
		const decoder = decoderOf(
			details,
			"$problem->details ?? null",
			classes,
			imports,
		);
		body = `
${doc ? `    /** @var ${doc} */\n` : ""}    public readonly ${declaredType(details, imports.use)} $details;

    public function __construct(string $endpointId, int $status, ${record} $problem, ?${date} $retryAfter = null)
    {
        parent::__construct($endpointId, $status, $problem, $retryAfter);

        $this->details = ${decoder.expression};
    }
`;
	}
	return phpClass(
		namespace,
		imports,
		`/** ${phpComment(error.description)} */
final class ${name} extends ${base}
{
    public const CODE = ${phpString(error.code)};
${body}}
`,
	);
};
