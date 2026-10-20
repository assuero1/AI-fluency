import { AppShell } from "@/components/AppShell";
import { LocalizedLoadingScene } from "@/components/LocalizedLoadingScene";

export default function Loading() {
  return (
    <AppShell section="progresso">
      <LocalizedLoadingScene moment="enter" palette="progresso" message="wu.misc.loadingProgress" />
    </AppShell>
  );
}
