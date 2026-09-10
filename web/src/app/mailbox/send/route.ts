import { type NextRequest, NextResponse } from "next/server";

import { MailInputError, mailErrorResponse, sendMail } from "@/lib/mail";
import type { OutgoingMail } from "@/lib/mail-types";

export const dynamic = "force-dynamic";

const str = (v: unknown, max: number, name: string): string => {
  if (v === undefined || v === null) return "";
  if (typeof v !== "string") {
    throw new MailInputError(`Champ « ${name} » invalide`);
  }
  if (v.length > max) throw new MailInputError(`Champ « ${name} » trop long`);
  return v;
};

/** POST /mailbox/send — { to, cc?, bcc?, subject, text, inReplyTo?, references? } */
export async function POST(request: NextRequest) {
  try {
    const body = await request.json().catch(() => null);
    if (!body || typeof body !== "object") {
      throw new MailInputError("Requête invalide");
    }

    const mail: OutgoingMail = {
      to: str(body.to, 2000, "À"),
      cc: str(body.cc, 2000, "Cc"),
      bcc: str(body.bcc, 2000, "Cci"),
      subject: str(body.subject, 998, "Objet"),
      text: str(body.text, 200_000, "Message"),
      inReplyTo: str(body.inReplyTo, 998, "In-Reply-To"),
      references: Array.isArray(body.references)
        ? body.references
            .filter((r: unknown): r is string => typeof r === "string")
            .slice(0, 50)
        : [],
    };

    return NextResponse.json(await sendMail(mail));
  } catch (error) {
    return mailErrorResponse(error);
  }
}
