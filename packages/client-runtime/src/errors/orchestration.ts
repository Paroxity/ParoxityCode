import { GitCommandError } from "@t3tools/contracts/git";
import { OrchestrationDispatchCommandError } from "@t3tools/contracts/orchestrationDispatch";
import { OrchestrationV2ThreadLaunchError } from "@t3tools/contracts/orchestrationV2";
import * as Schema from "effect/Schema";
import { mSource } from "gt-i18n";
import type { M } from "gt-i18n";

import { thrownErrorMessage } from "./translatable.ts";

const isOrchestrationDispatchCommandError = Schema.is(OrchestrationDispatchCommandError);
const isGitCommandError = Schema.is(GitCommandError);
const isOrchestrationV2ThreadLaunchError = Schema.is(OrchestrationV2ThreadLaunchError);

export function wasBootstrapThreadDeleted(error: unknown): boolean {
  return (
    isOrchestrationDispatchCommandError(error) && error.bootstrapThreadDisposition === "deleted"
  );
}

export function wasBootstrapThreadNotCreated(error: unknown): boolean {
  return (
    isOrchestrationDispatchCommandError(error) && error.bootstrapThreadDisposition === "not-created"
  );
}

/** Prefer the server's unsupported-VCS reason without changing ordinary error copy. */
export function vcsOperationErrorMessage(
  error: unknown,
  fallback: string,
  resolve: M = mSource,
): string {
  if (isGitCommandError(error) && error.reason === "unsupported_repository") {
    return error.detail;
  }
  return thrownErrorMessage(error, resolve) ?? fallback;
}

export function wasLaunchThreadIdTaken(error: unknown): boolean {
  return isOrchestrationV2ThreadLaunchError(error) && error.threadIdTaken === true;
}
