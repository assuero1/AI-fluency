import { comboSoundName, type SoundName } from "./ui-sound";
export { comboAfterAnswer, initialComboState, type ComboState } from "@talkito/contracts";

export function comboSoundForStreak(streak: number): SoundName {
  return comboSoundName(streak);
}
