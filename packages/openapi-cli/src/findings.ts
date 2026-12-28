/** How bad a finding is. Only errors make a command fail. */
export type Severity = "error" | "warning";

/** Something to fix, with how to fix it. */
export interface Finding {
	readonly code: string;
	/** The command that explains the code. */
	readonly docs: string;
	/** Id of the endpoint. */
	readonly endpoint?: string;
	/** Path from the folder of the config, with forward slashes. */
	readonly file?: string;
	readonly fix: string;
	readonly line?: number;
	readonly message: string;
	readonly severity: Severity;
}

/** A finding before its `docs` is added. */
export interface FindingInput {
	readonly code: string;
	readonly endpoint?: string | undefined;
	readonly file?: string | undefined;
	readonly fix: string;
	readonly line?: number | undefined;
	readonly message: string;
	readonly severity: Severity;
}

/** Makes a finding with its keys in a stable order, leaving out what is unknown. */
export const createFinding = ({
	code,
	endpoint,
	file,
	fix,
	line,
	message,
	severity,
}: FindingInput): Finding => ({
	code,
	severity,
	...(endpoint === undefined ? undefined : { endpoint }),
	...(file === undefined ? undefined : { file }),
	...(line === undefined ? undefined : { line }),
	message,
	fix,
	docs: `openapi explain ${code}`,
});

/** True when at least one finding makes the command fail. */
export const hasErrors = (findings: readonly Finding[]): boolean =>
	findings.some(({ severity }) => severity === "error");

/** Writes findings as text for a person or an agent. */
export const formatFindings = (findings: readonly Finding[]): string =>
	findings
		.map(({ code, endpoint, file, fix, line, message, severity }) => {
			const at = file ? `${file}${line ? `:${line}` : ""}` : undefined;
			const where = [endpoint, at].filter(Boolean).join("  ");
			return `${severity} ${code}${where ? `  ${where}` : ""}\n  ${message}\n  Fix: ${fix}\n`;
		})
		.join("\n");
