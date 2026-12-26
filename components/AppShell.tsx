import { AchievementToast } from "./AchievementToast";
import { BottomNav, NavKey } from "./BottomNav";
import { DesktopSidebar } from "./DesktopSidebar";
import { SkipLink } from './SkipLink';

export type SectionKey = "chat" | "palavras" | "novas" | "calendario" | "progresso" | "neutral";

type AppShellProps = {
  children: React.ReactNode;
  activeNav?: NavKey;
  noNav?: boolean;
  section?: SectionKey;
  streak?: number;
};

export function AppShell({ children, activeNav, noNav = false, section, streak }: AppShellProps) {
  const shellClass = [
    "phone-shell",
    section ? `section-${section}` : "",
    noNav ? "shell-focused" : "shell-with-sidebar"
  ].filter(Boolean).join(" ");

  return (
    <>
      <SkipLink />
      <div className={shellClass}>
        {!noNav ? <DesktopSidebar active={activeNav} streak={streak} /> : null}
        <main className="shell-main">
          <div className={noNav ? "screen no-nav" : "screen"} id="main-content" tabIndex={-1}>{children}</div>
        </main>
        {!noNav ? <BottomNav active={activeNav} /> : null}
        <AchievementToast />
      </div>
    </>
  );
}
