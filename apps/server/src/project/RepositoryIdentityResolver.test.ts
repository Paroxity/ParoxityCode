// oxlint-disable effecttsgo/node-builtin-import -- realpathSync.native resolves Windows 8.3 short names, which the Effect realPath does not.
import * as NodeFS from "node:fs";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as TestClock from "effect/testing/TestClock";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import { vi } from "vite-plus/test";

import * as ProcessRunner from "../processRunner.ts";
import type * as VcsDriver from "../vcs/VcsDriver.ts";
import * as VcsDriverRegistry from "../vcs/VcsDriverRegistry.ts";
import { createJjRepo, JJ_AVAILABLE, runJj } from "../vcs/testing/JjTestSupport.ts";
import * as RepositoryIdentityResolver from "./RepositoryIdentityResolver.ts";

const markerStatInterceptor = vi.hoisted(() => ({
  failPath: null as string | null,
  errorCode: "EACCES",
}));

vi.mock("node:fs", async (importOriginal) => {
  const actual = await importOriginal<typeof NodeFS>();
  return {
    ...actual,
    statSync: (...args: Parameters<typeof actual.statSync>) => {
      if (args[0] === markerStatInterceptor.failPath) {
        throw Object.assign(new Error("marker stat failed"), {
          code: markerStatInterceptor.errorCode,
        });
      }
      return actual.statSync(...args);
    },
  };
});

const normalizeResolvedPath = (value: string) => value.replaceAll("\\", "/");

const git = (cwd: string, args: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    const processRunner = yield* ProcessRunner.ProcessRunner;
    return yield* processRunner.run({
      command: "git",
      args: ["-C", cwd, ...args],
    });
  }).pipe(Effect.provide(ProcessRunner.layer));

// Detects no jj repository unless a test provides its own registry.
const layerPlatform = Layer.mergeAll(
  NodeServices.layer,
  NodeCrypto.layer,
  Layer.mock(VcsDriverRegistry.VcsDriverRegistry)({ detect: () => Effect.succeed(null) }),
);

it.layer(layerPlatform)("RepositoryIdentityResolverLive", (it) => {
  it.effect("does not inherit an ancestor jj identity for a missing cwd", () =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const root = yield* fileSystem.makeTempDirectoryScoped({
        prefix: "t3-repository-identity-missing-cwd-",
      });
      yield* fileSystem.makeDirectory(path.join(root, ".jj", "repo"), { recursive: true });
      const cwd = path.join(root, "deleted");
      expect(RepositoryIdentityResolver.resolveRepositoryRootFromMarkers(cwd)).toBeNull();
      const resolver = yield* RepositoryIdentityResolver.make();
      expect(yield* resolver.resolve(cwd)).toBeNull();
    }).pipe(Effect.provide(ProcessRunner.layer)),
  );

  it.effect.each(["ENOENT", "ENOTDIR"])(
    "continues to the parent when a jj marker stat fails with %s",
    (code) =>
      Effect.gen(function* () {
        const fileSystem = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const root = yield* fileSystem.realPath(
          yield* fileSystem.makeTempDirectoryScoped({
            prefix: "t3-repository-identity-marker-absent-",
          }),
        );
        yield* fileSystem.makeDirectory(path.join(root, ".jj", "repo"), { recursive: true });
        const nested = path.join(root, "nested");
        yield* fileSystem.makeDirectory(nested);
        markerStatInterceptor.failPath = path.join(nested, ".jj");
        markerStatInterceptor.errorCode = code;
        try {
          expect(RepositoryIdentityResolver.resolveRepositoryRootFromMarkers(nested)).toBe(root);
        } finally {
          markerStatInterceptor.failPath = null;
        }
      }),
  );

  it.effect("normalizes equivalent GitHub remotes into a stable repository identity", () =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const cwd = yield* fileSystem.makeTempDirectoryScoped({
        prefix: "t3-repository-identity-test-",
      });

      yield* git(cwd, ["init"]);
      yield* git(cwd, ["remote", "add", "origin", "git@github.com:T3Tools/t3code.git"]);

      const resolver = yield* RepositoryIdentityResolver.RepositoryIdentityResolver;
      const identity = yield* resolver.resolve(cwd);
      // Native realpath matches git's long paths when Windows temp dirs use 8.3 names.
      const resolvedIdentityRoot =
        identity?.rootPath === undefined ? "" : NodeFS.realpathSync.native(identity.rootPath);
      const resolvedCwd = NodeFS.realpathSync.native(cwd);

      expect(identity).not.toBeNull();
      expect(identity?.canonicalKey).toBe("github.com/t3tools/t3code");
      expect(normalizeResolvedPath(resolvedIdentityRoot)).toBe(normalizeResolvedPath(resolvedCwd));
      expect(identity?.displayName).toBe("T3Tools/t3code");
      expect(identity?.provider).toBe("github");
      expect(identity?.owner).toBe("T3Tools");
      expect(identity?.name).toBe("t3code");
      expect(yield* resolver.resolve(path.join(cwd, ".git"))).toBeNull();
    }).pipe(Effect.provide(RepositoryIdentityResolver.layer)),
  );

  it.effect("keys a remote behind an SSH host alias by the host ssh config resolves it to", () =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const aliasDir = yield* fileSystem.makeTempDirectoryScoped({
        prefix: "t3-repository-identity-ssh-alias-test-",
      });
      const plainDir = yield* fileSystem.makeTempDirectoryScoped({
        prefix: "t3-repository-identity-ssh-plain-test-",
      });

      yield* git(aliasDir, ["init"]);
      yield* git(aliasDir, ["remote", "add", "origin", "git@github.com-personal:owner/repo.git"]);
      yield* git(plainDir, ["init"]);
      yield* git(plainDir, ["remote", "add", "origin", "git@github.com:owner/repo.git"]);

      const runner = yield* ProcessRunner.ProcessRunner;
      // Stands in for `Host github.com-personal` / `HostName github.com` in ~/.ssh/config.
      const resolver = yield* RepositoryIdentityResolver.make().pipe(
        Effect.provideService(ProcessRunner.ProcessRunner, {
          run: (input) =>
            input.command === "ssh" && input.args.includes("-G")
              ? Effect.succeed({
                  stdout: input.args.some((arg) => arg.includes("github.com-personal"))
                    ? "user git\nhostname github.com\nport 22\n"
                    : `hostname ${input.args.at(-1) ?? ""}\nport 22\n`,
                  stderr: "",
                  code: ChildProcessSpawner.ExitCode(0),
                  timedOut: false,
                  stdoutTruncated: false,
                  stderrTruncated: false,
                  stdoutInvalidUtf8: false,
                  stderrInvalidUtf8: false,
                })
              : runner.run(input),
        }),
      );

      const aliasIdentity = yield* resolver.resolve(aliasDir);
      const plainIdentity = yield* resolver.resolve(plainDir);

      expect(plainIdentity?.canonicalKey).toBe("github.com/owner/repo");
      expect(aliasIdentity?.canonicalKey).toBe(plainIdentity?.canonicalKey);
      expect(aliasIdentity?.locator.remoteUrl).toBe("git@github.com-personal:owner/repo.git");
    }).pipe(Effect.provide(ProcessRunner.layer)),
  );

  it.effect("keeps a login embedded in a remote URL out of the identity", () =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const cwd = yield* fileSystem.makeTempDirectoryScoped({
        prefix: "t3-repository-identity-credentials-test-",
      });

      yield* git(cwd, ["init"]);
      yield* git(cwd, [
        "remote",
        "add",
        "origin",
        "https://me:origin-secret@github.com/me/t3code.git",
      ]);
      yield* git(cwd, [
        "remote",
        "add",
        "upstream",
        "https://x-access-token:upstream-secret@github.com/T3Tools/t3code.git?token=query-secret",
      ]);

      const resolver = yield* RepositoryIdentityResolver.RepositoryIdentityResolver;
      const identity = yield* resolver.resolve(cwd);
      expect(identity?.locator.remoteUrl).toBe("https://github.com/T3Tools/t3code.git");
      expect(identity?.origin?.remoteUrl).toBe("https://github.com/me/t3code.git");
      expect(JSON.stringify(identity)).not.toContain("secret");
    }).pipe(Effect.provide(RepositoryIdentityResolver.layer)),
  );

  it.effect("follows Git past remote URLs that an empty url value cleared", () =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const cwd = yield* fileSystem.makeTempDirectoryScoped({
        prefix: "t3-repository-identity-cleared-url-test-",
      });

      yield* git(cwd, ["init"]);
      yield* git(cwd, ["remote", "add", "origin", "https://github.com/old-owner/old-repo.git"]);
      yield* git(cwd, ["config", "--add", "remote.origin.url", ""]);
      yield* git(cwd, [
        "config",
        "--add",
        "remote.origin.url",
        "https://github.com/T3Tools/t3code.git",
      ]);
      yield* git(cwd, ["config", "url.https://mirror.example/.insteadOf", "https://github.com/"]);
      // Git 2.46+ treats the empty value as a reset; older Git still fetches from the first URL.
      const fetchUrl = (yield* git(cwd, ["remote", "get-url", "origin"])).stdout;

      const resolver = yield* RepositoryIdentityResolver.RepositoryIdentityResolver;
      const identity = yield* resolver.resolve(cwd);
      expect(identity?.canonicalKey).toBe(
        fetchUrl.includes("/old-owner/")
          ? "github.com/old-owner/old-repo"
          : "github.com/t3tools/t3code",
      );
    }).pipe(Effect.provide(RepositoryIdentityResolver.layer)),
  );

  it.effect("returns the git top-level root path when resolving from a nested workspace", () =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const tempDir = yield* fileSystem.makeTempDirectoryScoped({
        prefix: "t3-repository-identity-nested-root-test-",
      });
      const repoRoot = path.join(tempDir, "repo");
      const nestedWorkspace = path.join(repoRoot, "packages", "web");

      yield* fileSystem.makeDirectory(nestedWorkspace, { recursive: true });
      yield* git(repoRoot, ["init"]);
      yield* git(repoRoot, ["remote", "add", "origin", "git@github.com:T3Tools/t3code.git"]);

      const resolver = yield* RepositoryIdentityResolver.RepositoryIdentityResolver;
      const identity = yield* resolver.resolve(nestedWorkspace);
      const resolvedIdentityRoot =
        identity?.rootPath === undefined ? "" : NodeFS.realpathSync.native(identity.rootPath);
      const resolvedRepoRoot = NodeFS.realpathSync.native(repoRoot);

      expect(identity).not.toBeNull();
      expect(identity?.canonicalKey).toBe("github.com/t3tools/t3code");
      expect(normalizeResolvedPath(resolvedIdentityRoot)).toBe(
        normalizeResolvedPath(resolvedRepoRoot),
      );
    }).pipe(Effect.provide(RepositoryIdentityResolver.layer)),
  );

  it.effect(
    "returns null for non-git, missing and no-remote folders, probing only what can exist",
    () =>
      Effect.gen(function* () {
        const fileSystem = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const nonGitDir = yield* fileSystem.makeTempDirectoryScoped({
          prefix: "t3-repository-identity-non-git-",
        });
        const gitDir = yield* fileSystem.makeTempDirectoryScoped({
          prefix: "t3-repository-identity-no-remote-",
        });

        yield* git(gitDir, ["init"]);

        const runner = yield* ProcessRunner.ProcessRunner;
        const runs: Array<ReadonlyArray<string>> = [];
        const resolver = yield* RepositoryIdentityResolver.make().pipe(
          Effect.provideService(ProcessRunner.ProcessRunner, {
            run: (input) =>
              Effect.suspend(() => {
                runs.push(input.args);
                return runner.run(input);
              }),
          }),
        );
        const bareProbes = () =>
          runs.filter((args) => args.some((arg) => arg.startsWith("--git-dir=")));

        expect(yield* resolver.resolve(path.join(nonGitDir, "deleted"))).toBeNull();
        expect(runs).toEqual([]);

        expect(yield* resolver.resolve(nonGitDir)).toBeNull();
        expect(bareProbes()).toEqual([]);

        expect(yield* resolver.resolve(gitDir)).toBeNull();
      }).pipe(Effect.provide(ProcessRunner.layer)),
  );

  it.effect("keeps a no-remote miss across sweeps until a config file behind it changes", () =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const makeRepository = Effect.fnUntraced(function* (name: string) {
        const dir = yield* fileSystem.makeTempDirectoryScoped({
          prefix: `t3-repository-identity-${name}-`,
        });
        yield* git(dir, ["init"]);
        return dir;
      });
      const localDir = yield* makeRepository("local");
      const worktreeConfigDir = yield* makeRepository("worktree-config");
      yield* git(worktreeConfigDir, ["config", "extensions.worktreeConfig", "true"]);
      const globalDir = yield* makeRepository("global");
      const includedDir = yield* makeRepository("included");
      const includedConfig = path.join(includedDir, "remotes.gitconfig");
      yield* fileSystem.writeFileString(includedConfig, "");
      yield* git(includedDir, ["config", "include.path", includedConfig]);
      // Keeps the developer's own Git config out; the global file starts out missing.
      const globalConfig = path.join(globalDir, "home.gitconfig");

      const runner = yield* ProcessRunner.ProcessRunner;
      const runs: Array<ReadonlyArray<string>> = [];
      const resolver = yield* RepositoryIdentityResolver.make().pipe(
        Effect.provideService(ProcessRunner.ProcessRunner, {
          run: (input) =>
            Effect.suspend(() => {
              runs.push(input.args);
              return runner.run({
                ...input,
                env: { ...input.env, GIT_CONFIG_GLOBAL: globalConfig, GIT_CONFIG_NOSYSTEM: "1" },
              });
            }),
        }),
      );
      const repositories = [localDir, worktreeConfigDir, globalDir, includedDir];
      const sweep = Effect.forEach(repositories, (dir) => resolver.resolve(dir));

      expect(yield* sweep).toEqual([null, null, null, null]);

      // The stamp cannot cover an included file, so that repository alone asks Git again, with
      // the same two processes as before.
      runs.length = 0;
      yield* TestClock.adjust("2 minutes");
      expect(yield* sweep).toEqual([null, null, null, null]);
      expect(runs.map((args) => args[2])).toEqual(["remote", "config"]);

      yield* git(localDir, ["remote", "add", "origin", "git@github.com:T3Tools/local.git"]);
      yield* git(worktreeConfigDir, [
        "config",
        "--worktree",
        "remote.origin.url",
        "git@github.com:T3Tools/worktree.git",
      ]);
      yield* git(globalDir, [
        "config",
        "--file",
        globalConfig,
        `includeIf.gitdir:${path.join(yield* fileSystem.realPath(globalDir), ".git")}.path`,
        includedConfig,
      ]);
      yield* git(includedDir, [
        "config",
        "--file",
        includedConfig,
        "remote.origin.url",
        "git@github.com:T3Tools/included.git",
      ]);
      yield* TestClock.adjust("2 minutes");
      expect((yield* sweep).map((identity) => identity?.canonicalKey)).toEqual([
        "github.com/t3tools/local",
        "github.com/t3tools/worktree",
        "github.com/t3tools/included",
        "github.com/t3tools/included",
      ]);
    }).pipe(Effect.provide(ProcessRunner.layer)),
  );

  it.effect("retries a no-remote miss when Git names a relative global config file", () =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const cwd = yield* fileSystem.makeTempDirectoryScoped({
        prefix: "t3-repository-identity-relative-global-",
      });
      yield* git(cwd, ["init"]);

      // Git reads a relative path from the folder it runs in, not from the server's.
      const env = { GIT_CONFIG_GLOBAL: "custom.gitconfig", GIT_CONFIG_NOSYSTEM: "1" };
      const runner = yield* ProcessRunner.ProcessRunner;
      const resolver = yield* RepositoryIdentityResolver.make().pipe(
        Effect.provideService(ProcessRunner.ProcessRunner, {
          run: (input) => runner.run({ ...input, env: { ...input.env, ...env } }),
        }),
      );
      expect(yield* resolver.resolve(cwd)).toBeNull();

      yield* runner.run({
        command: "git",
        args: [
          "-C",
          cwd,
          "config",
          "--global",
          "remote.origin.url",
          "git@github.com:T3Tools/t3code.git",
        ],
        env: { ...process.env, ...env },
      });
      yield* TestClock.adjust("2 minutes");
      expect((yield* resolver.resolve(cwd))?.canonicalKey).toBe("github.com/t3tools/t3code");
    }).pipe(Effect.provide(ProcessRunner.layer)),
  );

  it.effect.each(["add", "replace"] as const)(
    "refreshes the primary upstream after %s before cache expiry",
    (change) =>
      Effect.gen(function* () {
        const fileSystem = yield* FileSystem.FileSystem;
        const cwd = yield* fileSystem.makeTempDirectoryScoped({
          prefix: "t3-repository-identity-upstream-test-",
        });

        yield* git(cwd, ["init"]);
        yield* git(cwd, ["remote", "add", "origin", "git@github.com:julius/t3code.git"]);
        if (change === "replace") {
          yield* git(cwd, ["remote", "add", "upstream", "git@github.com:T3Tools/previous.git"]);
        }

        const resolver = yield* RepositoryIdentityResolver.RepositoryIdentityResolver;
        const initialIdentity = yield* resolver.resolve(cwd);
        expect(initialIdentity?.canonicalKey).toBe(
          change === "add" ? "github.com/julius/t3code" : "github.com/t3tools/previous",
        );

        yield* git(cwd, [
          "remote",
          change === "add" ? "add" : "set-url",
          "upstream",
          "git@github.com:T3Tools/t3code.git",
        ]);
        expect(yield* resolver.resolve(cwd)).toEqual(initialIdentity);
        const identity = yield* resolver.resolve(cwd, { refresh: true });

        expect(identity).not.toBeNull();
        expect(identity?.locator.remoteName).toBe("upstream");
        expect(identity?.canonicalKey).toBe("github.com/t3tools/t3code");
        expect(identity?.displayName).toBe("T3Tools/t3code");
        expect(yield* resolver.resolve(cwd)).toEqual(identity);
      }).pipe(Effect.provide(RepositoryIdentityResolver.layer)),
  );

  it.effect("reports a fork's own remote as origin next to the upstream identity", () =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const cwd = yield* fileSystem.makeTempDirectoryScoped({
        prefix: "t3-repository-identity-fork-test-",
      });

      yield* git(cwd, ["init"]);
      yield* git(cwd, ["remote", "add", "origin", "git@github.com:julius/t3code-fork.git"]);
      yield* git(cwd, ["remote", "add", "upstream", "git@github.com:T3Tools/t3code.git"]);

      const resolver = yield* RepositoryIdentityResolver.RepositoryIdentityResolver;
      const identity = yield* resolver.resolve(cwd);

      expect(identity?.canonicalKey).toBe("github.com/t3tools/t3code");
      expect(identity?.displayName).toBe("T3Tools/t3code");
      expect(identity?.origin).toEqual({
        canonicalKey: "github.com/julius/t3code-fork",
        remoteUrl: "git@github.com:julius/t3code-fork.git",
        displayName: "julius/t3code-fork",
      });
    }).pipe(Effect.provide(RepositoryIdentityResolver.layer)),
  );

  it.effect("uses the fork as the identity when gh repo set-default points at it", () =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const cwd = yield* fileSystem.makeTempDirectoryScoped({
        prefix: "t3-repository-identity-gh-default-test-",
      });

      yield* git(cwd, ["init"]);
      yield* git(cwd, ["remote", "add", "origin", "git@github.com:julius/t3code-fork.git"]);
      yield* git(cwd, ["remote", "add", "upstream", "git@github.com:T3Tools/t3code.git"]);
      yield* git(cwd, ["config", "remote.origin.gh-resolved", "base"]);

      const resolver = yield* RepositoryIdentityResolver.RepositoryIdentityResolver;
      const identity = yield* resolver.resolve(cwd);

      expect(identity?.canonicalKey).toBe("github.com/julius/t3code-fork");
      expect(identity?.locator.remoteName).toBe("origin");
    }).pipe(Effect.provide(RepositoryIdentityResolver.layer)),
  );

  it.effect("uses the last remote path segment as the repository name for nested groups", () =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const cwd = yield* fileSystem.makeTempDirectoryScoped({
        prefix: "t3-repository-identity-nested-group-test-",
      });

      yield* git(cwd, ["init"]);
      yield* git(cwd, ["remote", "add", "origin", "git@gitlab.com:T3Tools/platform/t3code.git"]);

      const resolver = yield* RepositoryIdentityResolver.RepositoryIdentityResolver;
      const identity = yield* resolver.resolve(cwd);

      expect(identity).not.toBeNull();
      expect(identity?.canonicalKey).toBe("gitlab.com/t3tools/platform/t3code");
      expect(identity?.displayName).toBe("T3Tools/platform/t3code");
      expect(identity?.owner).toBe("T3Tools");
      expect(identity?.name).toBe("t3code");
    }).pipe(Effect.provide(RepositoryIdentityResolver.layer)),
  );

  // A stalled filesystem (a FUSE mount, a slow disk) makes Git time out. That says nothing about
  // the repository, so it must not read as a confirmed "no identity" that splits a project group.
  it.effect.each([["rev-parse"], ["remote"]] as const)(
    "does not report a timed-out git %s as a resolved folder without a repository",
    ([stalledCommand]) =>
      Effect.gen(function* () {
        const fileSystem = yield* FileSystem.FileSystem;
        const cwd = yield* fileSystem.makeTempDirectoryScoped({
          prefix: "t3-repository-identity-timeout-test-",
        });
        yield* git(cwd, ["init"]);
        yield* git(cwd, ["remote", "add", "origin", "git@github.com:T3Tools/t3code.git"]);

        const runner = yield* ProcessRunner.ProcessRunner;
        let stalled = false;
        const resolver = yield* RepositoryIdentityResolver.make().pipe(
          Effect.provideService(ProcessRunner.ProcessRunner, {
            run: (input) =>
              stalled && input.command === "git" && input.args.includes(stalledCommand)
                ? Effect.succeed({
                    stdout: "",
                    stderr: "",
                    code: null,
                    timedOut: true,
                    stdoutTruncated: false,
                    stderrTruncated: false,
                    stdoutInvalidUtf8: false,
                    stderrInvalidUtf8: false,
                  })
                : runner.run(input),
          }),
        );

        const resolved = yield* resolver.resolve(cwd);
        expect(resolved?.canonicalKey).toBe("github.com/t3tools/t3code");

        stalled = true;
        const exit = yield* Effect.exit(resolver.resolve(cwd, { refresh: true }));

        expect(
          Exit.isSuccess(exit) && exit.value === null,
          "a Git timeout should not succeed as a confirmed null identity",
        ).toBe(false);
      }).pipe(Effect.provide(ProcessRunner.layer)),
  );

  it.effect.each(["bare clone", "dot-bare"] as const)(
    "keeps a nested %s from inheriting an ancestor jj identity",
    (layout) =>
      Effect.gen(function* () {
        const fileSystem = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const root = yield* fileSystem.makeTempDirectoryScoped({
          prefix: "t3-repository-identity-nested-bare-",
        });
        yield* fileSystem.makeDirectory(path.join(root, ".jj", "repo"), { recursive: true });
        const nested = path.join(root, "nested");
        yield* fileSystem.makeDirectory(nested);
        const bareGitDir = layout === "dot-bare" ? path.join(nested, ".bare") : nested;
        yield* git(nested, ["init", "--bare", bareGitDir]);
        if (layout === "dot-bare") {
          yield* fileSystem.writeFileString(path.join(nested, ".git"), "gitdir: ./.bare\n");
        }
        yield* git(nested, [
          "--git-dir",
          bareGitDir,
          "remote",
          "add",
          "origin",
          "git@github.com:T3Tools/nested.git",
        ]);

        const resolver = yield* RepositoryIdentityResolver.RepositoryIdentityResolver;
        const projectRoots = layout === "dot-bare" ? [nested, bareGitDir] : [nested];
        for (const projectRoot of projectRoots) {
          expect(
            RepositoryIdentityResolver.resolveRepositoryRootFromMarkers(projectRoot),
          ).toBeNull();
          const identity = yield* resolver.resolve(projectRoot);
          expect(identity?.canonicalKey).toBe("github.com/t3tools/nested");
          const resolvedIdentityRoot =
            identity?.rootPath === undefined ? "" : NodeFS.realpathSync.native(identity.rootPath);
          expect(normalizeResolvedPath(resolvedIdentityRoot)).toBe(
            normalizeResolvedPath(NodeFS.realpathSync.native(bareGitDir)),
          );
        }
      }).pipe(Effect.provide(RepositoryIdentityResolver.layer)),
  );

  it.effect.skipIf(!JJ_AVAILABLE)(
    "keeps a Git worktree nested under a Jujutsu root on the Git path",
    () =>
      Effect.gen(function* () {
        const fileSystem = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const base = yield* fileSystem.realPath(
          yield* fileSystem.makeTempDirectoryScoped({ prefix: "t3-repository-identity-nested-" }),
        );
        const jjRoot = path.join(base, "outer");
        yield* fileSystem.makeDirectory(jjRoot, { recursive: true });
        yield* createJjRepo(jjRoot);
        yield* git(jjRoot, ["remote", "add", "origin", "git@github.com:T3Tools/outer.git"]);

        const nested = path.join(jjRoot, "nested");
        yield* fileSystem.makeDirectory(nested, { recursive: true });
        yield* git(nested, ["init"]);
        yield* git(nested, ["remote", "add", "origin", "git@github.com:T3Tools/nested.git"]);

        const resolver = yield* RepositoryIdentityResolver.RepositoryIdentityResolver;
        const identity = yield* resolver.resolve(nested);

        expect(identity?.canonicalKey).toBe("github.com/t3tools/nested");
      }).pipe(Effect.provide(RepositoryIdentityResolver.layer)),
  );

  it.effect(
    "resolves marker identity from the real directory, not a symlink's lexical parent",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const base = yield* fs.makeTempDirectoryScoped({ prefix: "t3-marker-realpath-" });
        const root = path.join(base, "repository");
        const nested = path.join(root, "nested");
        const aliasParent = path.join(base, "elsewhere");
        const alias = path.join(aliasParent, "linked");
        yield* fs.makeDirectory(path.join(root, ".jj", "repo"), { recursive: true });
        yield* fs.makeDirectory(nested);
        yield* fs.makeDirectory(aliasParent);
        yield* fs.symlink(nested, alias);
        expect(RepositoryIdentityResolver.resolveRepositoryRootFromMarkers(alias)).toBe(
          yield* fs.realPath(root),
        );
      }),
  );

  it.effect.each(
    ["EACCES", "EPERM", "EIO", "ELOOP", "UNKNOWN"].flatMap((code) =>
      [".jj", ".jj/repo"].map((marker) => ({ code, marker })),
    ),
  )(
    "preserves Git discovery unless $marker establishes a jj workspace ($code)",
    ({ code, marker }) =>
      Effect.gen(function* () {
        const fileSystem = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const root = yield* fileSystem.realPath(
          yield* fileSystem.makeTempDirectoryScoped({
            prefix: "t3-repository-identity-marker-error-",
          }),
        );
        yield* fileSystem.makeDirectory(path.join(root, ".jj", "repo"), { recursive: true });
        const nested = path.join(root, "nested");
        yield* fileSystem.makeDirectory(path.join(nested, ".jj"), { recursive: true });
        const calls: Array<ReadonlyArray<string>> = [];
        const processRunner = Layer.succeed(ProcessRunner.ProcessRunner, {
          run: (input) =>
            Effect.sync(() => {
              calls.push(input.args);
              return {
                stdout: input.args.includes("rev-parse")
                  ? `${root}\n`
                  : "origin\tgit@github.com:T3Tools/parent.git (fetch)\n",
                stderr: "",
                code: ChildProcessSpawner.ExitCode(0),
                timedOut: false,
                stdoutTruncated: false,
                stderrTruncated: false,
                stdoutInvalidUtf8: false,
                stderrInvalidUtf8: false,
              };
            }),
        });
        markerStatInterceptor.failPath = path.join(nested, marker);
        markerStatInterceptor.errorCode = code;
        try {
          const resolver = yield* RepositoryIdentityResolver.make().pipe(
            Effect.provide([
              processRunner,
              Layer.mock(VcsDriverRegistry.VcsDriverRegistry)({
                detect: () =>
                  Effect.succeed({
                    kind: "jj" as const,
                    repository: {
                      kind: "jj" as const,
                      rootPath: nested,
                      metadataPath: ".jj",
                      freshness: {
                        source: "live-local" as const,
                        observedAt: DateTime.makeUnsafe(0),
                        expiresAt: Option.none(),
                      },
                    },
                    driver: {} as VcsDriver.VcsDriver["Service"],
                  }),
              }),
            ]),
          );
          const identity = yield* resolver.resolve(nested);
          expect(identity?.canonicalKey).toBe("github.com/t3tools/parent");
          expect(identity?.rootPath).toBe(marker === ".jj" ? root : nested);
          const identityRoot = marker === ".jj" ? root : nested;
          expect(calls).toEqual([
            ...(marker === ".jj" ? [["-C", nested, "rev-parse", "--show-toplevel"]] : []),
            ["-C", identityRoot, "remote", "-v"],
            [
              "-C",
              identityRoot,
              "config",
              "--get-regexp",
              "^(remote\\..*\\.(url|gh-resolved)|include(if\\..*)?\\.path)$",
            ],
          ]);
        } finally {
          markerStatInterceptor.failPath = null;
        }
      }),
  );

  it.effect.skipIf(!JJ_AVAILABLE)(
    "resolves a secondary Jujutsu workspace through the main workspace root",
    () =>
      Effect.gen(function* () {
        const fileSystem = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const base = yield* fileSystem.realPath(
          yield* fileSystem.makeTempDirectoryScoped({
            prefix: "t3-repository-identity-jj-test-",
          }),
        );
        const root = path.join(base, "project");
        yield* fileSystem.makeDirectory(root, { recursive: true });
        yield* createJjRepo(root);
        yield* git(root, ["remote", "add", "origin", "git@github.com:T3Tools/t3code.git"]);
        yield* fileSystem.writeFileString(path.join(root, "seed.txt"), "seed\n");
        yield* runJj(root, ["commit", "-m", "seed"]);
        const workspace = path.join(base, "thread");
        yield* runJj(root, ["workspace", "add", "--name", "t3-thread", workspace]);

        const resolver = yield* RepositoryIdentityResolver.RepositoryIdentityResolver;
        const identity = yield* resolver.resolve(workspace);

        expect(identity).not.toBeNull();
        expect(identity?.canonicalKey).toBe("github.com/t3tools/t3code");
        expect(normalizeResolvedPath(identity?.rootPath ?? "")).toBe(normalizeResolvedPath(root));
      }).pipe(Effect.provide(RepositoryIdentityResolver.layer)),
  );
});
