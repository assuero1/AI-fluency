import { handleApiError, jsonOk } from '@/lib/api/responses';
import { reportAiContent } from '@/lib/learning/content-reports';
export async function POST(request: Request) {
  try {
    const body = await request.json();
    return jsonOk(await reportAiContent(body.messageId, body.reason), { status: 201 });
  } catch (error) { return handleApiError(error); }
}
