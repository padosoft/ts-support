import { tsdown } from "@padosoft/config/compiler/tsdown";
import { defaultCustomExports } from "@padosoft/config/compiler/utils/exports";

export default tsdown({
	entry: ["src/index.ts", "src/bin.ts"],
	deps: {
		neverBundle: [/^@padosoft\/.*/],
		onlyBundle: [],
	},
	exports: {
		bin: false,
		customExports: defaultCustomExports,
		exclude: ["bin"],
	},
	unbundle: true,
});
