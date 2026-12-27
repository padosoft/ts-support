import { tsdown } from "@padosoft/config/compiler/tsdown";

export default tsdown({
	// Used by the client only, so not a subpath of its own.
	entry: ["src/**/*.ts", "!src/lib/policies.ts"],
	deps: {
		neverBundle: ["openapi-fetch", "openapi-typescript-helpers"],
	},
	unbundle: true,
	exports: true,
});
