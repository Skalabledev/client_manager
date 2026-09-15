import { type NextRequest, NextResponse } from "next/server";

import {
  draftRefFromBody,
  MailInputError,
  mailErrorResponse,
  outgoingFromBody,
  saveDraft,
} from "@/lib/mail";

export const dynamic = "force-dynamic";

/** POST /mailbox/drafts — the composer's fields plus an optional
 * `replace: { folder, uid }`, the previous version to supersede. Answers
 * with the new `{ folder, uid }`. */
export async function POST(request: NextRequest) {
  try {
    const body = await request.json().catch(() => null);
    if (!body || typeof body !== "object") {
      throw new MailInputError("Requête invalide");
    }
    const mail = outgoingFromBody(body);
    const replace = draftRefFromBody(body.replace);
    return NextResponse.json(await saveDraft(mail, replace));
  } catch (error) {
    return mailErrorResponse(error);
  }
}
