import { useUiLanguage } from '@/i18n/LanguageProvider';
import { useQuery } from '@tanstack/react-query';
import { router, usePathname } from 'expo-router';
import { Pressable, StyleSheet, View } from 'react-native';
import { AppText as Text } from '@/components/AppText';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { apiRequest } from '@/api/client';
import { learningKeys, learningQueryOptions } from '@/api/query-keys';
import { useLearningScope } from '@/auth/learning-session';
import { appBottomNavItems, resolveActiveNavKey, type ScreenNavKey } from '@/navigation/contract';
import { colors } from '@/theme/tokens';
import { isPngIcon, TalkitoIcon, type TalkitoIconName } from './TalkitoIcon';

const talkitoIcons: Record<(typeof appBottomNavItems)[number]['key'], TalkitoIconName> = {
  home: 'home',
  chat: 'speech-bubble',
  words: 'book-open',
  newWords: 'sparkles',
  profile: 'user-round',
};

const navLabels = { home: 'nav.home', chat: 'nav.converse', words: 'nav.words', newWords: 'nav.learn', profile: 'nav.profile' } as const;

export function AppBottomNav({ active }: { active: ScreenNavKey }) {
  const { t } = useUiLanguage();
  const scope = useLearningScope();
  const insets = useSafeAreaInsets();
  const pathname = usePathname();
  const activeKey = resolveActiveNavKey(pathname, active);
  const queue = useQuery({
    ...learningQueryOptions(scope, learningKeys.queue, ({ signal }) => apiRequest<{ ok: true; dueCount: number; newCount: number }>('/api/practice/queue-count', { signal })),
  });
  const wordCount = (queue.data?.dueCount ?? 0) + (queue.data?.newCount ?? 0);

  return (
    <View style={[styles.nav, { paddingBottom: Math.max(7, insets.bottom) }]}>
      {appBottomNavItems.map((item) => {
        const selected = activeKey === item.key;
        return (
          <Pressable
            accessibilityLabel={t(navLabels[item.key])}
            accessibilityRole="button"
            accessibilityState={{ selected }}
            key={item.key}
            onPress={() => router.replace(item.route)}
            style={({ pressed }) => [styles.item, selected && styles.selectedItem, pressed && styles.pressed]}
          >
            <View>
              <TalkitoIcon color={selected ? colors.brandDeep : colors.subtle} name={talkitoIcons[item.key]} size={isPngIcon(talkitoIcons[item.key]) ? 32 : 29} />
              {item.key === 'words' && wordCount > 0 ? (
                <View style={styles.badge}><Text style={styles.badgeText}>{wordCount > 9 ? '9+' : wordCount}</Text></View>
              ) : null}
            </View>
            <Text style={[styles.label, selected && styles.activeLabel]}>{t(navLabels[item.key])}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  nav: { minHeight: 72, paddingTop: 7, flexDirection: 'row', backgroundColor: colors.surface, borderTopWidth: 1, borderTopColor: colors.line },
  item: { minHeight: 56, marginHorizontal: 5, flex: 1, gap: 2, alignItems: 'center', justifyContent: 'center' },
  selectedItem: { backgroundColor: colors.brandSoft, borderRadius: 14 },
  pressed: { opacity: 0.55 },
  label: { color: colors.subtle, fontSize: 12, fontWeight: '800' },
  activeLabel: { color: colors.brandDeep },
  badge: { position: 'absolute', top: -4, right: -9, minWidth: 18, height: 18, paddingHorizontal: 4, alignItems: 'center', justifyContent: 'center', borderRadius: 11, backgroundColor: colors.danger, borderWidth: 2, borderColor: colors.surface },
  badgeText: { color: '#FFFFFF', fontSize: 9, fontWeight: '900' },
});
