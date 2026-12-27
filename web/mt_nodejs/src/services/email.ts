// @ts-nocheck
import { Resend } from 'resend';

const RESEND_API_KEY = process.env.RESEND_API_KEY || '';
const EMAIL_FROM     = process.env.EMAIL_FROM || 'onboarding@resend.dev';
const FRONTEND_URL   = process.env.FRONTEND_URL || 'https://app.piptraderai.com';

let resend: Resend | null = null;
if (RESEND_API_KEY) {
  resend = new Resend(RESEND_API_KEY);
}

export async function sendVerificationEmail(to: string, token: string): Promise<boolean> {
  if (!resend) {
    console.warn('[email] RESEND_API_KEY not set — skipping send to', to);
    return false;
  }
  const link = `${FRONTEND_URL}/verify-email?token=${token}`;
  try {
    const { data, error } = await resend.emails.send({
      from: EMAIL_FROM,
      to: [to],
      subject: 'Verify your email — PipTrader AI',
      html: `
<!doctype html>
<html>
  <body style="font-family: -apple-system, system-ui, Segoe UI, sans-serif; background:#f8fafc; margin:0; padding:24px;">
    <div style="max-width:520px; margin:0 auto; background:#fff; border-radius:12px; padding:32px; box-shadow:0 2px 12px rgba(0,0,0,0.05);">
      <h2 style="margin:0 0 12px; color:#0f172a;">Verify your email</h2>
      <p style="color:#475569; font-size:15px; line-height:1.6;">Click below to verify your email and activate your PipTrader AI account. This link expires in 24 hours.</p>
      <div style="margin:24px 0;">
        <a href="${link}" style="display:inline-block; padding:14px 28px; background:#10b981; color:#fff; text-decoration:none; font-weight:600; border-radius:8px;">
          Verify email
        </a>
      </div>
      <p style="color:#64748b; font-size:13px; line-height:1.6;">
        Or paste this in your browser:<br>
        <span style="font-family:monospace; word-break:break-all; color:#334155;">${link}</span>
      </p>
      <hr style="margin:24px 0; border:none; border-top:1px solid #e2e8f0;">
      <p style="color:#94a3b8; font-size:12px; margin:0;">If you didn't create this account, ignore this email.</p>
    </div>
  </body>
</html>`,
    });
    if (error) {
      console.error('[email] Resend rejected:', error);
      return false;
    }
    console.log('[email] verification sent →', to, '| id:', (data as any)?.id || '(no id)');
    return true;
  } catch (err: any) {
    console.error('[email] send failed:', err.message);
    return false;
  }
}
