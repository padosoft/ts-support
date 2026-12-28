import { problemCode } from "./problem-code";

/**
 * Whether the server can no longer continue from the position it was given:
 * status 410 with the problem code `position_expired` or `positionExpired`.
 */
export const isPositionExpired = async (
	response: Response,
): Promise<boolean> => {
	if (response.status !== 410) {
		return false;
	}

	const code = await problemCode(response);

	return code === "position_expired" || code === "positionExpired";
};
