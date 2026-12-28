import { CHECK_PAGES, type CheckCode } from "./pages-check";
import { DIFF_PAGES, type DiffCode } from "./pages-diff";

/** What `openapi explain` says about a code. */
export interface Page {
	readonly about: string;
	readonly right: string;
	readonly wrong: string;
}

/** Every page by code. */
export const PAGES: Readonly<Record<string, Page>> = {
	...CHECK_PAGES,
	...DIFF_PAGES,
};

export { CHECK_PAGES, type CheckCode, DIFF_PAGES, type DiffCode };
