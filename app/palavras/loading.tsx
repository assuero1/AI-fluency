import { AppShell } from "@/components/AppShell";
import { LocalizedLoadingScene } from "@/components/LocalizedLoadingScene";

export default function Loading() {
  return (
    <AppShell activeNav="palavras" section="palavras">
      <LocalizedLoadingScene moment="enter" palette="palavras" message="wu.misc.loadingWords" />
    </AppShell>
  );
}
