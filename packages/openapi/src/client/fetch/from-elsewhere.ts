/**
 * Whether the platform followed a redirect to another origin to get this answer.
 * What such an answer asks for is not asked by the server the request is for.
 */
export const fromElsewhere = (response: Response, request: Request): boolean =>
	response.redirected &&
	new URL(response.url).origin !== new URL(request.url).origin;
