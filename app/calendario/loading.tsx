import { AppShell } from "@/components/AppShell";
import { LocalizedLoadingScene } from "@/components/LocalizedLoadingScene";

export default function Loading() {
  return (
    <AppShell activeNav="calendario" section="calendario">
      <LocalizedLoadingScene moment="enter" palette="calendario" message="wu.misc.loadingCalendar" />
    </AppShell>
  );
}
