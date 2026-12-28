import path from "node:path";

import { writeAgentDocs } from "../generate/agent-docs";
import { buildGroupTree } from "../generate/group-tree";
import { toPosix } from "../paths";
import { markOwn } from "./mark";
import { optionsSchema } from "./options-schema";
import { createOutput, type Generator, type Output } from "./types";

/** Options of the guide for agents. */
export interface AgentGuideOptions {
	/** Class name of the client. Left out, the one of the TypeScript client output. */
	readonly clientName?: string;
	/** Relative to the output folder. */
	readonly file: string;
}

/** Writes the guide that agents read before they use the client. */
export const agentGuideGenerator: Generator<AgentGuideOptions> = markOwn(
	"agentGuide",
	{
		generate: (model, { clientName, file }) => [
			{
				content: writeAgentDocs(buildGroupTree(model), clientName, model),
				ownership: "generated",
				path: file,
			},
		],
		name: "agentGuide",
		optionsSchema: optionsSchema(["file"], ["clientName"]),
	},
);

/** An entry of `outputs` for the guide for agents. */
export const agentGuide = ({ file, ...options }: AgentGuideOptions): Output => {
	const target = toPosix(file);
	return createOutput(
		agentGuideGenerator,
		{ ...options, file: path.posix.basename(target) },
		{
			dir: path.posix.dirname(target),
			key: `agentGuide:${path.posix.basename(target)}`,
		},
	);
};
