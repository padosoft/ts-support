import { describe, expect, test } from "bun:test";

import {
	createEd25519Signer,
	createEvent,
	deliverEvent,
} from "../../src/events/index";
import { noteSaved } from "./example";
import { checkNodeTarget, isPublicAddress } from "./send-node";
import { checkWorkerTarget } from "./send-worker";
import vector from "./vectors/typescript-webhook.json" with { type: "json" };

test("nothing is sent without `checkTarget`", async () => {
	let calls = 0;
	const options = {
		event: await createEvent(noteSaved, {
			data: { id: "a", title: "b" },
			params: { workspace: "home" },
		}),
		fetch: async () => {
			calls += 1;
			return new Response(null, { status: 204 });
		},
		signer: await createEd25519Signer("k", vector.key.d),
		url: "https://hooks.example.net/",
	};
	// SAFETY: an application without type checks can leave it out.
	const unchecked = options as typeof options & { checkTarget: () => boolean };
	await expect(deliverEvent(unchecked)).rejects.toThrow("checkTarget");
	expect(calls).toBe(0);
});

describe("the README checks", () => {
	test("tell public addresses from the rest", () => {
		for (const address of ["93.184.215.14", "8.8.8.8", "2606:4700::1111"]) {
			expect(isPublicAddress(address)).toBe(true);
		}
		for (const address of [
			"127.0.0.1",
			"10.1.2.3",
			"169.254.169.254",
			"100.64.0.1",
			"168.63.129.16",
			"255.255.255.255",
			"::1",
			"::",
			"::ffff:127.0.0.1",
			"64:ff9b::a00:1",
			"fd00::1",
			"fe80::1",
			"2002:a00:1::1",
			"2001:db8::1",
		]) {
			expect(isPublicAddress(address)).toBe(false);
		}
	});

	test("refuse addresses as numbers and names for inside use", () => {
		const hosts = ["127.0.0.1", "[::1]", "a.internal", "printer.local"];
		for (const host of hosts) {
			expect(checkWorkerTarget(new URL(`https://${host}/`))).toBe(false);
		}
		expect(checkWorkerTarget(new URL("https://metadata/"))).toBe(false);
		expect(checkWorkerTarget(new URL("https://api.example.com/"))).toBe(false);
		expect(checkWorkerTarget(new URL("https://hooks.example.net/"))).toBe(true);
		expect(checkNodeTarget(new URL("https://[::1]/"))).toBe(false);
		expect(checkNodeTarget(new URL("https://10.0.0.1/"))).toBe(false);
	});
});
