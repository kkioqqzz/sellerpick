import nodemailer from "nodemailer";

// SMTP_URL 예: smtps://user:pass@smtp.gmail.com:465 . 없으면 메일은 보내지 않고 false.
export async function sendMail(m: { to: string; replyTo?: string; subject: string; text: string; attachments?: { filename: string; content: string | Buffer }[] }) {
  if (!process.env.SMTP_URL) return false;
  const t = nodemailer.createTransport(process.env.SMTP_URL);
  await t.sendMail({ from: process.env.MAIL_FROM ?? "셀러픽 <no-reply@sellerpick.kr>", ...m });
  return true;
}
