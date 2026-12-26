"use client";

import { ChatSetupPanel, type ConfirmedConversationStart, type ConversationStartDraft } from "./ChatSetupPanel";
import { ModalDialog } from "./ModalDialog";
import { TalkitoIcon } from "./TalkitoIcon";
import { useUiLanguage } from "./LanguageProvider";
import type { HomeSuggestion } from "@/lib/learning/home";

export type { ConfirmedConversationStart, ConversationStartDraft };

type ConversationSetupDialogProps = {
  availablePracticeWords?: number;
  busy: boolean;
  draft: ConversationStartDraft;
  suggestions?: HomeSuggestion[];
  onCancel: () => void;
  onConfirm: (input: ConfirmedConversationStart) => Promise<void> | void;
};

export function ConversationSetupDialog({
  availablePracticeWords = 0,
  busy,
  draft,
  suggestions = [],
  onCancel,
  onConfirm
}: ConversationSetupDialogProps) {
  const { t } = useUiLanguage();

  return (
    <ModalDialog
      busy={busy}
      descriptionId="conversation-setup-description"
      onClose={onCancel}
      titleId="conversation-setup-title"
    >
      <div className="setup-modal-header">
        <TalkitoIcon name="listening-bubble" size={32} />
        <div>
          <h2 id="conversation-setup-title" className="section-title" style={{ margin: 0 }}>{t("wu.setup.title")}</h2>
          <p className="row-meta" id="conversation-setup-description" style={{ margin: 0 }}>
            {t("chat.subtitle")}
          </p>
        </div>
      </div>

      <ChatSetupPanel
        availablePracticeWords={availablePracticeWords}
        busy={busy}
        draft={draft}
        onCancel={onCancel}
        onConfirm={onConfirm}
        suggestions={suggestions}
      />
    </ModalDialog>
  );
}
