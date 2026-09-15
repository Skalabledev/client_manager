import { type NextRequest, NextResponse } from "next/server";

import {
  draftRefFromBody,
  MailInputError,
  mailErrorResponse,
  outgoingFromBody,
  sendMail,
} from "@/lib/mail";

export const dynamic = "force-dynamic";

/** POST /mailbox/send — { to, cc?, bcc?, subject, text, inReplyTo?,
 * references?, draft? }. With `draft: { folder, uid }`, that draft is
 * removed once the mail has gone. */
export async function POST(request: NextRequest) {
  try {
    const body = await request.json().catch(() => null);
    if (!body || typeof body !== "object") {
      throw new MailInputError("Requête invalide");
    }
    const mail = outgoingFromBody(body);
    const draft = draftRefFromBody(body.draft);
    return NextResponse.json(await sendMail(mail, draft));
  } catch (error) {
    return mailErrorResponse(error);
  }
}
