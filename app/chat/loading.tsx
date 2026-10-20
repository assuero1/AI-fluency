import { AppShell } from "@/components/AppShell";
import { LocalizedLoadingScene } from "@/components/LocalizedLoadingScene";

export default function Loading() {
  return (
    <AppShell activeNav="chat" section="chat">
      <LocalizedLoadingScene moment="enter" palette="chat" message="wu.misc.loadingChat" />
    </AppShell>
  );
}
