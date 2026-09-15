import { type NextRequest, NextResponse } from "next/server";

import {
  folderParam,
  intParam,
  MailInputError,
  mailErrorResponse,
  sendDraft,
} from "@/lib/mail";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ uid: string }> };

/** POST /mailbox/drafts/:uid/send  { folder } — send the draft as saved,
 * file it in Sent, remove it. Answers with what went out and the CRM
 * link it carried. */
export async function POST(request: NextRequest, { params }: Ctx) {
  try {
    const { uid } = await params;
    const body = await request.json().catch(() => null);
    if (!body || typeof body !== "object") {
      throw new MailInputError("Requête invalide");
    }
    const folder = folderParam(
      typeof body.folder === "string" ? body.folder : null,
    );
    return NextResponse.json(
      await sendDraft({ folder, uid: intParam(uid, "uid") }),
    );
  } catch (error) {
    return mailErrorResponse(error);
  }
}
