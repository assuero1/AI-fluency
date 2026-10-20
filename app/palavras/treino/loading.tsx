import { AppShell } from "@/components/AppShell";
import { LocalizedLoadingScene } from "@/components/LocalizedLoadingScene";

export default function Loading() {
  return (
    <AppShell activeNav="palavras" section="palavras" noNav>
      <LocalizedLoadingScene moment="enter" palette="palavras" message="wu.misc.loadingReview" />
    </AppShell>
  );
}
