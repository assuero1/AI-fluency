import { getSessionUser } from '@/lib/learning/profile';
import { setNativeLanguage, LanguageContextError } from '@/lib/learning/native-language';
import { handleApiError, jsonOk } from "@/lib/api/responses";
import { getProfileSettings, updatePersonalProfile } from "@/lib/learning/account";
import { updateSessionUserProfile } from "@/lib/learning/profile";

export async function GET() {
  try {
    return jsonOk({ ok: true, profile: await getProfileSettings() });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function PATCH(request: Request) {
  try {
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    if ('nativeLanguageCode' in body) {
      if (Object.keys(body).some(key => !['nativeLanguageCode', 'expectedLanguageSettingsVersion'].includes(key))) throw new LanguageContextError('invalid_language_settings_payload', 400);
      if (request.headers.get('X-Talkito-Learning-Contract') !== '2') throw new LanguageContextError('client_update_required', 409);
      const user = await getSessionUser();
      const language = await setNativeLanguage(user.id, body.nativeLanguageCode, body.expectedLanguageSettingsVersion as number);
      return jsonOk({ ok: true, ...language });
    }
    const record = await updatePersonalProfile({
      name: typeof body.name === "string" ? body.name : undefined,
      timezone: typeof body.timezone === "string" ? body.timezone : undefined,
      activeLanguageId: typeof body.activeLanguageId === "string" ? body.activeLanguageId : undefined,
      dailyNewCardsQuota: typeof body.dailyNewCardsQuota === "number" ? body.dailyNewCardsQuota : undefined
    });
    return jsonOk({ ok: true, record });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as Record<string, unknown>;
    const record = await updateSessionUserProfile({
      name: typeof body.name === "string" ? body.name : undefined,
      timezone: typeof body.timezone === "string" ? body.timezone : undefined
    });
    return jsonOk({ ok: true, record }, { status: 201 });
  } catch (error) {
    return handleApiError(error);
  }
}
