import type { Board } from "../fleet/board";
import type { TenantStore } from "../store/store";
import { appendAudit } from "./audit";

/** The claim board, with every task start, finish and refusal written to the account's audit log. */
export function auditedBoard(board: Board, t: TenantStore, enqueuer: string): Board {
  const log = (actor: string, action: string, target: string, detail?: Record<string, unknown>, at = Date.now()) =>
    appendAudit(t, { at, actor, action, target, ...(detail ? { detail } : {}) });
  return {
    ...board,
    async enqueue(task) { await board.enqueue(task); await log(enqueuer, "task.enqueue", task.id, { paths: task.paths }); },
    async next(a) {
      const r = await board.next(a);
      if (r) await log(a.worker, "task.claim", r.taskId, { claimId: r.claimId }, a.now.getTime());
      return r;
    },
    async complete(a) {
      const ok = await board.complete(a);
      await log(a.worker, ok ? "task.complete" : "task.complete-refused", a.taskId);
      return ok;
    },
    async release(a) { const ok = await board.release(a); await log(a.worker, ok ? "task.release" : "task.release-refused", String(a.claimId)); return ok; },
  } as Board;
}
