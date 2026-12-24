import type { Assignment, ClaimResult, TaskStatus } from "./board";

export type BoardClient = ReturnType<typeof boardClient>;

export function boardClient(baseUrl: string) {
  const post = async <T>(path: string, body: unknown): Promise<T> => {
    const r = await fetch(baseUrl + path, { method: "POST", body: JSON.stringify(body) });
    if (!r.ok) throw new Error(`board ${path}: ${r.status} ${await r.text()}`);
    return (await r.json()) as T;
  };
  return {
    next: (worker: string, leaseMs?: number) => post<Assignment | null>("/next", { worker, leaseMs }),
    claim: (worker: string, paths: string[], leaseMs?: number) => post<ClaimResult>("/claim", { worker, paths, leaseMs }),
    heartbeat: async (claimId: number, worker: string, leaseMs?: number) => (await post<{ ok: boolean }>("/heartbeat", { claimId, worker, leaseMs })).ok,
    release: async (claimId: number, worker: string) => (await post<{ ok: boolean }>("/release", { claimId, worker })).ok,
    complete: async (taskId: string, worker: string) => (await post<{ ok: boolean }>("/complete", { taskId, worker })).ok,
    async status(): Promise<TaskStatus[]> {
      const r = await fetch(baseUrl + "/status");
      if (!r.ok) throw new Error(`board /status: ${r.status}`);
      return (await r.json()) as TaskStatus[];
    },
  };
}
