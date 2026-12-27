/** Reads the public API surface from the built files in `dist`. */
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");

export interface Surface {
	/** Exported names per subpath, types included. */
	exports: Record<string, string[]>;
	/** Exported names per subpath that exist at runtime. */
	values: Record<string, string[]>;
	/** Public and protected members of OpenApiClient, one entry per signature. */
	members: string[];
}

interface ExportTarget {
	default: string;
	types: string;
}

function read(file: string): string {
	if (!existsSync(file)) {
		throw new Error(
			`Missing ${file}. Build the package before running the surface test.`,
		);
	}
	return readFileSync(file, "utf-8")
		.replace(/\/\*[\s\S]*?\*\//g, "")
		.replace(/^\s*\/\/.*$/gm, "");
}

function exportedNames(file: string): string[] {
	const source = read(file);
	const names = new Set<string>();

	for (const [, list = ""] of source.matchAll(
		/export\s+(?:type\s+)?\{([^}]*)\}/g,
	)) {
		for (const entry of list.split(",")) {
			const name = entry
				.trim()
				.split(/\s+as\s+/)
				.pop();
			if (name) names.add(name.replace(/^type\s+/, ""));
		}
	}

	for (const [, name = ""] of source.matchAll(
		/export\s+(?:declare\s+)?(?:abstract\s+)?(?:class|function|const|let|var|interface|type|enum|namespace)\s+([A-Za-z_$][\w$]*)/g,
	)) {
		names.add(name);
	}

	for (const [, target = ""] of source.matchAll(
		/export\s+\*\s+from\s+["']([^"']+)["']/g,
	)) {
		const next = join(dirname(file), target.replace(/\.mjs$/, ".d.mts"));
		for (const name of exportedNames(next)) names.add(name);
	}

	return [...names].sort();
}

/** Splits a class body into members on the `;` that are not nested. */
function classMembers(file: string, name: string): string[] {
	const source = read(file);
	const declaration = new RegExp(
		`export declare class ${name}\\b[^\\n]*\\{`,
	).exec(source);
	if (!declaration) throw new Error(`Class ${name} not found in ${file}`);

	const members = [declaration[0].replace(/\s*\{$/, "")];
	let current = "";
	let depth = 0;
	let previous = "";

	for (const char of source.slice(declaration.index + declaration[0].length)) {
		if ("{([<".includes(char)) depth++;
		// The `>` of an arrow `=>` does not close anything.
		if ("})]".includes(char) || (char === ">" && previous !== "=")) depth--;
		previous = char;
		if (depth < 0) break;

		if (char === ";" && depth === 0) {
			members.push(current);
			current = "";
		} else {
			current += char;
		}
	}

	return members
		.map((member) => member.replace(/\s+/g, " ").trim())
		.filter((member) => member !== "" && !member.startsWith("private"));
}

export async function readSurface(): Promise<Surface> {
	const manifest = JSON.parse(
		readFileSync(join(root, "package.json"), "utf-8"),
	) as { exports: Record<string, ExportTarget | string> };
	const surface: Surface = { exports: {}, values: {}, members: [] };

	for (const [subpath, target] of Object.entries(manifest.exports)) {
		if (typeof target === "string") continue;
		surface.exports[subpath] = exportedNames(join(root, target.types));
		const module = (await import(join(root, target.default))) as object;
		surface.values[subpath] = Object.keys(module).sort();
	}

	surface.members = classMembers(
		join(root, "dist/lib/base.d.mts"),
		"OpenApiClient",
	);

	return surface;
}
