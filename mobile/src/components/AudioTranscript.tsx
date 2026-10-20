import { Fragment, memo, useMemo, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { AppText as Text } from '@/components/AppText';

import { SelectableMessage } from '@/features/chat/SelectableMessage';
import { colors, radii } from '@/theme/tokens';
import { useUiLanguage } from '@/i18n/LanguageProvider';

import { transcriptLinePropsEqual, type AudioTranscriptLineProps } from './audio-transcript-lines';
import {
  createAudioTranscriptModel,
  shouldShowAudioTranscript,
  type AudioVisualState,
} from './audio-transcript-model';

type Props = {
  text: string;
  state: AudioVisualState;
  showTranscript: boolean;
  onSeek: (sentenceIndex: number, seconds: number) => void;
  renderTools?: () => ReactNode;
};

// Linhas inativas têm props estáveis (text/active/tokens undefined) e pulam o
// re-render a cada troca de palavra; só a frase ativa re-renderiza.
const AudioTranscriptLine = memo(function AudioTranscriptLine({ index, text, active, tokens, onSeek, renderGestureTarget }: AudioTranscriptLineProps) {
  const { t } = useUiLanguage();
  if (!tokens) {
    return (
      <Fragment>
        {renderGestureTarget({
          accessibilityLabel: text,
          children: text,
          style: [styles.line, active && styles.activeLine],
        })}
      </Fragment>
    );
  }
  return (
    <Text accessible={false} importantForAccessibility="no" style={[styles.line, active && styles.activeLine]}>
      {tokens.map((token, tokenIndex) => (
        <Fragment key={`${tokenIndex}-${token.text}`}>
          {renderGestureTarget({
            accessibilityLabel: token.start !== undefined ? t('ma.audio.listenFrom', { word: token.text }) : token.text,
            children: token.text,
            onPress: token.start !== undefined ? () => onSeek(index, token.start as number) : undefined,
            style: [styles.word, token.active && styles.activeWord],
          })}
          {token.spaceAfter}
        </Fragment>
      ))}
    </Text>
  );
}, transcriptLinePropsEqual);

export function AudioTranscript({ text, state, showTranscript, onSeek, renderTools }: Props) {
  const model = useMemo(() => createAudioTranscriptModel(text, state), [state, text]);
  if (!shouldShowAudioTranscript(showTranscript, state.status)) return null;

  return (
    <SelectableMessage
      renderContent={(renderGestureTarget) => (
        <View accessible={false} importantForAccessibility="no" style={styles.lines}>
          {model.lines.map((line, lineIndex) => (
            <AudioTranscriptLine
              key={lineIndex}
              index={lineIndex}
              text={line.text}
              active={line.active}
              tokens={line.tokens}
              onSeek={onSeek}
              renderGestureTarget={renderGestureTarget}
            />
          ))}
        </View>
      )}
      renderTools={renderTools}
      text={text}
    />
  );
}

const styles = StyleSheet.create({
  lines: { gap: 2 },
  line: { marginHorizontal: -6, paddingHorizontal: 6, paddingVertical: 1, borderRadius: radii.xs, color: colors.text, fontSize: 16, lineHeight: 23, fontWeight: '600' },
  activeLine: { backgroundColor: colors.chatSoft },
  word: { borderRadius: radii.xs },
  activeWord: { backgroundColor: '#C6DFC8', color: colors.brandDeep },
});
