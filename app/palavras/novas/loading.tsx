import { AppShell } from "@/components/AppShell";
import { LocalizedLoadingScene } from "@/components/LocalizedLoadingScene";

export default function Loading() {
  return (
    <AppShell activeNav="novas" section="novas" noNav>
      <LocalizedLoadingScene moment="enter" palette="palavras" message="wu.misc.loadingNewWords" />
    </AppShell>
  );
}
