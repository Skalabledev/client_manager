import { type NextRequest, NextResponse } from "next/server";

import {
  folderParam,
  getMessage,
  intParam,
  MailInputError,
  mailErrorResponse,
  setSeen,
} from "@/lib/mail";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ uid: string }> };

/** GET /mailbox/messages/:uid?folder=INBOX — the parsed message. Reading
 * it marks it seen, as opening it in any mail client would. */
export async function GET(request: NextRequest, { params }: Ctx) {
  try {
    const { uid } = await params;
    const folder = folderParam(request.nextUrl.searchParams.get("folder"));
    return NextResponse.json(await getMessage(folder, intParam(uid, "uid")));
  } catch (error) {
    return mailErrorResponse(error);
  }
}

/** PATCH /mailbox/messages/:uid  { folder, seen } — flip the read flag. */
export async function PATCH(request: NextRequest, { params }: Ctx) {
  try {
    const { uid } = await params;
    const body = await request.json().catch(() => null);
    if (!body || typeof body.seen !== "boolean") {
      throw new MailInputError("Requête invalide");
    }
    const folder = folderParam(
      typeof body.folder === "string" ? body.folder : null,
    );
    await setSeen(folder, intParam(uid, "uid"), body.seen);
    return NextResponse.json({ ok: true });
  } catch (error) {
    return mailErrorResponse(error);
  }
}
