/**
 * Node-only: the commit a build is made from. Not re-exported from the `lib`
 * barrel: import from `@padosoft/utilities/lib/build-commit`.
 */
import { execFileSync } from "node:child_process";

/** Runs git in a folder and returns its output. */
type RunGit = (args: readonly string[], cwd: string) => string;

/** What `resolveGitCommit` accepts. */
export interface ResolveGitCommitOptions {
	/** The folder git is asked about, usually the project's. */
	cwd: string;
	/** Where the build and CI commit variables are read. `process.env` by default. */
	env?: Readonly<Record<string, string | undefined>> | undefined;
	/** Runs git. Replaceable for tests. */
	runGit?: RunGit | undefined;
}

/** Finds the commit of a folder in the environment, then in its git. */
class GitCommitResolver {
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

	/** See `resolveGitCommit`. */
	resolve({
		cwd,
		env = process.env,
		runGit = this.gitCommand,
	}: ResolveGitCommitOptions): string | undefined {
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
		return commit && GitCommitResolver.sha.test(commit) ? commit : undefined;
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

const resolver = new GitCommitResolver();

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
 * extra: { gitCommit: resolveGitCommit({ cwd: __dirname }) }
 */
export const resolveGitCommit = (
	options: ResolveGitCommitOptions,
): string | undefined => resolver.resolve(options);
