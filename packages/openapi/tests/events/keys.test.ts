import { describe, expect, test } from "bun:test";

import {
	createEd25519Key,
	createEd25519Signer,
	createHmacKey,
	createRemoteKeySet,
	readJwkSet,
	supportsEd25519,
	toPublicJwkSet,
} from "../../src/events/index";

import vector from "./vectors/padosoft-webhook.json";

const jwk = (kid: string) => ({
	crv: "Ed25519",
	kid,
	kty: "OKP",
	x: vector.key.x,
});
const oct = { k: "A".repeat(43), kid: "s", kty: "oct" };

const remote = (keys: () => unknown[] | number) => {
	const state = { fetched: 0, time: 0 };
	const set = createRemoteKeySet({
		fetch: async () => {
			state.fetched += 1;
			await Bun.sleep(1);
			const found = keys();
			return typeof found === "number"
				? new Response("no", { status: found })
				: Response.json({ keys: found });
		},
		now: () => state.time,
		url: "https://sender.example/jwks.json",
	});
	return { set, state };
};

describe("keys", () => {
	test("reads a JWK Set, skipping what it cannot use", async () => {
		const set = {
			keys: [
				jwk("a"),
				jwk("b"),
				oct,
				{ kid: "r", kty: "RSA" },
				{ ...jwk("c"), x: "AA" },
				null,
			],
		};
		expect((await readJwkSet(set)).map(({ keyId }) => keyId)).toEqual([
			"a",
			"b",
		]);
		const all = await readJwkSet(JSON.stringify(set), { allowSecrets: true });
		expect(all.map(({ keyId }) => keyId)).toEqual(["a", "b", "s"]);
		expect(toPublicJwkSet(all).keys.map(({ kid }) => kid)).toEqual(["a", "b"]);
		expect(toPublicJwkSet(all).keys[0]?.x).toBe(vector.key.x);
		await expect(readJwkSet("{}")).rejects.toThrow("keys");
		expect(await supportsEd25519()).toBe(true);
	});

	test("does not repeat a secret in an error", async () => {
		for (const attempt of [
			createHmacKey("k", "hunter2"),
			createEd25519Signer("k", "hunter2"),
			createEd25519Key("k", "hunter2!"),
		]) {
			const error = await attempt.then(String, String);
			expect(error).toContain("Expected");
			expect(error).not.toContain("hunter2");
		}
	});

	test("fetches once for many requests and at most once a minute", async () => {
		let keys = [jwk("a")];
		const { set, state } = remote(() => keys);
		const first = await Promise.all(
			Array.from({ length: 10 }, () => set.find("a")),
		);
		expect(first.every((key) => key?.keyId === "a")).toBe(true);
		for (let index = 0; index < 50; index += 1) {
			expect(await set.find(`made-up-${index}`)).toBeUndefined();
		}
		expect(state.fetched).toBe(1);

		keys = [jwk("a"), jwk("next")];
		state.time = 59_999;
		expect(await set.find("next")).toBeUndefined();
		state.time = 60_000;
		expect((await set.find("next"))?.keyId).toBe("next");
		expect(state.fetched).toBe(2);
		state.time = 60_000 + 3_600_000;
		expect((await set.find("a"))?.keyId).toBe("a");
		expect(state.fetched).toBe(3);
	});

	test("a failing source is not asked on every request", async () => {
		const { set, state } = remote(() => 500);
		for (let index = 0; index < 20; index += 1) {
			expect(await set.find("a")).toBeUndefined();
		}
		expect(state.fetched).toBe(1);
	});
});
