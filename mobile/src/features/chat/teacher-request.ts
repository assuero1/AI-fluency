export type TeacherRequest = {
  signal: AbortSignal;
  settled: Promise<void>;
};

export function createTeacherRequestController() {
  let active: (TeacherRequest & { controller: AbortController; resolve: () => void }) | null = null;

  return {
    begin(): TeacherRequest | null {
      if (active) return null;
      const controller = new AbortController();
      let resolve!: () => void;
      const settled = new Promise<void>((done) => { resolve = done; });
      active = { controller, resolve, settled, signal: controller.signal };
      return active;
    },
    finish(request: TeacherRequest) {
      if (!active || active.signal !== request.signal) return;
      const completed = active;
      active = null;
      completed.resolve();
    },
    canClose() {
      return active === null;
    },
    async cancelAndWait() {
      const pending = active;
      if (!pending) return;
      pending.controller.abort();
      await pending.settled;
    },
  };
}
