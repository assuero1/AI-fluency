import { NativeLanguagePreferences } from "@/components/NativeLanguagePreferences";
import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { LogoutButton } from "@/components/LogoutButton";
import { ProfilePreferences } from "@/components/ProfilePreferences";
import { ScreenHeader } from "@/components/ScreenHeader";
import { TalkitoIcon } from "@/components/TalkitoIcon";
import { getProfileSettings } from "@/lib/learning/account";
import { getProgressData } from "@/lib/learning/progress";
import { getServerUi } from "@/components/server-ui";

export const dynamic = "force-dynamic";

export default async function ProfilePage() {
  const { t } = await getServerUi();
  const [profile, progress] = await Promise.all([getProfileSettings(), getProgressData()]);

  return (
    <AppShell activeNav="perfil" section="neutral" streak={progress.streak}>
      <ScreenHeader streak={progress.streak} title={t('nav.profile')} subtitle={t('wu.profile.aiPreferences')} />
      <NativeLanguagePreferences available={profile.capabilities.nativeLanguages} />
      <ProfilePreferences initial={profile} />
      <section className="section">
        <div className="settings-list">
          <Link className="settings-row" href="/calendario">
            <span className="selector-item"><TalkitoIcon name="calendar-desk" size={24} /> {t('wu.profile.calendar')}</span>
            <ChevronRight aria-hidden="true" size={18} />
          </Link>
        </div>
        <div className="mt-4">
          <LogoutButton />
        </div>
      </section>
    </AppShell>
  );
}
