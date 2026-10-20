import { getServerUi } from "@/components/server-ui";
import { TalkitoIcon } from "@/components/TalkitoIcon";
import { AppShell } from "@/components/AppShell";
import { BackButton } from "@/components/BackButton";
import { ScreenHeader } from "@/components/ScreenHeader";
import { getSessionUser } from "@/lib/learning/profile";
import { getAchievementsSummary } from "@/lib/learning/achievements";

export const dynamic = "force-dynamic";

export default async function AchievementsPage() {
  const { t, locale } = await getServerUi();
  const user = await getSessionUser();
  const rows = await getAchievementsSummary(user.id);
  const unlockedCount = rows.filter((row) => row.unlockedAt).length;
  // A conquista bloqueada mais próxima de desbloquear merece o destaque.
  const featured = rows
    .filter((row) => !row.unlockedAt && row.progress && row.progress.target > 0)
    .map((row) => ({ row, pct: Math.min(1, row.progress!.current / row.progress!.target) }))
    .sort((a, b) => b.pct - a.pct)[0];

  return (
    <AppShell activeNav="perfil" section="progresso">
      <BackButton href="/perfil" label={t("ma.achievements.back")} />
      <ScreenHeader
        title={t("ma.achievements.title")}
        subtitle={t("ma.achievements.unlockedCount", { unlocked: String(unlockedCount), total: String(rows.length) })}
      />
      {featured ? (
        <section className="achievement-featured" aria-label={t("ma.achievements.next")}>
          <span className="achievement-featured-label">{t("ma.achievements.next")}</span>
          <div className="achievement-featured-body">
            <ProgressRing current={featured.row.progress!.current} target={featured.row.progress!.target} size={56} label={t("wu.achievements.completed", {percent:String(Math.round(featured.pct * 100))})} />
            <div>
              <div className="row-title">{featured.row.title}</div>
              <div className="row-meta">
                {t("ma.achievements.progress", { current: String(featured.row.progress!.current), target: String(featured.row.progress!.target), percent: String(Math.round(featured.pct * 100)) })}
              </div>
            </div>
          </div>
        </section>
      ) : null}
      <section className="section">
        <div className="row-list">
          {rows.map((row) => (
            <div className={`list-row${row.unlockedAt ? "" : " achievement-locked"}`} key={row.key}>
              <span className={`icon-circle ${row.unlockedAt ? "green" : ""}`}>
                {row.unlockedAt ? (
                  <TalkitoIcon name="trophy" size={24} />
                ) : (
                  <TalkitoIcon name="lock-gold" size={24} />
                )}
              </span>
              <div className="row-copy">
                <div className="row-title">{row.title}</div>
                <div className="row-meta">
                  {row.unlockedAt
                    ? t("ma.achievements.unlockedAt", { date: formatDate(row.unlockedAt, locale) })
                    : row.progress && row.progress.target > 0
                      ? `${row.description} · ${t("wu.achievements.progress", {current: String(Math.min(row.progress.current, row.progress.target)), target: String(row.progress.target)})}`
                      : row.description}
                </div>
              </div>
              {!row.unlockedAt && row.progress && row.progress.target > 0 ? (
                <ProgressRing current={row.progress.current} target={row.progress.target} size={36} label={t("wu.achievements.completed", {percent:String(Math.round(Math.min(1,row.progress.current/row.progress.target)*100))})} />
              ) : null}
            </div>
          ))}
        </div>
      </section>
    </AppShell>
  );
}

/** Anel de progresso (SVG puro, server-safe): traço da seção sobre hairline. */
function ProgressRing({ current, target, size, label }: { current: number; target: number; size: number; label: string }) {
  const pct = Math.max(0, Math.min(1, target > 0 ? current / target : 0));
  const stroke = 4;
  const radius = (size - stroke) / 2;
  const circumference = 2 * Math.PI * radius;
  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} role="img" aria-label={label}>
      <circle cx={size / 2} cy={size / 2} r={radius} fill="none" stroke="var(--line-soft)" strokeWidth={stroke} />
      <circle
        cx={size / 2}
        cy={size / 2}
        r={radius}
        fill="none"
        stroke="var(--section-text)"
        strokeWidth={stroke}
        strokeLinecap="round"
        strokeDasharray={circumference}
        strokeDashoffset={circumference * (1 - pct)}
        transform={`rotate(-90 ${size / 2} ${size / 2})`}
      />
    </svg>
  );
}

function formatDate(value: string, locale: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "" : new Intl.DateTimeFormat(locale, { day: "2-digit", month: "short" }).format(date);
}
