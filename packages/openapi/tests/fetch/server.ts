// A real server that loses the first answer after doing the work.
import { createServer } from "node:http";

/** Listens on a free local port. */
export const startServer = async () => {
	const records = new Map<string, string>();
	const attempts = new Map<string, number>();
	const seen = new Map<string, { asked: number; landed: number }>();
	const server = createServer((request, response) => {
		const url = new URL(request.url ?? "/", "http://server.test");
		const run = url.searchParams.get("run") ?? "";
		const count = seen.get(run) ?? { asked: 0, landed: 0 };
		seen.set(run, count);
		if (url.pathname === "/landed" || url.pathname === "/count") {
			count.landed += url.pathname === "/landed" ? 1 : 0;
			response.writeHead(200, {
				"access-control-allow-origin": "*",
				"content-type": "application/json",
			});
			response.end(JSON.stringify(count));
			return;
		}
		if (url.pathname === "/moving/redirect") {
			// A stream that answers once, and has moved when asked again.
			count.asked += 1;
			if (count.asked === 1) {
				response.writeHead(200, { "content-type": "text/event-stream" });
				response.end("retry: 1\nid: 1\nevent: changed\ndata: {}\n\n");
			} else {
				response.writeHead(307, {
					location: url.searchParams.get("to") ?? "",
				});
				response.end();
			}
			return;
		}
		if (url.pathname === "/redirect") {
			count.asked += 1;
			response.writeHead(Number(url.searchParams.get("status")), {
				location: url.searchParams.get("to") ?? "",
			});
			response.end();
			return;
		}
		if (url.pathname === "/operation") {
			response.writeHead(202, {
				"content-type": "application/json",
				location: `/redirect${url.search}`,
				"retry-after": "1",
			});
			response.end(
				JSON.stringify({ object: "operation", progress: {}, status: "queued" }),
			);
			return;
		}
		if (request.url === "/favicon.ico") {
			response.writeHead(404);
			response.end();
			return;
		}
		if (request.url === "/page") {
			response.writeHead(200, { "content-type": "text/html" });
			response.end("<title>test</title>");
			return;
		}
		if (request.url === "/ids") {
			// Node gives each byte of a header as one character.
			const sent = request.headers["last-event-id"];
			response.writeHead(200, { "content-type": "text/event-stream" });
			response.end(
				sent === undefined
					? "retry: 1\nid: évènement-€-𝄞\ndata: first\n\n"
					: `id: next\ndata: ${Buffer.from(String(sent), "latin1").toString("hex")}\n\n`,
			);
			return;
		}
		if (request.url === "/endless") {
			// One part of a body that never ends.
			response.writeHead(200, { "content-type": "text/plain" });
			response.write("start");
			return;
		}

		const chunks: Uint8Array[] = [];
		request.on("data", (chunk) => chunks.push(chunk));
		request.on("end", () => {
			const key = String(request.headers["idempotency-key"]);
			const count = (attempts.get(key) ?? 0) + 1;
			attempts.set(key, count);
			if (!records.has(key)) {
				records.set(key, JSON.parse(Buffer.concat(chunks).toString()).text);
			}
			if (count === 1) {
				request.socket.destroy();
				return;
			}
			const own = [...records.keys()].filter((other) => other === key).length;
			response.writeHead(201, { "content-type": "application/json" });
			response.end(
				JSON.stringify({
					attempts: count,
					records: own,
					text: records.get(key),
				}),
			);
		});
	});
	await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
	const address = server.address();
	if (typeof address !== "object" || !address) {
		throw new Error("No port.");
	}
	return {
		close: () => {
			server.closeAllConnections();
			server.close();
		},
		records,
		url: `http://127.0.0.1:${address.port}`,
	};
};
