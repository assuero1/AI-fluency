import { handleApiError, jsonOk } from "@/lib/api/responses";
import { LearningStateError } from "@/lib/learning/access";
import { acknowledgeStreakMilestone } from "@/lib/learning/streak-milestone-ack";
import { getActiveLanguageProfile, getSessionUser } from "@/lib/learning/profile";
import { STREAK_MILESTONES } from "@/lib/learning/streak";
import { dateKeyInTimeZone, resolveTimeZone } from "@/lib/learning/tz";
import { getTeableClient } from "@/lib/supabase/client";

// Confirma que o usuário já viu a celebração do marco atual, para ela não
// reaparecer em todo carregamento da Home.
export async function POST(request: Request) {
  try {
    const user = await getSessionUser();
    const profile = await getActiveLanguageProfile(user);
    if (!profile) throw new LearningStateError("Perfil de aprendizagem indisponível.", 404);
    const payload = await request.json().catch(() => ({})) as { milestone?: unknown };
    const milestone = Number(payload.milestone);
    if (!STREAK_MILESTONES.includes(milestone as typeof STREAK_MILESTONES[number]) || milestone > Number(user.fields.current_streak ?? 0)) {
      throw new LearningStateError("Marco de sequência inválido.", 400);
    }
    const day = dateKeyInTimeZone(new Date(), resolveTimeZone(user.fields.timezone));
    const client = getTeableClient();
    const result = await acknowledgeStreakMilestone({ userId: user.id, profileId: profile.id, day, milestone }, {
      rpc: ({ profileId, milestone: acknowledgedMilestone }) => client.acknowledgeStreakMilestone(profileId, acknowledgedMilestone),
    });
    return jsonOk({ ok: true, ...result });
  } catch (error) { return handleApiError(error); }
}
