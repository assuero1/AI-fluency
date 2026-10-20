import { useUiLanguage } from '@/i18n/LanguageProvider';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import type { ChatExitDialogName } from './useChatExit';

export function ChatExitDialog({
  dialog,
  busy,
  disabled,
  error,
  onContinue,
  onAbandon,
  onFinish,
}: {
  dialog: ChatExitDialogName | null;
  busy: boolean;
  disabled?: boolean;
  error: string | null;
  onContinue: () => void;
  onAbandon: () => void;
  onFinish: () => void;
}) {
  const { t } = useUiLanguage();
  if (!dialog) return null;
  const finishing = dialog === 'finish';
  return <ConfirmDialog
    busy={busy}
    cancelLabel={finishing ? t('chat.keepTalking') : t('chat.keepPracticing')}
    confirmLabel={finishing ? t('chat.finish') : t('chat.abandon')}
    confirmVariant={finishing ? 'primary' : 'danger'}
    disabled={disabled}
    description={finishing
      ? t('chat.finishDescription')
      : t('chat.abandonDescription')}
    errorMessage={error === 'Não foi possível confirmar o encerramento. Tente novamente.' ? t('ma.chat.exitConfirmFailed') : error === 'Parte da limpeza local não foi concluída.' ? t('ma.chat.cleanupPartFailed') : error ?? undefined}
    icon={finishing ? 'teacher-chameleon' : 'log-out'}
    onCancel={onContinue}
    onConfirm={finishing ? onFinish : onAbandon}
    section="chat"
    title={finishing ? t('chat.finishQuestion') : t('chat.abandonQuestion')}
    visible
  />;
}
