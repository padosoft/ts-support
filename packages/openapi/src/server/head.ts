/**
 * The answer to `HEAD`: what `GET` would answer, without the body (RFC 9110).
 * `Content-Length` is that of the body left out, which runtimes would otherwise
 * give as zero.
 */
export const withoutBody = async (response: Response): Promise<Response> => {
	const { body, headers, status } = response;

	if (body) {
		headers.set(
			"content-length",
			String((await response.arrayBuffer()).byteLength),
		);
	}

	return new Response(null, { headers, status });
};
