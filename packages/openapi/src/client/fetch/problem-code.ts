/** The `code` of a JSON error answer. The caller can still read the body. */
export const problemCode = async (
	response: Response,
): Promise<string | undefined> => {
	if (!response.headers.get("content-type")?.includes("json")) {
		return;
	}

	try {
		const body: unknown = await response.clone().json();

		return typeof body === "object" &&
			body !== null &&
			"code" in body &&
			typeof body.code === "string"
			? body.code
			: undefined;
	} catch {
		return;
	}
};
