export type CleanupNoticeSnapshot = { notice: string | null; shouldClear: boolean };

export function createCleanupNoticeController() {
  let notice: string | null = null;
  const consumed = new Set<string>();

  return {
    receive(raw: string | string[] | undefined): CleanupNoticeSnapshot {
      const incoming = (Array.isArray(raw) ? raw[0] : raw)?.trim() || null;
      if (!incoming || consumed.has(incoming)) return { notice, shouldClear: false };
      consumed.add(incoming);
      notice = incoming;
      return { notice, shouldClear: true };
    },
    blur(): CleanupNoticeSnapshot {
      notice = null;
      return { notice, shouldClear: false };
    },
    getSnapshot(): CleanupNoticeSnapshot {
      return { notice, shouldClear: false };
    },
  };
}

export function consumeCleanupNoticeParam(
  controller: ReturnType<typeof createCleanupNoticeController>,
  raw: string | string[] | undefined,
  show: (notice: string | null) => void,
  clearParam: () => void,
) {
  const update = controller.receive(raw);
  if (!update.shouldClear) return false;
  show(update.notice);
  clearParam();
  return true;
}
