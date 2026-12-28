/** What the TypeScript client needs to know beside the model. */
export interface ClientTarget {
	readonly clientName: string;
	/** Where generated code imports the type of the API from. */
	readonly contractImport: { readonly module: string; readonly name: string };
}
