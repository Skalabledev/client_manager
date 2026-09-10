import { NextResponse } from "next/server";

import { listFolders, mailConfig, mailErrorResponse } from "@/lib/mail";

// Route handlers for the mailbox live under /mailbox/*, not /api/*: that
// prefix is rewritten wholesale to the Trust backend (see next.config.ts),
// the same reason /auth/* sits where it does. The auth proxy gates this
// prefix like any other page.

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const { address } = mailConfig();
    const folders = await listFolders();
    return NextResponse.json({ address, folders });
  } catch (error) {
    return mailErrorResponse(error);
  }
}
