import type {
	RouteConfig,
	ZodRequestBody,
} from "@asteasolutions/zod-to-openapi";
import type { ConvertMaybeZod } from "@padosoft/utilities";
import type { Endpoints } from "../utilities/endpoint";

interface RequestBodyContent<Body extends ZodRequestBody> {
	content: {
		// Request body uses the zod INPUT type: `.default()` fields are optional
		// for the caller (the server applies the default when they are omitted).
		"application/json": NonNullable<
			ConvertMaybeZod<
				// zod-to-openapi >=9 also allows a `ReferenceObject` here, which has no schema.
				NonNullable<Body["content"]>["application/json"] extends {
					schema?: infer Schema;
				}
					? Schema
					: never,
				"input"
			>
		>;
	};
}

export interface ConvertRequestBody<T, Endpoint extends Endpoints<T>> {
	requestBody?: Endpoint extends {
		request?: infer Request;
	}
		? Request extends RouteConfig["request"]
			? NonNullable<Request> extends {
					body?: infer Body;
				}
				? Body extends ZodRequestBody
					? Body["content"] extends undefined
						? never
						: NonNullable<Body["content"]>["application/json"] extends undefined
							? never
							: RequestBodyContent<Body>
					: never
				: never
			: never
		: never;
}
