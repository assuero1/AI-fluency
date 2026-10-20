import { useUiLanguage } from '@/i18n/LanguageProvider';
import { RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { AppText as Text } from '@/components/AppText';
import { useQuery } from '@tanstack/react-query';
import { SafeAreaView } from 'react-native-safe-area-context';
import Svg, { Circle } from 'react-native-svg';

import { apiRequest } from '@/api/client';
import { learningKeys, learningQueryOptions } from '@/api/query-keys';
import { useLearningScope } from '@/auth/learning-session';
import { AppBottomNav } from '@/components/AppBottomNav';
import { BackButton } from '@/components/BackButton';
import { ActionButton } from '@/components/ActionButton';
import { EmptyState } from '@/components/EmptyState';
import { LoadingState } from '@/components/LoadingState';
import { Mascot } from '@/components/Mascot';
import { ScreenHeader } from '@/components/ScreenHeader';
import { TalkitoIcon } from '@/components/TalkitoIcon';
import { useManualRefresh } from '@/components/useManualRefresh';
import { colors, radii } from '@/theme/tokens';

type Achievement = { key: string; title: string; description: string; unlockedAt: string | null; progress: { current: number; target: number } | null };

export function AchievementsScreen() {
  const { t, locale } = useUiLanguage();
  const scope = useLearningScope();
  const query = useQuery({ ...learningQueryOptions(scope, learningKeys.achievements, ({ signal }) => apiRequest<{ ok: true; achievements: Achievement[] }>('/api/achievements', { signal })) });
  const manualRefresh = useManualRefresh(query.refetch);
  const rows = query.data?.achievements ?? [];
  const unlocked = rows.filter((row) => row.unlockedAt).length;
  const featured = rows.filter((row) => !row.unlockedAt && row.progress && row.progress.target > 0)
    .map((row) => ({ row, percentage: percent(row) }))
    .sort((a, b) => b.percentage - a.percentage)[0];

  return (
    <SafeAreaView edges={['top']} style={styles.safe}>
      <ScrollView contentContainerStyle={styles.content} refreshControl={<RefreshControl refreshing={manualRefresh.refreshing} onRefresh={manualRefresh.onRefresh} tintColor={colors.progress} />}>
        <BackButton label={t('ma.achievements.back')} />
        <ScreenHeader subtitle={t('ma.achievements.unlockedCount', { unlocked: String(unlocked), total: String(rows.length) })} title={t('ma.achievements.title')} />
        {!scope || query.isLoading ? <LoadingState section="progress" title={t('ma.achievements.loading')} variant="inline" /> : null}
        {featured ? (
          <View accessibilityLabel={t('ma.achievements.next')} style={styles.featured}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}><Mascot size={40} /><Text style={styles.eyebrow}>{t('ma.achievements.nextStep')}</Text></View>
            <View style={styles.featuredBody}>
              <ProgressRing locale={locale} current={featured.row.progress!.current} size={56} target={featured.row.progress!.target} />
              <View style={styles.flex}>
                <Text style={styles.featuredTitle}>{featured.row.title}</Text>
                <Text style={styles.meta}>{t('ma.achievements.progress', { current: String(featured.row.progress!.current), target: String(featured.row.progress!.target), percent: String(featured.percentage) })}</Text>
              </View>
            </View>
          </View>
        ) : null}
        {query.isSuccess && rows.length === 0 ? <EmptyState description={t('ma.achievements.emptyDescription')} talkitoIcon="trophy" title={t('ma.achievements.emptyTitle')} /> : null}
        <View style={styles.list}>
          {rows.map((row) => (
            <View key={row.key} style={[styles.row, !row.unlockedAt && styles.locked]}>
              <View style={[styles.icon, row.unlockedAt && styles.unlockedIcon]}>
                <TalkitoIcon name={row.unlockedAt ? 'trophy' : 'lock-gold'} size={44} />
              </View>
              <View style={styles.flex}>
                <Text style={styles.rowTitle}>{row.title}</Text>
                <Text style={styles.meta}>{row.unlockedAt
                  ? t('ma.achievements.unlockedAt', { date: formatDate(row.unlockedAt, locale) })
                  : row.progress && row.progress.target > 0
                    ? `${row.description} · ${t('ma.achievements.progress', { current: String(Math.min(row.progress.current, row.progress.target)), target: String(row.progress.target), percent: String(percent(row)) })}`
                    : row.description}</Text>
              </View>
              {!row.unlockedAt && row.progress && row.progress.target > 0 ? <ProgressRing locale={locale} current={row.progress.current} size={36} target={row.progress.target} /> : null}
            </View>
          ))}
        </View>
        {query.error ? <><Text accessibilityRole="alert" style={styles.error}>{query.error.message}</Text><ActionButton label={t('common.retry')} onPress={() => void query.refetch()} section="progress" variant="outline" /></> : null}
      </ScrollView>
      <AppBottomNav active="profile" />
    </SafeAreaView>
  );
}

function percent(row: Achievement) {
  return Math.min(100, Math.round(((row.progress?.current ?? 0) / Math.max(1, row.progress?.target ?? 1)) * 100));
}

function ProgressRing({ current, target, size, locale }: { current: number; target: number; size: number; locale: string }) {
  const { t } = useUiLanguage();
  const percentage = Math.max(0, Math.min(1, target > 0 ? current / target : 0));
  const stroke = 4;
  const radius = (size - stroke) / 2;
  const circumference = 2 * Math.PI * radius;
  return (
    <View accessible accessibilityLabel={t('ma.achievements.completedPercent', { percent: new Intl.NumberFormat(locale).format(Math.round(percentage * 100)) })} accessibilityRole="progressbar">
      <Svg height={size} viewBox={`0 0 ${size} ${size}`} width={size}>
        <Circle cx={size / 2} cy={size / 2} fill="none" r={radius} stroke={colors.line} strokeWidth={stroke} />
        <Circle cx={size / 2} cy={size / 2} fill="none" origin={`${size / 2}, ${size / 2}`} r={radius} rotation={-90} stroke={colors.sunText} strokeDasharray={`${circumference} ${circumference}`} strokeDashoffset={circumference * (1 - percentage)} strokeLinecap="round" strokeWidth={stroke} />
      </Svg>
    </View>
  );
}

function formatDate(value: string, locale: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '' : new Intl.DateTimeFormat(locale, { day: '2-digit', month: 'short' }).format(date);
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.background }, content: { padding: 22, paddingBottom: 32, gap: 19 },
  featured: { gap: 12, padding: 20, borderRadius: radii.large, backgroundColor: colors.sunSoft, borderWidth: 2, borderColor: colors.sunLine }, featuredBody: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  eyebrow: { color: colors.sunText, fontSize: 12, letterSpacing: 1, fontWeight: '900' }, featuredTitle: { color: colors.text, fontSize: 20, fontWeight: '900' }, meta: { color: colors.muted, fontSize: 12, lineHeight: 18 },
  list: { gap: 9 }, row: { minHeight: 82, padding: 14, flexDirection: 'row', alignItems: 'center', gap: 12, borderRadius: radii.medium, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.line }, locked: { opacity: 0.55 },
  icon: { width: 48, height: 48, alignItems: 'center', justifyContent: 'center', borderRadius: 24, backgroundColor: '#EEE9E1' }, unlockedIcon: { backgroundColor: colors.brandSoft }, flex: { minWidth: 0, flex: 1 }, rowTitle: { color: colors.text, fontSize: 16, fontWeight: '900' },
  error: { padding: 12, color: colors.danger, backgroundColor: colors.dangerSoft, borderRadius: radii.small },
});
