import { tsdown } from "@padosoft/config/compiler/tsdown";

export default tsdown({
	entry: ["src/**/*.ts"],
	deps: {
		neverBundle: ["isbot", /^@padosoft\/.*/, /^zod(\/.*)?$/],
		onlyBundle: [],
	},
	unbundle: true,
	exports: true,
});
