import { Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { getEnv } from '../../config/env.js';

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

@Injectable()
export class ResendEmailService {
  private readonly logger = new Logger(ResendEmailService.name);

  async sendEmail(params: {
    to: string;
    subject: string;
    html: string;
    text: string;
  }): Promise<void> {
    const env = getEnv();
    const apiKey = env.RESEND_API_KEY?.trim();
    if (!apiKey) {
      this.logger.warn(
        'RESEND_API_KEY is not configured; cannot deliver OTP email.',
      );
      throw new ServiceUnavailableException(
        'Email delivery is not configured on the server. Set RESEND_API_KEY in Render Environment.',
      );
    }

    const resp = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: env.RESEND_FROM_EMAIL.trim(),
        to: [params.to.trim()],
        subject: params.subject,
        html: params.html,
        text: params.text,
      }),
    });

    if (!resp.ok) {
      const errBody = await resp.text().catch(() => '');
      this.logger.error(`Resend API error ${resp.status}: ${errBody.slice(0, 300)}`);
      throw new ServiceUnavailableException(
        'Failed to deliver verification email. Please verify RESEND_API_KEY and sender settings.',
      );
    }
  }

  async sendAdminOtpEmail(params: {
    to: string;
    adminName: string;
    otp: string;
    expiresMinutes: number;
    requestedIp?: string;
  }): Promise<void> {
    const safeName = escapeHtml(params.adminName);
    const safeOtp = escapeHtml(params.otp);
    const safeIp = params.requestedIp ? escapeHtml(params.requestedIp) : 'Unknown IP';

    const subject = "Bangin' Admin — Password Reset OTP";
    const text = [
      `Hello ${params.adminName},`,
      '',
      `Your one-time verification code to reset your Bangin' Admin password is: ${params.otp}`,
      '',
      `This code expires in ${params.expiresMinutes} minutes and can only be used once.`,
      `Request IP: ${params.requestedIp ?? 'Unknown'}`,
      '',
      'If you did not request this reset, ignore this email — your password has not been changed.',
    ].join('\n');

    const html = `
      <div style="font-family:Segoe UI,Arial,sans-serif;background:#111827;color:#F2F5FC;padding:28px;border-radius:12px;max-width:480px;margin:0 auto;">
        <h2 style="margin:0 0 8px;color:#E7BB58;">Bangin&apos; Admin Security</h2>
        <p style="margin:0 0 18px;color:#B8C4D9;font-size:14px;">Hello ${safeName}, use this one-time code to reset your administrator password:</p>
        <div style="background:#1A2539;border:1px solid #46536A;border-radius:10px;padding:18px;text-align:center;font-size:32px;font-weight:800;letter-spacing:8px;color:#F2F5FC;margin-bottom:18px;">
          ${safeOtp}
        </div>
        <p style="margin:0 0 10px;color:#B8C4D9;font-size:13px;">Expires in <strong>${params.expiresMinutes} minutes</strong>. Single use only.</p>
        <p style="margin:0;color:#8295C1;font-size:12px;">Request IP: ${safeIp}. If you did not request this, safely ignore this email.</p>
      </div>
    `;

    await this.sendEmail({ to: params.to, subject, html, text });
  }

  async sendPasswordChangedNotice(params: {
    to: string;
    adminName: string;
    requestedIp?: string;
  }): Promise<void> {
    const safeName = escapeHtml(params.adminName);
    const safeIp = params.requestedIp ? escapeHtml(params.requestedIp) : 'Unknown IP';
    const when = new Date().toISOString();

    await this.sendEmail({
      to: params.to,
      subject: "Bangin' Admin — Password Changed",
      text: `Hello ${params.adminName}, your Bangin' Admin password was reset at ${when} (IP: ${params.requestedIp ?? 'Unknown'}). All previous sessions were signed out. If this was not you, rotate your credentials immediately.`,
      html: `
        <div style="font-family:Segoe UI,Arial,sans-serif;background:#111827;color:#F2F5FC;padding:24px;border-radius:12px;max-width:480px;margin:0 auto;">
          <h2 style="margin:0 0 8px;color:#E7BB58;">Password Updated</h2>
          <p style="color:#B8C4D9;font-size:14px;">Hello ${safeName}, your Bangin&apos; Admin password was just changed via email OTP and all active sessions were revoked.</p>
          <p style="color:#8295C1;font-size:12px;">Time: ${escapeHtml(when)}<br/>IP: ${safeIp}</p>
        </div>
      `,
    });
  }
}
