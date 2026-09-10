import { type NextRequest, NextResponse } from "next/server";

import {
  folderParam,
  intParam,
  LIST_LIMIT,
  listMessages,
  mailErrorResponse,
} from "@/lib/mail";

export const dynamic = "force-dynamic";

/** GET /mailbox/messages?folder=INBOX&offset=0 — newest first, one page. */
export async function GET(request: NextRequest) {
  const q = request.nextUrl.searchParams;
  try {
    const folder = folderParam(q.get("folder"));
    const offset = intParam(q.get("offset") ?? "0", "offset");
    const limit = Math.min(
      intParam(q.get("limit") ?? String(LIST_LIMIT), "limit") || LIST_LIMIT,
      200,
    );
    return NextResponse.json(await listMessages(folder, offset, limit));
  } catch (error) {
    return mailErrorResponse(error);
  }
}
