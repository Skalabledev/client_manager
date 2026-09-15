import { type NextRequest, NextResponse } from "next/server";

import {
  deleteDraft,
  folderParam,
  intParam,
  mailErrorResponse,
} from "@/lib/mail";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ uid: string }> };

/** DELETE /mailbox/drafts/:uid?folder=Drafts — discard a draft for good.
 * Refuses anything that is not flagged as a draft. */
export async function DELETE(request: NextRequest, { params }: Ctx) {
  try {
    const { uid } = await params;
    const folder = folderParam(request.nextUrl.searchParams.get("folder"));
    await deleteDraft({ folder, uid: intParam(uid, "uid") });
    return NextResponse.json({ ok: true });
  } catch (error) {
    return mailErrorResponse(error);
  }
}
