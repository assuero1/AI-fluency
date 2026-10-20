import { getTeableClient } from '@/lib/supabase/client';
import { LanguageContextError, nativeLanguageCapabilities, validateNativeLanguageWrite } from '@/lib/learning/native-language';
import { handleApiError, jsonOk } from "@/lib/api/responses";
import { after } from "next/server";
import { warmKokoroLanguage } from "@/lib/kokoro/cache";
import {
  getActiveLanguageProfile,
  getOnboardingRedirectTarget,
  getSessionUser,
  OnboardingPayload
} from "@/lib/learning/profile";

export async function GET() {
  try {
    const user = await getSessionUser();
    const activeProfile = await getActiveLanguageProfile(user);
    const readiness = await getOnboardingRedirectTarget();

    return jsonOk({
      ok: true,
      user,
      activeProfile,
      ...readiness
    });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as OnboardingPayload & { mode?: "onboarding" | "language" };
    const sessionUser = await getSessionUser();
    if ('native_language_code' in body) {
      if (request.headers.get('X-Talkito-Learning-Contract') !== '2') throw new LanguageContextError('client_update_required', 409);
      validateNativeLanguageWrite(body.native_language_code, body.expectedLanguageSettingsVersion);
      if (!nativeLanguageCapabilities(sessionUser.fields).includes(body.native_language_code)) throw new LanguageContextError('native_language_unavailable', 409);
    }
    let result;
    try {
      result = await getTeableClient().saveOnboardingAtomically(sessionUser.id, body, body.native_language_code, body.expectedLanguageSettingsVersion);
    } catch (error) {
      if (error instanceof Error && error.message.includes('language_settings_conflict')) throw new LanguageContextError('language_settings_conflict', 409);
      if (error instanceof Error && error.message.includes('same_native_and_target')) throw new LanguageContextError('same_native_and_target', 400);
      throw error;
    }
    const { user, profile } = result;
    const readiness = await getOnboardingRedirectTarget();
    after(() => warmKokoroLanguage(profile.fields.language_code));

    return jsonOk(
      {
        ok: true,
        user,
        profile,
        ...readiness
      },
      { status: 201 }
    );
  } catch (error) {
    return handleApiError(error);
  }
}
