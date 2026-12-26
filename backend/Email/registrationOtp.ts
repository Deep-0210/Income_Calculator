interface VerificationCopy {
    title: string;
    introduction: string;
    preheader: string;
    footer: string;
}

function verificationCodeEmail(otp: string, lifetimeMinutes: number, copy: VerificationCopy): { text: string; html: string } {
    if (!/^\d{6}$/.test(otp)) throw new Error('Invalid registration code');

    const text = [
        'Income Calculator',
        copy.title,
        copy.introduction,
        `Your verification code: ${otp}`,
        `Your code expires in ${lifetimeMinutes} minutes. Keep it private and never share it with anyone.`,
        copy.footer,
    ].join('\n\n');

    const html = `<!doctype html>
<html lang="en">
<head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>${copy.title} | Income Calculator</title>
</head>
<body style="margin:0;padding:0;background-color:#f1f5f3;font-family:Arial,Helvetica,sans-serif;color:#172b3a;">
    <div style="display:none;max-height:0;overflow:hidden;opacity:0;mso-hide:all;">${copy.preheader}</div>
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#f1f5f3" style="background-color:#f1f5f3;">
        <tr>
            <td align="center" style="padding:32px 16px;">
                <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#ffffff" style="width:100%;max-width:560px;background-color:#ffffff;border:1px solid #dbe3e0;border-radius:16px;overflow:hidden;">
                    <tr>
                        <td bgcolor="#102b39" style="background-color:#102b39;border-bottom:4px solid #eacb8a;padding:24px 28px;border-radius:15px 15px 0 0;">
                            <span style="font-size:19px;line-height:26px;font-weight:bold;color:#ffffff;">Income Calculator</span>
                        </td>
                    </tr>
                    <tr>
                        <td style="padding:32px 28px 28px;">
                            <h1 style="margin:0 0 12px;font-size:27px;line-height:34px;letter-spacing:-0.5px;color:#172b3a;">${copy.title}</h1>
                            <p style="margin:0 0 24px;font-size:15px;line-height:24px;color:#536471;">${copy.introduction}</p>
                            <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#edf5f1" style="background-color:#edf5f1;border:1px solid #c8e2d6;border-radius:12px;">
                                <tr>
                                    <td align="center" style="padding:22px 12px;">
                                        <p style="margin:0 0 12px;font-size:12px;font-weight:bold;line-height:18px;letter-spacing:1px;text-transform:uppercase;color:#176655;">Your verification code</p>
                                        <div style="font-family:Consolas,'Courier New',monospace;font-weight:bold;font-size:36px;line-height:46px;letter-spacing:6px;color:#102b39;">${otp}</div>
                                        <p style="margin:12px 0 0;font-size:13px;line-height:20px;color:#536471;">Expires in ${lifetimeMinutes} minutes</p>
                                    </td>
                                </tr>
                            </table>
                            <p style="margin:24px 0 0;font-size:14px;line-height:22px;color:#536471;">Keep this code private. Never share your verification code with anyone.</p>
                        </td>
                    </tr>
                    <tr>
                        <td bgcolor="#f8faf9" style="background-color:#f8faf9;border-top:1px solid #dbe3e0;border-radius:0 0 15px 15px;padding:20px 28px;">
                            <p style="margin:0;color:#536471;font-size:13px;line-height:21px;">${copy.footer}</p>
                        </td>
                    </tr>
                </table>
            </td>
        </tr>
    </table>
</body>
</html>`;

    return { text, html };
}

export function registrationOtpEmail(otp: string, lifetimeMinutes: number) {
    return verificationCodeEmail(otp, lifetimeMinutes, {
        title: 'Verify your email',
        introduction: "You're one step away from creating your account. Enter the six-digit code below on the verification page.",
        preheader: 'Finish creating your Income Calculator account with your verification code.',
        footer: 'If you did not request this registration, you can safely ignore this email.',
    });
}

export function emailChangeOtpEmail(otp: string, lifetimeMinutes: number, destination: 'current' | 'new') {
    return verificationCodeEmail(otp, lifetimeMinutes, {
        title: destination === 'current' ? 'Confirm your email change' : 'Verify your new email',
        introduction: destination === 'current'
            ? 'A change to your Income Calculator login email was requested. Enter this code for your current email only if you initiated the change.'
            : 'Enter this code in your Income Calculator profile to confirm that you own the new email address.',
        preheader: 'A change to your Income Calculator login email requires confirmation.',
        footer: 'If you did not request this email change, leave this code unused.',
    });
}

export function passwordResetOtpEmail(otp: string, lifetimeMinutes: number) {
    return verificationCodeEmail(otp, lifetimeMinutes, {
        title: 'Reset your password',
        introduction: 'Enter this six-digit code on the Income Calculator password reset page to choose a new password.',
        preheader: 'Use your password reset code to recover your Income Calculator account.',
        footer: 'If you did not request a password reset, you can safely ignore this email.',
    });
}
