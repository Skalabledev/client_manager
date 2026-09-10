import type { NextRequest } from "next/server";

import {
  folderParam,
  getAttachment,
  intParam,
  mailErrorResponse,
} from "@/lib/mail";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ uid: string; index: string }> };

/** GET /mailbox/messages/:uid/attachments/:index?folder=INBOX — the file. */
export async function GET(request: NextRequest, { params }: Ctx) {
  try {
    const { uid, index } = await params;
    const folder = folderParam(request.nextUrl.searchParams.get("folder"));
    const file = await getAttachment(
      folder,
      intParam(uid, "uid"),
      intParam(index, "index"),
    );

    // Always as a download, never rendered: an HTML attachment served
    // inline would run in this origin, right behind the auth cookie.
    // The plain `filename=` is the ASCII fallback; the UTF-8 form after it
    // carries the real name. A raw non-Latin-1 byte in a header makes Node
    // refuse to send the response at all.
    const safeName = file.filename.replace(/[^\x20-\x7e]|["\\]/g, "_");
    return new Response(new Uint8Array(file.content), {
      headers: {
        "content-type": file.contentType,
        "content-length": String(file.content.length),
        "content-disposition": `attachment; filename="${safeName}"; filename*=UTF-8''${encodeURIComponent(file.filename)}`,
        "x-content-type-options": "nosniff",
        "cache-control": "private, no-store",
      },
    });
  } catch (error) {
    return mailErrorResponse(error);
  }
}
