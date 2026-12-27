import { expect, test } from "bun:test";
import type { StandardSchemaV1 } from "@standard-schema/spec";
import { z } from "zod";

import { type ApprovalFollow, defineAgentApproval } from "../src/index";

const follow: ApprovalFollow = {
	approved: "approved",
	operation: "operation_url",
	pending: "pending",
	status: "status",
};
const proposal = z.object({
	operation_url: z.string().nullable(),
	status: z.enum(["pending", "approved", "rejected"]),
});

const define =
	(body: StandardSchemaV1, changes: Partial<ApprovalFollow> = {}) =>
	() =>
		defineAgentApproval({ body, follow: { ...follow, ...changes } });

test("how to follow a proposal is kept with its definition", () => {
	expect(defineAgentApproval({ body: proposal, follow }).def.follow).toEqual(
		follow,
	);
});

test("follow must name fields of the proposal", () => {
	expect(define(proposal, { status: "state" })).toThrow('"state"');
	expect(define(proposal, { operation: "job" })).toThrow('"job"');
});

test("follow needs two different values that the status allows", () => {
	expect(define(proposal, { pending: "approved" })).toThrow("differ");
	expect(define(proposal, { approved: "done" })).toThrow('"done"');
	expect(define(proposal, { pending: "waiting" })).toThrow('"waiting"');
	const flag = z.object({ operation_url: z.string(), status: z.boolean() });
	expect(define(flag)).toThrow('"approved"');
	const one = z.object({
		operation_url: z.string(),
		status: z.literal("pending"),
	});
	expect(define(one)).toThrow('"approved"');
});

test("unions, references and free strings are read", () => {
	const variants = z.discriminatedUnion("status", [
		z.object({ status: z.literal("pending") }),
		z.object({ operation_url: z.string(), status: z.literal("approved") }),
	]);
	expect(define(variants)).not.toThrow();
	expect(define(variants, { pending: "waiting" })).toThrow('"waiting"');
	const named = z.enum(["pending", "approved"]).meta({ id: "ProposalStatus" });
	const referring = z.object({ operation_url: z.string(), status: named });
	expect(define(referring)).not.toThrow();
	expect(define(referring, { approved: "done" })).toThrow('"done"');
	const free = z.object({
		operation_url: z.string().optional(),
		status: z.string().nullable(),
	});
	expect(define(free)).not.toThrow();
});

test("what the JSON schema cannot show is accepted", () => {
	const opaque: StandardSchemaV1 = {
		"~standard": {
			validate: (value) => ({ value }),
			vendor: "opaque",
			version: 1,
		},
	};
	expect(define(opaque)).not.toThrow();
	expect(define(z.record(z.string(), z.string()))).not.toThrow();
	expect(define(z.unknown())).not.toThrow();
	// The values are still checked against each other.
	expect(define(opaque, { pending: "approved" })).toThrow("differ");
});
