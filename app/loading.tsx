import { AppShell } from "@/components/AppShell";
import { LocalizedLoadingScene } from "@/components/LocalizedLoadingScene";

export default function Loading() {
  return (
    <AppShell noNav>
      <LocalizedLoadingScene moment="enter" palette="brand" message="wu.notice.loadingPractice" />
    </AppShell>
  );
}
