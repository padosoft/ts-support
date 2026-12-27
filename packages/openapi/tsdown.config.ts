import { tsdown } from "@padosoft/config/compiler/tsdown";

export default tsdown({
	entry: [
		"src/index.ts",
		"src/internal.ts",
		"src/client/index.ts",
		"src/client/fetch/index.ts",
		"src/client/infinite.ts",
		"src/client/operations.ts",
		"src/client/pages.ts",
		"src/client/react-native.ts",
		"src/client/streams.ts",
		"src/client/validation.ts",
		"src/document/index.ts",
		"src/events/index.ts",
		"src/mcp/index.ts",
		"src/mock/index.ts",
		"src/model/index.ts",
		"src/server/index.ts",
		"src/server/hono.ts",
		"src/validation/index.ts",
		"src/validation/zod.ts",
	],
	deps: {
		neverBundle: [
			"@modelcontextprotocol/server",
			"@standard-schema/spec",
			"hono",
			"zod",
		],
		onlyBundle: [],
	},
	exports: true,
	unbundle: true,
});
