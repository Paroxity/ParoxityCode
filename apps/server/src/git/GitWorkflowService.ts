import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as FileSystem from "effect/FileSystem";

import { trimAsciiWhitespace } from "@t3tools/contracts/baseSchemas";
import {
  GitManagerError,
  GitCommandError,
  VcsUnsupportedOperationError,
  type VcsSwitchRefInput,
  type VcsSwitchRefResult,
  type VcsCreateRefInput,
  type VcsCreateRefResult,
  type VcsCreateWorktreeInput,
  type VcsCreateWorktreeResult,
  type VcsListRefsInput,
  type VcsListRefsResult,
  type GitManagerServiceError,
  type GitPreparePullRequestThreadInput,
  type GitPreparePullRequestThreadResult,
  type GitPullRequestRefInput,
  type VcsPullResult,
  type GitResolvePullRequestResult,
  type GitRunStackedActionInput,
  type GitRunStackedActionResult,
  type VcsStatusInput,
  type VcsStatusLocalResult,
  type VcsStatusRemoteResult,
  type VcsStatusResult,
} from "@t3tools/contracts/git";
import type { VcsError } from "@t3tools/contracts/vcs";

import * as JjWorkflow from "../jj/JjWorkflow.ts";
import * as GitManager from "./GitManager.ts";
import * as GitVcsDriver from "../vcs/GitVcsDriver.ts";
import * as JjVcsDriver from "../vcs/JjVcsDriver.ts";
import * as VcsDriverRegistry from "../vcs/VcsDriverRegistry.ts";
import { withGitActionLease, withGitCheckoutLease } from "../workspace/workspaceLease.ts";

export interface GitWorkflowCheckoutOptions {
  /** Runs inside the checkout lease before changing HEAD. */
  readonly beforeCheckout?: Effect.Effect<void, GitCommandError>;
}

/**
 * The workflow surface every VCS kind implements. `GitWorkflowService` routes by kind; the Git and
 * Jujutsu implementations both satisfy this type, so a future change to a shared signature fails to
 * compile in both lanes instead of silently drifting in one.
 */
export interface VcsWorkflowOps {
  readonly hasCommit: (input: {
    readonly cwd: string;
    readonly refName: string;
  }) => Effect.Effect<boolean, GitCommandError>;
  readonly hasRefNamed: (input: {
    readonly cwd: string;
    readonly refName: string;
  }) => Effect.Effect<boolean, GitCommandError>;
  readonly status: (
    input: VcsStatusInput,
  ) => Effect.Effect<VcsStatusResult, GitManagerServiceError>;
  readonly localStatus: (
    input: VcsStatusInput,
    options?: GitManager.GitLocalStatusOptions,
  ) => Effect.Effect<VcsStatusLocalResult, GitManagerServiceError>;
  readonly currentBranch: (cwd: string) => Effect.Effect<string | null, GitManagerServiceError>;
  readonly remoteStatus: (
    input: VcsStatusInput,
    options?: GitManager.GitRemoteStatusOptions,
  ) => Effect.Effect<VcsStatusRemoteResult | null, GitManagerServiceError>;
  /**
   * Shares repository reads across the status calls in `effect`, one refresh. A mutation must
   * start a new scope. Git has nothing to share, so its scope is `effect` itself.
   */
  readonly withRefreshScope: <A, E, R>(
    cwd: string,
    effect: Effect.Effect<A, E, R>,
  ) => Effect.Effect<A, E, R>;
  readonly invalidateLocalStatus: (cwd: string) => Effect.Effect<void, never>;
  readonly invalidateRemoteStatus: (cwd: string) => Effect.Effect<void, never>;
  readonly invalidateStatus: (cwd: string) => Effect.Effect<void, never>;
  readonly pullCurrentBranch: (cwd: string) => Effect.Effect<VcsPullResult, GitCommandError>;
  readonly runStackedAction: (
    input: GitRunStackedActionInput,
    options?: GitManager.GitRunStackedActionOptions,
  ) => Effect.Effect<GitRunStackedActionResult, GitManagerServiceError>;
  readonly resolvePullRequest: (
    input: GitPullRequestRefInput,
  ) => Effect.Effect<GitResolvePullRequestResult, GitManagerServiceError>;
  readonly preparePullRequestThread: (
    input: GitPreparePullRequestThreadInput,
  ) => Effect.Effect<GitPreparePullRequestThreadResult, GitManagerServiceError>;
  readonly listRefs: (input: VcsListRefsInput) => Effect.Effect<VcsListRefsResult, GitCommandError>;
  readonly createWorktree: (
    input: VcsCreateWorktreeInput,
    options?: GitVcsDriver.CreateWorktreeOptions,
  ) => Effect.Effect<VcsCreateWorktreeResult, GitCommandError>;
  readonly listLocalBranchNames: (cwd: string) => Effect.Effect<string[], GitCommandError>;
  readonly fetchRemote: (input: {
    readonly cwd: string;
    readonly remoteName: string;
    readonly refName?: string;
  }) => Effect.Effect<void, GitCommandError>;
  readonly remoteExists: (input: {
    readonly cwd: string;
    readonly remoteName: string;
  }) => Effect.Effect<boolean, GitCommandError>;
  readonly remoteBranchExists: (input: {
    readonly cwd: string;
    readonly remoteName: string;
    readonly refName: string;
  }) => Effect.Effect<boolean, GitCommandError>;
  readonly resolveRemoteTrackingCommit: (input: {
    readonly cwd: string;
    readonly refName: string;
    readonly fallbackRemoteName: string;
  }) => Effect.Effect<
    { readonly commitSha: string; readonly remoteRefName: string },
    GitCommandError
  >;
  readonly resolveWorktreeBaseRemote: GitVcsDriver.GitVcsDriver["Service"]["resolveWorktreeBaseRemote"];
  readonly fetchWorktreeBaseCommit: (input: {
    readonly cwd: string;
    readonly refName: string;
    readonly remote?: GitVcsDriver.GitWorktreeBaseRemote;
  }) => Effect.Effect<
    { readonly commitSha: string; readonly remoteRefName: string } | null,
    GitCommandError
  >;
  readonly removeWorktree: GitVcsDriver.GitVcsDriver["Service"]["removeWorktree"];
  readonly pruneWorktrees: GitVcsDriver.GitVcsDriver["Service"]["pruneWorktrees"];
  readonly deleteLocalBranch: (
    input: GitVcsDriver.GitDeleteLocalBranchInput,
  ) => Effect.Effect<void, GitCommandError>;
  readonly createRef: (
    input: VcsCreateRefInput,
  ) => Effect.Effect<VcsCreateRefResult, GitCommandError>;
  readonly switchRef: (
    input: VcsSwitchRefInput,
  ) => Effect.Effect<VcsSwitchRefResult, GitCommandError>;
  readonly renameBranch: (input: {
    readonly exactName?: boolean;
    readonly cwd: string;
    readonly oldBranch: string;
    readonly newBranch: string;
  }) => Effect.Effect<{ readonly branch: string }, GitManagerServiceError>;
}

type WorkflowKind = "git" | "jj";

/** Operations that can change HEAD. The router runs `beforeCheckout` for every kind, so no arm can drop it. */
type CheckoutOps = {
  readonly [Op in "preparePullRequestThread" | "createRef" | "switchRef"]: (
    input: Parameters<VcsWorkflowOps[Op]>[0],
    options?: GitWorkflowCheckoutOptions,
  ) => ReturnType<VcsWorkflowOps[Op]>;
};

/** Routes every workflow call to the driver that owns the directory it names. */
export class GitWorkflowService extends Context.Service<
  GitWorkflowService,
  Omit<VcsWorkflowOps, keyof CheckoutOps> &
    CheckoutOps & {
      /** The repository root for a supported repository (Git, or colocated jj), else null. */
      readonly repositoryRoot: (
        cwd: string,
      ) => Effect.Effect<string | null, GitManagerServiceError>;
      readonly providerCwd: (cwd: string) => Effect.Effect<string, GitManagerServiceError>;
      /** Pulls a clean default branch that is only behind; jj workspaces have none to pull. */
      readonly autoPullDefaultBranch: (
        cwd: string,
        expectedBranch: string,
      ) => Effect.Effect<
        VcsPullResult | "checkout-changed" | "not-on-default-branch" | "working-tree-changes",
        GitCommandError
      >;
      readonly committedBase: (cwd: string) => Effect.Effect<string | null, GitCommandError>;
      readonly listWorkspacePaths: (
        cwd: string,
      ) => Effect.Effect<ReadonlyArray<string>, GitCommandError>;
      readonly currentRefName: (
        cwd: string,
      ) => Effect.Effect<string | null, GitManagerServiceError>;
      readonly validateWorkspace: (
        projectCwd: string,
        workspacePath: string | null,
      ) => Effect.Effect<boolean, GitManagerServiceError>;
      readonly upstreamDivergence: (cwd: string) => Effect.Effect<
        {
          readonly refName: string;
          readonly aheadCount: number;
          readonly behindCount: number;
          readonly details: GitVcsDriver.GitRemoteStatusDetails;
        } | null,
        GitManagerServiceError
      >;
      readonly readStatusRefreshRefs: GitVcsDriver.GitVcsDriver["Service"]["readStatusRefreshRefs"];
      readonly readStatusPoll: GitVcsDriver.GitVcsDriver["Service"]["readStatusPoll"];
      readonly readRefSnapshot: GitVcsDriver.GitVcsDriver["Service"]["readRefSnapshot"];
      /** The checkout's own HEAD file, inside a linked worktree's admin directory when there is one. */
      readonly headPath: (cwd: string) => Effect.Effect<string | null, never>;
      readonly prepareWorktreeCheckout: GitVcsDriver.GitVcsDriver["Service"]["prepareWorktreeCheckout"];
      readonly updateWorktreeSubmodules: (input: {
        readonly cwd: string;
        readonly worktreePath: string;
      }) => Effect.Effect<void, GitCommandError>;
      readonly resolvePrimaryRemoteName: (cwd: string) => Effect.Effect<string, GitCommandError>;
      readonly resolvePublishedBranchRef: (
        cwd: string,
        branch: string,
      ) => Effect.Effect<string | null, GitCommandError>;
      readonly resolveDefaultBranchName: (
        cwd: string,
        remoteName: string,
      ) => Effect.Effect<string | null, GitCommandError>;
    }
>()("t3/git/GitWorkflowService") {}

function nonRepositoryLocalStatus(): VcsStatusLocalResult {
  return {
    isRepo: false,
    hasPrimaryRemote: false,
    isDefaultRef: false,
    refName: null,
    hasWorkingTreeChanges: false,
    workingTree: {
      files: [],
      insertions: 0,
      deletions: 0,
    },
  };
}

function nonRepositoryStatus(): VcsStatusResult {
  return {
    ...nonRepositoryLocalStatus(),
    hasUpstream: false,
    aheadCount: 0,
    behindCount: 0,
    aheadOfDefaultCount: 0,
    pr: null,
  };
}

function nonRepositoryListRefs(): VcsListRefsResult {
  return {
    refs: [],
    isRepo: false,
    hasPrimaryRemote: false,
    nextCursor: null,
    totalCount: 0,
  };
}

const detectionDetail = (cause: VcsError, fallback: string) =>
  cause._tag === "VcsRepositoryDetectionError" ? cause.detail : fallback;

type GitWorkflowManager = Pick<
  GitManager.GitManager["Service"],
  | "status"
  | "localStatus"
  | "remoteStatus"
  | "invalidateLocalStatus"
  | "invalidateRemoteStatus"
  | "invalidateStatus"
  | "resolvePullRequest"
  | "preparePullRequestThread"
  | "runStackedAction"
  | "createWorktree"
  | "prepareWorktreeCheckout"
  | "updateWorktreeSubmodules"
>;

const makeWithGitManager = Effect.fn("GitWorkflowService.makeWithGitManager")(function* (
  gitManager: GitWorkflowManager,
  jjWorkflow: JjWorkflow.JjWorkflow["Service"],
  jj: JjVcsDriver.JjVcsDriver["Service"],
) {
  const registry = yield* VcsDriverRegistry.VcsDriverRegistry;
  const git = yield* GitVcsDriver.GitVcsDriver;
  const fileSystem = yield* FileSystem.FileSystem;

  // Nested projects and path aliases must share the checkout's branch-mutation lease.
  const checkoutRoot = (rootPath: string) =>
    fileSystem.realPath(rootPath).pipe(Effect.orElseSucceed(() => rootPath));
  const withCheckoutLease = <A, E, R>(rootPath: string, effect: Effect.Effect<A, E, R>) =>
    checkoutRoot(rootPath).pipe(Effect.flatMap((cwd) => withGitCheckoutLease(cwd, effect)));

  // A T3 snapshot landing between a jj command's snapshot and its checkout leaves `@` divergent.
  const withJjCheckoutLease = <A, E, R>(cwd: string, effect: Effect.Effect<A, E, R>) =>
    jj.repoPaths(cwd).pipe(
      Effect.map((paths) => paths.workspaceRoot),
      Effect.orElseSucceed(() => cwd),
      Effect.flatMap((workspaceRoot) => withCheckoutLease(workspaceRoot, effect)),
    );

  const guarded = <A, E, R>(
    options: GitWorkflowCheckoutOptions | undefined,
    checkout: Effect.Effect<A, E, R>,
  ) => (options?.beforeCheckout ?? Effect.void).pipe(Effect.andThen(checkout));

  type WorkflowHandle = VcsDriverRegistry.VcsDriverHandle & { readonly kind: WorkflowKind };

  /**
   * The driver that owns a project cwd. `null` means "not a repository", which is what the
   * `nonRepository*` shapes already express, and an unknown kind degrades to it too. A detection
   * *failure* is a different thing and stays in the error channel: reporting a healthy repository
   * as absent hides the real reason from every caller and from the user.
   */
  const detectWorkflow = (cwd: string): Effect.Effect<WorkflowHandle | null, VcsError> =>
    registry
      .detect({ cwd })
      .pipe(
        Effect.map((handle) =>
          handle === null || handle.kind === "unknown" ? null : { ...handle, kind: handle.kind },
        ),
      );

  /**
   * Only jj projects need the workspace path classified: an older Git worktree inside a
   * colocated jj project must remain removable. Non-jj projects keep their project's kind.
   * An unclassified workspace falls back to jj; classification errors still propagate.
   */
  const resolveWorkspaceKind = Effect.fn("GitWorkflowService.resolveWorkspaceKind")(function* (
    projectCwd: string,
    workspacePath: string,
  ): Effect.fn.Return<WorkflowKind | null, VcsError> {
    const projectKind = (yield* detectWorkflow(projectCwd))?.kind ?? null;
    if (projectKind !== "jj") return projectKind;
    return (yield* detectWorkflow(workspacePath))?.kind ?? "jj";
  });

  const missingRepositoryCause = (cwd: string) =>
    new VcsUnsupportedOperationError({
      operation: "VcsDriverRegistry.resolve",
      kind: "unknown",
      detail: `No supported VCS repository was detected at ${cwd}.`,
    });

  type Routing<Error> = {
    readonly detect: (
      operation: string,
      cwd: string,
    ) => Effect.Effect<WorkflowHandle | null, Error>;
    readonly mapDetectError: (
      operation: string,
      cwd: string,
    ) => <A, R>(effect: Effect.Effect<A, VcsError, R>) => Effect.Effect<A, Error, R>;
    readonly notARepository: (operation: string, cwd: string) => Effect.Effect<never, Error>;
  };

  /** Commands fail with `GitCommandError`, workflows with `GitManagerError`; the wording matches. */
  const makeRouting = <Error>(
    subject: "command" | "workflow",
    detecting: boolean,
    toError: (operation: string, cwd: string, detail: string, cause: unknown) => Error,
  ): Routing<Error> => {
    const unresolved = `Failed to resolve the VCS driver for this Git ${subject}.`;
    const mapDetectError: Routing<Error>["mapDetectError"] = (operation, cwd) =>
      Effect.mapError((cause: VcsError) =>
        toError(
          operation,
          cwd,
          detectionDetail(
            cause,
            detecting ? `Failed to detect a VCS repository for this Git ${subject}.` : unresolved,
          ),
          cause,
        ),
      );
    return {
      detect: (operation, cwd) => detectWorkflow(cwd).pipe(mapDetectError(operation, cwd)),
      mapDetectError,
      notARepository: (operation, cwd) =>
        Effect.fail(toError(operation, cwd, unresolved, missingRepositoryCause(cwd))),
    };
  };
  const commandError = (operation: string, cwd: string, detail: string, cause: unknown) =>
    new GitCommandError({ operation, command: "vcs-route", cwd, detail, cause });
  const workflowError = (operation: string, cwd: string, detail: string, cause: unknown) =>
    new GitManagerError({ operation, cwd, detail, cause });
  const commandRouting = makeRouting("command", false, commandError);
  const refsRouting = makeRouting("command", true, commandError);
  const workflowRouting = makeRouting("workflow", false, workflowError);
  const statusRouting = makeRouting("workflow", true, workflowError);

  // Existing Git paths must remain usable when repository detection is unavailable.
  const detectForFacade = (cwd: string) =>
    registry.detect({ cwd, jjOnly: true }).pipe(Effect.orElseSucceed(() => null));

  /** Each arm receives the handle detection resolved, so it never has to detect again. */
  type RouteArms<Input, Output, Error> = {
    readonly [Kind in WorkflowKind]: (
      input: Input,
      handle: WorkflowHandle,
    ) => Effect.Effect<Output, Error>;
  };

  /** Routes on the project cwd; `fallback` answers for a directory that is not a repository. */
  const routeOr =
    <Input extends { readonly cwd: string }, Output, Error>(
      operation: string,
      routing: Routing<Error>,
      fallback: (operation: string, cwd: string) => Effect.Effect<Output, Error>,
      arms: RouteArms<Input, Output, Error>,
    ) =>
    (input: Input) =>
      routing
        .detect(operation, input.cwd)
        .pipe(
          Effect.flatMap((handle) =>
            handle === null ? fallback(operation, input.cwd) : arms[handle.kind](input, handle),
          ),
        );

  /** Routes on the project cwd, failing when the directory is not a repository at all. */
  const route = <Input extends { readonly cwd: string }, Output, Error>(
    operation: string,
    routing: Routing<Error>,
    arms: RouteArms<Input, Output, Error>,
  ) => routeOr<Input, Output, Error>(operation, routing, routing.notARepository, arms);

  const invalidate =
    (method: "invalidateLocalStatus" | "invalidateRemoteStatus" | "invalidateStatus") =>
    (cwd: string): Effect.Effect<void> =>
      detectForFacade(cwd).pipe(
        Effect.flatMap((handle) => (handle?.kind === "jj" ? jjWorkflow : gitManager)[method](cwd)),
      );

  return GitWorkflowService.of({
    providerCwd: Effect.fn("GitWorkflowService.providerCwd")(function (cwd) {
      return detectForFacade(cwd).pipe(
        Effect.flatMap((handle) =>
          handle?.kind === "jj"
            ? jj.ensureUsable("GitWorkflowService.providerCwd", cwd).pipe(
                Effect.map((paths) => paths.mainWorkspaceRoot),
                Effect.mapError(
                  (cause) =>
                    new GitManagerError({
                      operation: "GitWorkflowService.providerCwd",
                      cwd,
                      detail: "Failed to resolve the provider working directory.",
                      cause,
                    }),
                ),
              )
            : Effect.succeed(cwd),
        ),
      );
    }),
    committedBase: Effect.fn("GitWorkflowService.committedBase")(function (cwd) {
      return detectForFacade(cwd).pipe(
        Effect.flatMap((handle) =>
          handle?.kind === "jj"
            ? jj.changeAt(cwd, "@-").pipe(
                Effect.map((change) => change?.commitId ?? null),
                Effect.mapError(
                  (cause) =>
                    new GitCommandError({
                      operation: "GitWorkflowService.committedBase",
                      command: "jj log",
                      cwd,
                      detail: "Failed to resolve the committed base.",
                      cause,
                    }),
                ),
              )
            : git
                .resolveCommit({ cwd, revision: "HEAD" })
                .pipe(Effect.map((commit) => commit.commitSha)),
        ),
      );
    }),
    listWorkspacePaths: Effect.fn("GitWorkflowService.listWorkspacePaths")(function (cwd) {
      return detectForFacade(cwd).pipe(
        Effect.flatMap((handle) =>
          handle?.kind === "jj"
            ? Effect.gen(function* () {
                const workspaces = yield* jj.listWorkspaces(cwd).pipe(
                  Effect.mapError(
                    (cause) =>
                      new GitCommandError({
                        operation: "GitWorkflowService.listWorkspacePaths",
                        command: "jj workspace list",
                        cwd,
                        detail: "Failed to list workspace paths.",
                        cause,
                      }),
                  ),
                );
                const gitPaths = yield* git
                  .listWorktreePaths(cwd)
                  .pipe(Effect.orElseSucceed(() => []));
                return [
                  ...new Set([...workspaces.map((workspace) => workspace.root), ...gitPaths]),
                ];
              })
            : git.listWorktreePaths(cwd).pipe(Effect.orElseSucceed(() => [])),
        ),
      );
    }),
    currentRefName: Effect.fn("GitWorkflowService.currentRefName")(function (cwd) {
      return detectForFacade(cwd).pipe(
        Effect.flatMap((handle) =>
          handle?.kind === "jj"
            ? jjWorkflow.localStatus({ cwd }).pipe(Effect.map((status) => status.refName))
            : git.resolveBranchName(cwd, "HEAD"),
        ),
      );
    }),
    validateWorkspace: Effect.fn("GitWorkflowService.validateWorkspace")(
      function (projectCwd, workspacePath) {
        return registry.detect({ cwd: projectCwd, jjOnly: true }).pipe(
          statusRouting.mapDetectError("GitWorkflowService.validateWorkspace", projectCwd),
          Effect.flatMap((project) => {
            if (project?.kind !== "jj") return Effect.succeed(true);
            if (workspacePath === null) return Effect.succeed(false);
            return registry.detect({ cwd: workspacePath, jjOnly: true }).pipe(
              statusRouting.mapDetectError("GitWorkflowService.validateWorkspace", workspacePath),
              Effect.map(
                (workspace) =>
                  workspace?.kind === "jj" &&
                  workspace.repository.rootPath !== project.repository.rootPath,
              ),
            );
          }),
        );
      },
    ),
    repositoryRoot: Effect.fn("GitWorkflowService.repositoryRoot")(function (cwd) {
      return registry.detect({ cwd }).pipe(
        Effect.map((handle) =>
          handle === null || handle.kind === "unknown" ? null : handle.repository.rootPath,
        ),
        Effect.mapError(
          (cause) =>
            new GitManagerError({
              operation: "GitWorkflowService.repositoryRoot",
              cwd,
              detail: "Failed to detect a VCS repository for this Git workflow.",
              cause,
            }),
        ),
      );
    }),
    hasCommit: route("GitWorkflowService.hasCommit", commandRouting, {
      git: (input: { readonly cwd: string; readonly refName: string }) =>
        git
          .execute({
            operation: "GitWorkflowService.hasCommit",
            cwd: input.cwd,
            args: ["rev-parse", "--verify", `${input.refName}^{commit}`],
            allowNonZeroExit: true,
          })
          .pipe(Effect.map((result) => result.exitCode === 0)),
      jj: jjWorkflow.hasCommit,
    }),
    hasRefNamed: Effect.fn("GitWorkflowService.hasRefNamed")(function (input) {
      // Pattern characters would widen the ref match.
      return /[*?[\\]/.test(input.refName)
        ? Effect.succeed(false)
        : route("GitWorkflowService.hasRefNamed", commandRouting, {
            git: (refInput: { readonly cwd: string; readonly refName: string }) =>
              git
                .execute({
                  operation: "GitWorkflowService.hasRefNamed",
                  cwd: refInput.cwd,
                  args: [
                    "for-each-ref",
                    "--count=1",
                    "--format=%(refname)",
                    `refs/**/${refInput.refName}`,
                  ],
                })
                .pipe(Effect.map((result) => result.stdout.trim().length > 0)),
            jj: jjWorkflow.hasRefNamed,
          })(input);
    }),
    status: Effect.fn("GitWorkflowService.status")(function* (input) {
      const handle = yield* statusRouting.detect("GitWorkflowService.status", input.cwd);
      if (handle === null) return nonRepositoryStatus();
      if (handle.kind === "jj") return yield* jjWorkflow.status(input);
      const result = yield* gitManager.status(input);
      return handle.notice
        ? { ...result, vcs: { kind: "git" as const, notice: handle.notice } }
        : result;
    }),
    localStatus: Effect.fn("GitWorkflowService.localStatus")(function* (input, options) {
      const handle = yield* statusRouting.detect("GitWorkflowService.localStatus", input.cwd);
      if (handle === null) return nonRepositoryLocalStatus();
      if (handle.kind === "jj") return yield* jjWorkflow.localStatus(input);
      const result = yield* gitManager.localStatus(input, options);
      return handle.notice
        ? { ...result, vcs: { kind: "git" as const, notice: handle.notice } }
        : result;
    }),
    currentBranch: Effect.fn("GitWorkflowService.currentBranch")(function (cwd) {
      return routeOr(
        "GitWorkflowService.currentBranch",
        statusRouting,
        () => Effect.succeed(null),
        {
          git: Effect.fn("GitWorkflowService.currentBranch.git")(function* () {
            const result = yield* git.execute({
              operation: "GitWorkflowService.currentBranch",
              cwd,
              args: ["symbolic-ref", "--quiet", "HEAD"],
              allowNonZeroExit: true,
              timeoutMs: 5_000,
            });
            if (result.exitCode === 0) {
              return trimAsciiWhitespace(result.stdout).replace(/^refs\/heads\//, "") || null;
            }
            if (result.exitCode === 1) return null;
            return yield* new GitCommandError({
              operation: "GitWorkflowService.currentBranch",
              command: "git symbolic-ref",
              cwd,
              argumentCount: 3,
              ...(result.exitCode === null ? {} : { exitCode: result.exitCode }),
              stdoutLength: result.stdout.length,
              stderrLength: result.stderr.length,
              detail: "Failed to read the checked-out branch.",
            });
          }),
          jj: () => jjWorkflow.currentBranch(cwd),
        },
      )({ cwd });
    }),
    upstreamDivergence: Effect.fn("GitWorkflowService.upstreamDivergence")(function* (cwd) {
      // jj divergence comes only from its full remote status read.
      if ((yield* detectForFacade(cwd))?.kind === "jj") return null;
      const details = yield* git.statusDetailsRemote(cwd, { refreshUpstream: false });
      return details.hasUpstream && details.branch !== null
        ? {
            refName: details.branch,
            aheadCount: details.aheadCount,
            behindCount: details.behindCount,
            details,
          }
        : null;
    }),
    remoteStatus: Effect.fn("GitWorkflowService.remoteStatus")(function (input, options) {
      return routeOr("GitWorkflowService.remoteStatus", statusRouting, () => Effect.succeed(null), {
        git: (statusInput: VcsStatusInput) => gitManager.remoteStatus(statusInput, options),
        jj: (statusInput: VcsStatusInput) => jjWorkflow.remoteStatus(statusInput, options),
      })(input);
    }),
    withRefreshScope: Effect.fn("GitWorkflowService.withRefreshScope")(function* <A, E, R>(
      cwd: string,
      effect: Effect.Effect<A, E, R>,
    ) {
      const handle = yield* detectForFacade(cwd);
      return yield* handle?.kind === "jj" ? jjWorkflow.withRefreshScope(cwd, effect) : effect;
    }),
    invalidateLocalStatus: invalidate("invalidateLocalStatus"),
    invalidateRemoteStatus: invalidate("invalidateRemoteStatus"),
    // jj status does not follow Git refs or HEAD, so jj repositories always refresh in full.
    readStatusRefreshRefs: Effect.fn("GitWorkflowService.readStatusRefreshRefs")(function (cwd) {
      return detectForFacade(cwd).pipe(
        Effect.flatMap((handle) =>
          handle?.kind === "jj" ? Effect.succeed(null) : git.readStatusRefreshRefs(cwd),
        ),
      );
    }),
    readStatusPoll: Effect.fn("GitWorkflowService.readStatusPoll")(
      function (cwd, branch, refreshUpstream) {
        return detectForFacade(cwd).pipe(
          Effect.flatMap((handle) =>
            handle?.kind === "jj"
              ? Effect.succeed(null)
              : git.readStatusPoll(cwd, branch, refreshUpstream),
          ),
        );
      },
    ),
    readRefSnapshot: Effect.fn("GitWorkflowService.readRefSnapshot")(function (cwd, refs) {
      return detectForFacade(cwd).pipe(
        Effect.flatMap((handle) =>
          handle?.kind === "jj" ? Effect.succeed(null) : git.readRefSnapshot(cwd, refs),
        ),
      );
    }),
    invalidateStatus: invalidate("invalidateStatus"),
    headPath: Effect.fn("GitWorkflowService.headPath")(function* (cwd) {
      // Clients keep watching threads whose worktree was removed; spawning there fails noisily.
      if (!(yield* fileSystem.exists(cwd).pipe(Effect.orElseSucceed(() => true)))) return null;
      return yield* detectForFacade(cwd).pipe(
        Effect.flatMap((handle) =>
          handle?.kind === "jj"
            ? Effect.succeed(null)
            : git
                .execute({
                  operation: "GitWorkflowService.headPath",
                  cwd,
                  args: ["rev-parse", "--path-format=absolute", "--git-path", "HEAD"],
                  allowNonZeroExit: true,
                })
                .pipe(
                  Effect.map((result) =>
                    result.exitCode === 0 ? result.stdout.trim() || null : null,
                  ),
                ),
        ),
        Effect.orElseSucceed(() => null),
      );
    }),
    pullCurrentBranch: Effect.fn("GitWorkflowService.pullCurrentBranch")(function (cwd) {
      return route("GitWorkflowService.pullCurrentBranch", commandRouting, {
        git: (_input, handle) =>
          withCheckoutLease(handle.repository.rootPath, git.pullCurrentBranch(cwd)),
        jj: () => withJjCheckoutLease(cwd, jjWorkflow.pullCurrentBranch(cwd)),
      })({ cwd });
    }),
    autoPullDefaultBranch: Effect.fn("GitWorkflowService.autoPullDefaultBranch")(
      function (cwd, expectedBranch) {
        return route("GitWorkflowService.autoPullDefaultBranch", commandRouting, {
          // A jj workspace has no checked-out branch to fast-forward.
          jj: () => Effect.succeed("not-on-default-branch" as const),
          git: (_input, handle) =>
            withCheckoutLease(
              handle.repository.rootPath,
              Effect.gen(function* () {
                const local = yield* git.statusDetailsLocal(cwd, {
                  includeNumstat: false,
                  fullStatCheck: true,
                });
                if (
                  !local.isRepo ||
                  local.branch !== expectedBranch ||
                  !local.hasUpstream ||
                  local.aheadCount > 0 ||
                  local.behindCount <= 0
                )
                  return "checkout-changed" as const;
                if (!local.isDefaultBranch) return "not-on-default-branch" as const;
                if (local.hasWorkingTreeChanges) return "working-tree-changes" as const;
                return yield* git.pullCurrentBranch(cwd);
              }),
            ),
        })({ cwd });
      },
    ),
    runStackedAction: Effect.fn("GitWorkflowService.runStackedAction")(function (input, options) {
      return route("GitWorkflowService.runStackedAction", workflowRouting, {
        git: (actionInput: GitRunStackedActionInput, handle) =>
          checkoutRoot(handle.repository.rootPath).pipe(
            Effect.flatMap((root) =>
              withGitActionLease(root, (withLocalChanges) =>
                gitManager.runStackedAction(actionInput, { ...options, withLocalChanges }),
              ),
            ),
          ),
        // jj snapshots the working copy on every command, its push included, so a turn may not
        // start until the whole action ends.
        jj: (actionInput: GitRunStackedActionInput) =>
          withJjCheckoutLease(actionInput.cwd, jjWorkflow.runStackedAction(actionInput, options)),
      })(input);
    }),
    resolvePullRequest: route("GitWorkflowService.resolvePullRequest", workflowRouting, {
      git: gitManager.resolvePullRequest,
      jj: jjWorkflow.resolvePullRequest,
    }),
    preparePullRequestThread: Effect.fn("GitWorkflowService.preparePullRequestThread")(
      function (input, options) {
        return route("GitWorkflowService.preparePullRequestThread", workflowRouting, {
          git: (threadInput: GitPreparePullRequestThreadInput, handle) =>
            threadInput.mode === "local"
              ? withCheckoutLease(
                  handle.repository.rootPath,
                  guarded(options, gitManager.preparePullRequestThread(threadInput)),
                )
              : gitManager.preparePullRequestThread(threadInput),
          jj: (threadInput: GitPreparePullRequestThreadInput) =>
            threadInput.mode === "local"
              ? withJjCheckoutLease(
                  threadInput.cwd,
                  guarded(options, jjWorkflow.preparePullRequestThread(threadInput)),
                )
              : jjWorkflow.preparePullRequestThread(threadInput),
        })(input);
      },
    ),
    listRefs: routeOr(
      "GitWorkflowService.listRefs",
      refsRouting,
      () => Effect.succeed(nonRepositoryListRefs()),
      { git: git.listRefs, jj: jjWorkflow.listRefs },
    ),
    createWorktree: Effect.fn("GitWorkflowService.createWorktree")(function (input, options) {
      return route("GitWorkflowService.createWorktree", commandRouting, {
        git: (worktreeInput: VcsCreateWorktreeInput) =>
          gitManager.createWorktree(worktreeInput, options),
        jj: (worktreeInput: VcsCreateWorktreeInput) =>
          jjWorkflow.createWorktree(worktreeInput, options),
      })(input);
    }),
    // The prepared clone is a Git checkout, which a jj workspace never takes.
    prepareWorktreeCheckout: Effect.fn("GitWorkflowService.prepareWorktreeCheckout")(
      function* (cwd, refName) {
        const handle = yield* detectForFacade(cwd);
        return handle?.kind === "jj"
          ? Effect.succeed(null)
          : yield* gitManager.prepareWorktreeCheckout(cwd, refName);
      },
    ),
    // Submodules exist only in Git worktrees, including one inside a colocated jj project.
    updateWorktreeSubmodules: Effect.fn("GitWorkflowService.updateWorktreeSubmodules")(
      function (input) {
        return resolveWorkspaceKind(input.cwd, input.worktreePath).pipe(
          commandRouting.mapDetectError("GitWorkflowService.updateWorktreeSubmodules", input.cwd),
          Effect.flatMap((kind) =>
            kind === null
              ? commandRouting.notARepository(
                  "GitWorkflowService.updateWorktreeSubmodules",
                  input.cwd,
                )
              : kind === "git"
                ? gitManager.updateWorktreeSubmodules(input)
                : Effect.void,
          ),
        );
      },
    ),
    listLocalBranchNames: Effect.fn("GitWorkflowService.listLocalBranchNames")(function (cwd) {
      return route("GitWorkflowService.listLocalBranchNames", commandRouting, {
        git: () => git.listLocalBranchNames(cwd),
        jj: () => jjWorkflow.listLocalBranchNames(cwd),
      })({ cwd });
    }),
    fetchRemote: route("GitWorkflowService.fetchRemote", commandRouting, {
      git: git.fetchRemote,
      jj: jjWorkflow.fetchRemote,
    }),
    remoteExists: route("GitWorkflowService.remoteExists", commandRouting, {
      git: git.remoteExists,
      jj: jjWorkflow.remoteExists,
    }),
    remoteBranchExists: route("GitWorkflowService.remoteBranchExists", commandRouting, {
      git: git.remoteBranchExists,
      jj: jjWorkflow.remoteBranchExists,
    }),
    resolvePrimaryRemoteName: Effect.fn("GitWorkflowService.resolvePrimaryRemoteName")(
      function (cwd) {
        return route("GitWorkflowService.resolvePrimaryRemoteName", commandRouting, {
          git: () => git.resolvePrimaryRemoteName(cwd),
          jj: () =>
            jj.resolvePrimaryRemoteName(cwd).pipe(
              Effect.mapError(
                (cause) =>
                  new GitCommandError({
                    operation: "GitWorkflowService.resolvePrimaryRemoteName",
                    command: "jj git remote list",
                    cwd,
                    detail: "Failed to list remotes.",
                    cause,
                  }),
              ),
              Effect.filterOrFail(
                (remoteName): remoteName is string => remoteName !== null,
                () =>
                  new GitCommandError({
                    operation: "GitWorkflowService.resolvePrimaryRemoteName",
                    command: "jj git remote list",
                    cwd,
                    detail: "No git remote is configured for this repository.",
                  }),
              ),
            ),
        })({ cwd });
      },
    ),
    // jj tracks one remote bookmark per remote, under the branch's own name.
    resolvePublishedBranchRef: Effect.fn("GitWorkflowService.resolvePublishedBranchRef")(
      function (cwd, branch) {
        return route("GitWorkflowService.resolvePublishedBranchRef", commandRouting, {
          git: () => git.resolvePublishedBranchRef(cwd, branch),
          jj: () =>
            jj.resolvePrimaryRemoteName(cwd).pipe(
              Effect.flatMap((remoteName) => {
                if (remoteName === null) return Effect.succeed(null);
                const refName = `refs/remotes/${remoteName}/${branch}`;
                return jjWorkflow
                  .hasCommit({ cwd, refName })
                  .pipe(Effect.map((exists) => (exists ? refName : null)));
              }),
              Effect.orElseSucceed(() => null),
            ),
        })({ cwd });
      },
    ),
    resolveRemoteTrackingCommit: route(
      "GitWorkflowService.resolveRemoteTrackingCommit",
      commandRouting,
      {
        git: git.resolveRemoteTrackingCommit,
        jj: jjWorkflow.resolveRemoteTrackingCommit,
      },
    ),
    resolveWorktreeBaseRemote: route(
      "GitWorkflowService.resolveWorktreeBaseRemote",
      commandRouting,
      {
        git: git.resolveWorktreeBaseRemote,
        jj: jjWorkflow.resolveWorktreeBaseRemote,
      },
    ),
    fetchWorktreeBaseCommit: route("GitWorkflowService.fetchWorktreeBaseCommit", commandRouting, {
      git: git.fetchWorktreeBaseCommit,
      jj: jjWorkflow.fetchWorktreeBaseCommit,
    }),
    // jj has no remote HEAD; its default bookmark stands in for the remote's default branch.
    resolveDefaultBranchName: Effect.fn("GitWorkflowService.resolveDefaultBranchName")(
      function (cwd, remoteName) {
        return route("GitWorkflowService.resolveDefaultBranchName", commandRouting, {
          git: () => git.resolveDefaultBranchName(cwd, remoteName),
          jj: () =>
            jj.resolveDefaultBookmark(cwd).pipe(
              Effect.mapError(
                (cause) =>
                  new GitCommandError({
                    operation: "GitWorkflowService.resolveDefaultBranchName",
                    command: "jj bookmark list",
                    cwd,
                    detail: "Failed to resolve the default bookmark.",
                    cause,
                  }),
              ),
            ),
        })({ cwd });
      },
    ),
    // Dispatched on the workspace path, not the project: a Git worktree inside a colocated jj
    // project must keep being removable after the detection flip.
    removeWorktree: Effect.fn("GitWorkflowService.removeWorktree")(function (input) {
      return resolveWorkspaceKind(input.cwd, input.path).pipe(
        commandRouting.mapDetectError("GitWorkflowService.removeWorktree", input.cwd),
        Effect.flatMap((kind) =>
          // A bare project has no work tree to detect; the driver checks the worktree belongs to `cwd`.
          kind === "jj" ? jjWorkflow.removeWorktree(input) : git.removeWorktree(input),
        ),
      );
    }),
    pruneWorktrees: route("GitWorkflowService.pruneWorktrees", commandRouting, {
      git: git.pruneWorktrees,
      jj: jjWorkflow.pruneWorktrees,
    }),
    deleteLocalBranch: route("GitWorkflowService.deleteLocalBranch", commandRouting, {
      git: git.deleteLocalBranch,
      jj: jjWorkflow.deleteLocalBranch,
    }),
    createRef: Effect.fn("GitWorkflowService.createRef")(function (input, options) {
      return route("GitWorkflowService.createRef", commandRouting, {
        git: (refInput: VcsCreateRefInput, handle) =>
          refInput.switchRef
            ? withCheckoutLease(
                handle.repository.rootPath,
                guarded(options, git.createRef(refInput)),
              )
            : git.createRef(refInput),
        jj: (refInput: VcsCreateRefInput) =>
          refInput.switchRef
            ? withJjCheckoutLease(refInput.cwd, guarded(options, jjWorkflow.createRef(refInput)))
            : jjWorkflow.createRef(refInput),
      })(input);
    }),
    // The Git driver's `switchRef` needs a `Scope` the service closes locally; the declared type
    // carries none, and leaking it would reach every caller. The jj arm needs no scope.
    switchRef: Effect.fn("GitWorkflowService.switchRef")(function (input, options) {
      return route("GitWorkflowService.switchRef", commandRouting, {
        git: (refInput: VcsSwitchRefInput, handle) =>
          withCheckoutLease(
            handle.repository.rootPath,
            guarded(options, Effect.scoped(git.switchRef(refInput))),
          ),
        jj: (refInput: VcsSwitchRefInput) =>
          withJjCheckoutLease(refInput.cwd, guarded(options, jjWorkflow.switchRef(refInput))),
      })(input);
    }),
    renameBranch: route("GitWorkflowService.renameBranch", workflowRouting, {
      git: git.renameBranch,
      jj: jjWorkflow.renameBranch,
    }),
  });
});

/** @public */
export const make = Effect.gen(function* () {
  const gitManager = yield* GitManager.GitManager;
  return yield* makeWithGitManager(
    gitManager,
    yield* JjWorkflow.JjWorkflow,
    yield* JjVcsDriver.JjVcsDriver,
  );
});

export const layer = Layer.effect(GitWorkflowService, make);

/**
 * Git-only workflow layer backed directly by `GitVcsDriver` without requiring `GitManager` or the
 * Jujutsu services (pull-request, stacked-action and Jujutsu operations fail if called).
 */
export const layerGitOnly = Layer.effect(
  GitWorkflowService,
  Effect.gen(function* () {
    const git = yield* GitVcsDriver.GitVcsDriver;
    const unsupported = (op: string) => Effect.die(`GitWorkflowService.layerGitOnly: ${op}`);
    const unsupportedJj = <Service extends object>(name: string) =>
      new Proxy({} as Service, {
        get: (_, op) => () => unsupported(`${name}.${String(op)}`),
      });
    return yield* makeWithGitManager(
      {
        status: () => unsupported("status"),
        localStatus: () => unsupported("localStatus"),
        remoteStatus: () => unsupported("remoteStatus"),
        invalidateLocalStatus: () => Effect.void,
        invalidateRemoteStatus: () => Effect.void,
        invalidateStatus: () => Effect.void,
        resolvePullRequest: () => unsupported("resolvePullRequest"),
        preparePullRequestThread: () => unsupported("preparePullRequestThread"),
        runStackedAction: () => unsupported("runStackedAction"),
        createWorktree: (input, options) => git.createWorktree(input, options),
        prepareWorktreeCheckout: git.prepareWorktreeCheckout,
        updateWorktreeSubmodules: (input) => git.updateWorktreeSubmodules(input.worktreePath),
      },
      unsupportedJj("JjWorkflow"),
      unsupportedJj("JjVcsDriver"),
    );
  }),
);
