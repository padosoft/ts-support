/**
 * Node-only git helpers. Not re-exported from the `lib` barrel:
 * import from `@padosoft/utilities/lib/git`.
 */
import { execFileSync } from "node:child_process";
import { runOrThrow } from "./process";

export interface GitOptions {
	/** Remote name. @default "origin" */
	remote?: string;
	cwd?: string;
}

/** Whether `refs/tags/<tag>` exists on the remote. */
export const remoteTagExists = (
	tag: string,
	{ remote = "origin", cwd }: GitOptions = {},
): boolean =>
	runOrThrow("git", ["ls-remote", "--tags", remote, `refs/tags/${tag}`], {
		cwd,
	}).trim().length > 0;

/** Creates an annotated tag on HEAD. */
export const createAnnotatedTag = (
	tag: string,
	message: string = tag,
	{ cwd }: GitOptions = {},
): void => {
	runOrThrow("git", ["tag", "-a", tag, "-m", message], { cwd });
};

/** Pushes a single tag to the remote. */
export const pushTag = (
	tag: string,
	{ remote = "origin", cwd }: GitOptions = {},
): void => {
	runOrThrow("git", ["push", remote, `refs/tags/${tag}`], { cwd });
};

/** Runs git in a folder and returns its output. */
type RunGit = (args: readonly string[], cwd: string) => string;

/** What `git.getCommit` accepts. */
export interface GetCommitOptions {
	/** The folder git is asked about. That of the process by default. */
	cwd?: string | undefined;
	/** Where the build and CI commit variables are read. `process.env` by default. */
	env?: Readonly<Record<string, string | undefined>> | undefined;
	/** Runs git. Replaceable for tests. */
	runGit?: RunGit | undefined;
}

/** What is asked of git as a whole rather than of a remote. */
class Git {
	/** A git SHA, short or full, lowercase. */
	private static readonly sha = /^[0-9a-f]{7,40}$/;

	/**
	 * The local commit of each folder, read once per process: a config that is
	 * evaluated on every request of a dev server would block it with two
	 * synchronous git calls each time.
	 */
	private readonly localCommits = new Map<string, string | undefined>();

	// An arrow property: it is the default `runGit`, passed by reference.
	private readonly gitCommand: RunGit = (args, cwd) =>
		execFileSync("git", args, {
			cwd,
			encoding: "utf8",
			stdio: ["ignore", "pipe", "ignore"],
			timeout: 5_000,
			windowsHide: true,
		}).trim();

	/**
	 * The commit a build or bundle is made from.
	 *
	 * In order:
	 * 1. `EAS_BUILD_GIT_COMMIT_HASH`, set on the EAS builder, where `.git` may be
	 *    missing;
	 * 2. `GITHUB_SHA`, set in GitHub Actions;
	 * 3. local `git rev-parse HEAD`, with `-dirty` when tracked files have
	 *    uncommitted changes. Only this path can tell, and it is read once per
	 *    folder and process.
	 *
	 * Never throws: without a commit it returns `undefined`.
	 *
	 * @example
	 * extra: { gitCommit: git.getCommit({ cwd: __dirname }) }
	 */
	getCommit({
		cwd = process.cwd(),
		env = process.env,
		runGit = this.gitCommand,
	}: GetCommitOptions = {}): string | undefined {
		return this.fromEnvironment(env) ?? this.fromGit(cwd, runGit);
	}

	private fromEnvironment(
		env: Readonly<Record<string, string | undefined>>,
	): string | undefined {
		return (
			this.normalize(env["EAS_BUILD_GIT_COMMIT_HASH"]) ??
			this.normalize(env["GITHUB_SHA"])
		);
	}

	/** The value as a SHA, when it is one. */
	private normalize(value: string | undefined): string | undefined {
		const commit = value?.trim().toLowerCase();
		return commit && Git.sha.test(commit) ? commit : undefined;
	}

	/** Only the real git is cached: a replacement is asked every time. */
	private fromGit(cwd: string, runGit: RunGit): string | undefined {
		if (runGit !== this.gitCommand) return this.read(cwd, runGit);

		if (!this.localCommits.has(cwd)) {
			this.localCommits.set(cwd, this.read(cwd, runGit));
		}
		return this.localCommits.get(cwd);
	}

	/** The `HEAD` of a folder, with `-dirty` when tracked files have changes. */
	private read(cwd: string, runGit: RunGit): string | undefined {
		let head: string | undefined;
		try {
			head = this.normalize(runGit(["rev-parse", "HEAD"], cwd));
		} catch {
			return undefined;
		}
		if (!head) return undefined;

		try {
			const changes = runGit(
				["status", "--porcelain", "--untracked-files=no"],
				cwd,
			);
			return changes.trim().length > 0 ? `${head}-dirty` : head;
		} catch {
			// The commit is known, the state of the tree is not.
			return head;
		}
	}
}

/** The git of this machine. */
export const git: Git = new Git();
