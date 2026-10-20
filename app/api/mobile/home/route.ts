import { handleApiError, jsonOk } from "@/lib/api/responses";
import { getLearningGate } from "@/lib/learning/access";
import { getHomeData } from "@/lib/learning/home";

export async function GET() {
  try {
    const access = await getLearningGate();
    if (access.gate !== "ready") return jsonOk({ ok: true, gate: access.gate });
    return jsonOk({ ok: true, gate: "ready", home: await getHomeData() });
  } catch (error) {
    return handleApiError(error);
  }
}
