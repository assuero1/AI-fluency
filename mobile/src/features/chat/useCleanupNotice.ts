import { useCallback, useEffect, useState } from 'react';
import { router, useFocusEffect } from 'expo-router';

import { consumeCleanupNoticeParam, createCleanupNoticeController } from '@/features/chat/cleanup-notice';

export function useCleanupNotice(raw: string | string[] | undefined) {
  const [controller] = useState(createCleanupNoticeController);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    consumeCleanupNoticeParam(
      controller,
      raw,
      setNotice,
      () => router.setParams({ cleanupNotice: undefined }),
    );
  }, [controller, raw]);

  useFocusEffect(useCallback(() => () => {
    setNotice(controller.blur().notice);
  }, [controller]));

  return notice;
}
