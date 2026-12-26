import * as Cause from "effect/Cause";
import type * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";

import {
  type VcsError,
  VcsProcessExitError,
  VcsUnsupportedOperationError,
} from "@t3tools/contracts/vcs";
import { PATCH_RENDER_PREFIX_ARGS } from "./GitVcsDriverCore.ts";
import { colocatedGitCommand, jjCommand } from "./JjProcess.ts";
import type { JjChange } from "./JjVcsDriver.ts";
import { JJ_CHECKPOINT_CAPTURE_OPERATION } from "./VcsProcess.ts";
import type * as VcsDriver from "./VcsDriver.ts";
import type * as VcsProcess from "./VcsProcess.ts";

export interface JjCheckpointDeps {
  readonly random: SecureRandom.SecureRandom["Service"];
  readonly process: VcsProcess.VcsProcess["Service"];
  /** Fails unless jj can operate here; yields the colocated git store. */
  readonly ensureGitDir: (operation: string, cwd: string) => Effect.Effect<string, VcsError>;
  readonly workspaceRoot: (cwd: string) => Effect.Effect<string, VcsError>;
  readonly currentChange: (cwd: string) => Effect.Effect<JjChange, VcsError>;
}

// Hide jj's reserved conflict side trees without glob magic that stops `*` matching `/`.
// The conflicted path itself still shows an arbitrary side rather than on-disk markers.
export const JJ_CONFLICT_PATHSPECS = [
  "--",
  ".",
  ":(exclude).jjconflict-*",
  ":(exclude)JJ-CONFLICT-README",
] as const;

/** git's empty tree. The diff base when `@` has no real parent. */
export const EMPTY_TREE_OID = "4b825dc642cb6eb9a060e54bf8d69288fbee4904";

const CHECKPOINT_DIFF_MAX_OUTPUT_BYTES = 10_000_000;
const CHECKPOINT_REF_UNAVAILABLE_DETAIL = "Checkpoint ref is unavailable for diff operation.";
const MISSING_REVISION_PATTERN = /Revision .* doesn't exist/i;

export const makeJjCheckpointOps = (deps: JjCheckpointDeps): VcsDriver.VcsCheckpointOps => {
  const resolveRefCommit = (gitDir: string, cwd: string, checkpointRef: string) =>
    colocatedGitCommand(
      deps.process,
      "JjVcsDriver.checkpoints.resolveCheckpointCommit",
      { gitDir, cwd },
      ["rev-parse", "--verify", "--quiet", `${checkpointRef}^{commit}`],
      { allowNonZeroExit: true },
    ).pipe(
      Effect.map((result) => {
        if (result.exitCode !== 0) {
          return null;
        }
        const commitId = result.stdout.trim();
        return commitId.length > 0 ? commitId : null;
      }),
    );

  // Scoped to the project directory, as Git's `restore -- .` is.
  const restoreFrom = (operation: string, cwd: string, commitId: string) =>
    jjCommand(deps.process, operation, cwd, ["restore", "--from", commitId, 'cwd:"."'], {
      allowNonZeroExit: true,
    });

  /**
   * Only reachable once `jj op abandon` or `jj util gc` dropped the commit from jj's index; the
   * object itself survives in git because the checkpoint ref pins it.
   */
  const restoreThroughGitObject = Effect.fn("JjVcsDriver.checkpoints.restoreThroughGitObject")(
    function* (
      operation: string,
      gitDir: string,
      cwd: string,
      commitId: string,
    ): Effect.fn.Return<void, VcsError> {
      const tempBookmark = `t3-restore-${yield* deps.random.uuidV4()}`;
      const tempRef = `refs/heads/${tempBookmark}`;
      const beforeImport = (yield* jjCommand(deps.process, operation, cwd, [
        "--ignore-working-copy",
        "op",
        "log",
        "--no-graph",
        "-n",
        "1",
        "-T",
        "self.id()",
      ])).stdout.trim();
      // Only revisions revived by this import belong to recovery, not the user's visible history.
      // The import also brings in refs the user moved meanwhile, so anything a name or a working
      // copy reaches stays.
      const importedAncestors = `::present("${commitId}") ~ ::at_operation(${beforeImport}, visible_heads()) ~ ::(bookmarks() | remote_bookmarks() | tags() | working_copies())`;

      yield* Effect.uninterruptibleMask((restore) =>
        Effect.gen(function* () {
          // Cleanup uses repository state, not an interruptible post-import boolean assignment.
          const result = yield* restore(
            Effect.gen(function* () {
              yield* colocatedGitCommand(deps.process, operation, { gitDir, cwd }, [
                "update-ref",
                tempRef,
                commitId,
              ]);
              yield* jjCommand(deps.process, operation, cwd, ["git", "import"]);

              const retried = yield* restoreFrom(operation, cwd, commitId);
              if (retried.exitCode !== 0) {
                return yield* new VcsProcessExitError({
                  operation,
                  command: "jj restore",
                  cwd,
                  exitCode: retried.exitCode,
                  detail: retried.stderr.trim() || "jj restore failed.",
                });
              }
            }),
          ).pipe(Effect.exit);
          // Try every cleanup even when an earlier command fails, and report failures to the caller.
          const cleanups = yield* Effect.all([
            jjCommand(deps.process, operation, cwd, ["bookmark", "forget", tempBookmark]).pipe(
              Effect.exit,
            ),
            colocatedGitCommand(deps.process, operation, { gitDir, cwd }, [
              "update-ref",
              "-d",
              tempRef,
            ]).pipe(Effect.exit),
            jjCommand(deps.process, operation, cwd, ["abandon", "-r", importedAncestors]).pipe(
              Effect.exit,
            ),
          ]);
          let cause = Exit.isFailure(result) ? result.cause : Cause.empty;
          for (const cleanup of cleanups) {
            if (Exit.isFailure(cleanup)) cause = Cause.combine(cause, cleanup.cause);
          }
          if (cause.reasons.length > 0) return yield* Effect.failCause(cause);
        }),
      );
    },
  );

  return {
    captureCheckpoint: Effect.fn("JjVcsDriver.checkpoints.captureCheckpoint")(function* (input) {
      const operation = JJ_CHECKPOINT_CAPTURE_OPERATION;
      const gitDir = yield* deps.ensureGitDir(operation, input.cwd);

      // Reading `@` without `--ignore-working-copy` is the snapshot: jj writes a new commit id
      // under the same change id, moving neither `@` nor any bookmark.
      const change = yield* deps.currentChange(input.cwd);
      if (change.conflict) {
        yield* Effect.logWarning("jj checkpoint captured a conflicted working copy", {
          cwd: input.cwd,
          checkpointRef: input.checkpointRef,
        });
      }

      yield* colocatedGitCommand(
        deps.process,
        operation,
        { gitDir, cwd: input.cwd },
        [
          "-c",
          "core.fsync=objects,reference",
          "-c",
          "core.fsyncMethod=fsync",
          "update-ref",
          "--create-reflog",
          input.checkpointRef,
          change.commitId,
        ],
        { retryTransientFailures: true },
      );

      const previous =
        input.previousCheckpointRef === undefined
          ? null
          : yield* resolveRefCommit(gitDir, input.cwd, input.previousCheckpointRef);
      if (previous === null) return null;
      // jj's own diff reads the refs; the range only tells the caller a previous checkpoint exists.
      return {
        from: previous,
        to: change.commitId,
        fromCapturedAt: "",
        startHead: "",
        endHead: "",
        unchanged: previous === change.commitId,
      } satisfies VcsDriver.VcsCheckpointRange;
    }),

    // Reading `@` snapshots it, so jj has no clean head to reuse; every capture snapshots.
    resolveCleanHead: () => Effect.succeed(null),
    captureHeadCheckpoint: () =>
      Effect.fail(
        new VcsUnsupportedOperationError({
          operation: "captureHeadCheckpoint",
          kind: "jj",
          detail: "Jujutsu checkpoints always snapshot the working copy.",
        }),
      ),
    hasCheckpointRef: Effect.fn("JjVcsDriver.checkpoints.hasCheckpointRef")(function* (input) {
      const gitDir = yield* deps.ensureGitDir(
        "JjVcsDriver.checkpoints.hasCheckpointRef",
        input.cwd,
      );
      return (yield* resolveRefCommit(gitDir, input.cwd, input.checkpointRef)) !== null;
    }),

    copyCheckpointRef: Effect.fn("JjVcsDriver.checkpoints.copyCheckpointRef")(function* (input) {
      const operation = "JjVcsDriver.checkpoints.copyCheckpointRef";
      const gitDir = yield* deps.ensureGitDir(operation, input.cwd);
      const commit = yield* resolveRefCommit(gitDir, input.cwd, input.fromCheckpointRef);
      if (commit === null) return false;
      // An empty old value creates the ref only if it is absent.
      const written = yield* colocatedGitCommand(
        deps.process,
        operation,
        { gitDir, cwd: input.cwd },
        ["update-ref", input.toCheckpointRef, commit, ""],
        { allowNonZeroExit: true },
      );
      return (
        written.exitCode === 0 ||
        (yield* resolveRefCommit(gitDir, input.cwd, input.toCheckpointRef)) !== null
      );
    }),
    // A jj capture snapshots the working copy anyway, so there is no cheaper unchanged check.
    copyCheckpointRefIfUnchanged: () => Effect.succeed(false),
    // jj has no staging area, so a rewind has no index to put back.
    saveIndex: () => Effect.succeed(Effect.void),

    restoreCheckpoint: Effect.fn("JjVcsDriver.checkpoints.restoreCheckpoint")(function* (input) {
      const operation = "JjVcsDriver.checkpoints.restoreCheckpoint";
      const gitDir = yield* deps.ensureGitDir(operation, input.cwd);

      const captured = yield* resolveRefCommit(gitDir, input.cwd, input.checkpointRef);
      if (captured === null) return false;

      const restored = yield* restoreFrom(operation, input.cwd, captured);
      if (restored.exitCode === 0) {
        return true;
      }

      if (!MISSING_REVISION_PATTERN.test(restored.stderr)) {
        return yield* new VcsProcessExitError({
          operation,
          command: "jj restore",
          cwd: input.cwd,
          exitCode: restored.exitCode,
          detail: restored.stderr.trim() || "jj restore failed.",
        });
      }

      yield* restoreThroughGitObject(operation, gitDir, input.cwd, captured);
      return true;
    }),

    diffCheckpoints: Effect.fn("JjVcsDriver.checkpoints.diffCheckpoints")(function* (input) {
      const operation = "JjVcsDriver.checkpoints.diffCheckpoints";
      yield* Effect.annotateCurrentSpan({
        "checkpoint.cwd": input.cwd,
        "checkpoint.from_ref": input.fromCheckpointRef,
        "checkpoint.to_ref": input.toCheckpointRef,
        "checkpoint.ignore_whitespace": input.ignoreWhitespace,
        "checkpoint.format": input.format ?? "patch",
      });
      const gitDir = yield* deps.ensureGitDir(operation, input.cwd);
      if (input.filePaths?.length === 0) {
        return "";
      }

      const [fromOid, toOid] = yield* Effect.all([
        resolveRefCommit(gitDir, input.cwd, input.fromCheckpointRef),
        resolveRefCommit(gitDir, input.cwd, input.toCheckpointRef),
      ]);

      if (fromOid === null || toOid === null) {
        return yield* new VcsProcessExitError({
          operation,
          command: "git diff",
          cwd: input.cwd,
          exitCode: 1,
          detail: CHECKPOINT_REF_UNAVAILABLE_DETAIL,
        });
      }

      // The work tree makes `.` the project directory, matching restore's scope.
      const workTree = yield* deps.workspaceRoot(input.cwd);
      const result = yield* colocatedGitCommand(
        deps.process,
        operation,
        { gitDir, workTree, cwd: input.cwd },
        [
          "diff",
          ...(input.format === "numstat" ? ["--numstat", "-z"] : ["--patch"]),
          "--no-color",
          "--no-ext-diff",
          "--no-textconv",
          ...PATCH_RENDER_PREFIX_ARGS,
          ...(input.ignoreWhitespace ? ["--ignore-all-space"] : []),
          fromOid,
          toOid,
          ...(input.filePaths
            ? [
                "--",
                ...input.filePaths.map((path) => `:(top,literal)${path}`),
                ...JJ_CONFLICT_PATHSPECS.slice(2),
              ]
            : JJ_CONFLICT_PATHSPECS),
        ],
        {
          allowNonZeroExit: true,
          maxOutputBytes: CHECKPOINT_DIFF_MAX_OUTPUT_BYTES,
          outputMode: input.format === "numstat" ? "error" : "truncate",
        },
      );

      if (result.exitCode !== 0) {
        return yield* new VcsProcessExitError({
          operation,
          command: "git diff",
          cwd: input.cwd,
          exitCode: result.exitCode,
          detail: result.stderr.trim() || CHECKPOINT_REF_UNAVAILABLE_DETAIL,
        });
      }

      return result.stdout;
    }),

    listAuthoredPaths: Effect.fn("JjVcsDriver.checkpoints.listAuthoredPaths")(function* (input) {
      const operation = "JjVcsDriver.checkpoints.listAuthoredPaths";
      const gitDir = yield* deps.ensureGitDir(operation, input.cwd);
      const run = (args: ReadonlyArray<string>) =>
        colocatedGitCommand(deps.process, operation, { gitDir, cwd: input.cwd }, args, {
          maxOutputBytes: CHECKPOINT_DIFF_MAX_OUTPUT_BYTES,
          outputMode: "error",
        });
      const heads = yield* run([
        "log",
        "--no-walk=unsorted",
        "--format=%P",
        `${input.fromCheckpointRef}^{commit}`,
        `${input.toCheckpointRef}^{commit}`,
      ]);
      const [fromLine = "", toLine = ""] = heads.stdout.trimEnd().split("\n");
      const startParents = fromLine.split(" ").filter(Boolean);
      const endParents = toLine.split(" ").filter(Boolean);
      // A merge snapshot cannot distinguish the agent's edits from either parent's contribution.
      if (startParents.length !== 1 || endParents.length !== 1) {
        return null;
      }
      const [startHead = ""] = startParents;
      const [endHead = ""] = endParents;
      const captureLog = yield* run([
        "reflog",
        "show",
        "-1",
        "--format=%gD",
        "--date=unix",
        input.fromCheckpointRef,
      ]);
      const capturedAt = /@\{(\d+)\}/.exec(captureLog.stdout)?.[1];
      // Older checkpoint refs have no capture-time metadata; commit time is not capture time in jj.
      if (capturedAt === undefined) {
        return null;
      }
      if (startHead === "" || endHead === "" || startHead === endHead) {
        return null;
      }
      const listPaths = (args: ReadonlyArray<string>) =>
        run([
          ...args,
          "--name-only",
          "-z",
          "--no-renames",
          "--no-ext-diff",
          ...JJ_CONFLICT_PATHSPECS,
        ]).pipe(Effect.map((result) => result.stdout.split("\0")));
      const pathLists = yield* Effect.all(
        [
          listPaths(["diff", startHead, `${input.fromCheckpointRef}^{commit}`]),
          listPaths(["diff", endHead, `${input.toCheckpointRef}^{commit}`]),
          listPaths(["log", "--format=", "--diff-merges=remerge", `${endHead}..${startHead}`]),
          listPaths([
            "log",
            "--format=",
            "--diff-merges=remerge",
            `--since=@${capturedAt}`,
            `${startHead}..${endHead}`,
          ]),
        ],
        { concurrency: "unbounded" },
      );
      return new Set(pathLists.flat().filter((path) => path.length > 0));
    }),

    deleteCheckpointRefs: Effect.fn("JjVcsDriver.checkpoints.deleteCheckpointRefs")(
      function* (input) {
        const operation = "JjVcsDriver.checkpoints.deleteCheckpointRefs";
        const gitDir = yield* deps.ensureGitDir(operation, input.cwd);

        yield* Effect.forEach(
          input.checkpointRefs,
          (checkpointRef) =>
            colocatedGitCommand(
              deps.process,
              operation,
              { gitDir, cwd: input.cwd },
              ["update-ref", "-d", checkpointRef],
              { allowNonZeroExit: true },
            ),
          { discard: true },
        );
      },
    ),
  };
};
