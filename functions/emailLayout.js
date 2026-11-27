/* global module */
// functions/emailLayout.js
// The ONE HTML layout used by every QuickWheels email. It is pasted into the EmailJS template (template_npbllll) and is also used by the
// admin screen to draw an exact preview. If you change it here, paste the new version into EmailJS too: the file
// emailjs-order-confirmation-template.html next to it is the same text. (Written as one piece of text so a change is one edit.)
const LAYOUT_HTML = String.raw`<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <meta name="color-scheme" content="light">
  <meta name="supported-color-schemes" content="light">
  <title>QuickWheels</title>
  <link href="https://fonts.googleapis.com/css2?family=Quicksand:wght@400;600;700;800&display=swap" rel="stylesheet">
  <style>
    body { margin: 0; padding: 0; background: #f4f6f9; }
    table { border-collapse: collapse; }
    @media only screen and (max-width: 620px) {
      .pad { padding: 24px 18px !important; }
      .lbl { width: 96px !important; font-size: 12px !important; }
    }
  </style>
</head>
<body style="margin:0;padding:0;background:#f4f6f9;font-family:'Quicksand','Segoe UI',Arial,sans-serif;">

  <!-- Preview line shown next to the subject in the inbox (not visible in the email) -->
  <div style="display:none;max-height:0;overflow:hidden;opacity:0;color:#f4f6f9;font-size:1px;line-height:1px;">{{preheader}}</div>

  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#f4f6f9;">
    <tr>
      <td align="center" style="padding:32px 12px;">

        <table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:600px;background:#ffffff;border-radius:24px;overflow:hidden;box-shadow:0 18px 40px rgba(15,23,42,0.08);">

          <!-- Header: colour, title and tag change with every email type -->
          <tr>
            <td align="center" style="background:{{header_color}};padding:32px 24px;">
              <h1 style="margin:0;color:#ffffff;font-size:28px;font-weight:800;letter-spacing:-0.5px;">QuickWheels</h1>
              <p style="margin:6px 0 0;color:rgba(255,255,255,0.92);font-size:13px;font-weight:600;">{{header_subtitle}}</p>
            </td>
          </tr>

          <tr>
            <td class="pad" style="padding:32px;">

              <!-- Icon -->
              <div style="text-align:center;margin:0 0 16px;"><span style="font-size:52px;line-height:1.2;">{{email_icon}}</span></div>

              <!-- Booking ID: only when the email is about a booking -->
              <div style="display:{{booking_chip_display}};text-align:center;margin:0 0 20px;">
                <span style="display:inline-block;background:#f0f9ff;padding:8px 16px;border-radius:30px;font-size:13px;color:#0400ff;font-weight:700;">Booking ID: {{booking_id}}</span>
              </div>

              <h2 style="font-size:22px;font-weight:700;margin:0 0 8px;color:#1a1a2e;text-align:center;line-height:1.3;">{{greeting}}</h2>
              <p style="text-align:center;color:#4a5568;margin:8px 0 24px;font-size:14px;font-weight:600;line-height:1.5;">{{email_subtitle}}</p>

              <!-- Message box: only when the email has a message. Plain text; line breaks are kept. -->
              <div style="display:{{message_display}};background:{{admin_message_bg}};border-left:{{admin_message_border}};border-radius:0 12px 12px 0;padding:{{admin_message_padding}};margin:{{admin_message_margin}};font-size:15px;line-height:1.7;color:#2d3748;white-space:pre-line;">{{admin_message}}</div>

              <!-- Details card: only rows that have a value are shown; the whole card is hidden when it is empty -->
              <div style="display:{{details_display}};">
                <div style="font-size:17px;font-weight:700;color:#1a1a2e;margin:0 0 12px;padding-bottom:8px;border-bottom:2px solid #4ce3f7;display:inline-block;">📋 {{details_title}}</div>
                <div style="background:#f7f9fc;border-radius:16px;padding:6px 18px;margin:0 0 24px;">
          <div style="display:{{row_vehicle_display}};"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td class="lbl" width="128" style="width:128px;padding:11px 12px 11px 0;border-bottom:1px solid #e2e8f0;font-weight:700;color:#0400ff;font-size:14px;line-height:1.4;vertical-align:top;">🚗 Vehicle</td><td style="padding:11px 0;border-bottom:1px solid #e2e8f0;color:#2d3748;font-size:14px;line-height:1.4;vertical-align:top;">{{car_model}}</td></tr></table></div>
          <div style="display:{{row_pickup_display}};"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td class="lbl" width="128" style="width:128px;padding:11px 12px 11px 0;border-bottom:1px solid #e2e8f0;font-weight:700;color:#0400ff;font-size:14px;line-height:1.4;vertical-align:top;">📍 Pickup</td><td style="padding:11px 0;border-bottom:1px solid #e2e8f0;color:#2d3748;font-size:14px;line-height:1.4;vertical-align:top;">{{pickup}}</td></tr></table></div>
          <div style="display:{{row_dropoff_display}};"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td class="lbl" width="128" style="width:128px;padding:11px 12px 11px 0;border-bottom:1px solid #e2e8f0;font-weight:700;color:#0400ff;font-size:14px;line-height:1.4;vertical-align:top;">📍 Dropoff</td><td style="padding:11px 0;border-bottom:1px solid #e2e8f0;color:#2d3748;font-size:14px;line-height:1.4;vertical-align:top;">{{dropoff}}</td></tr></table></div>
          <div style="display:{{row_date_display}};"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td class="lbl" width="128" style="width:128px;padding:11px 12px 11px 0;border-bottom:1px solid #e2e8f0;font-weight:700;color:#0400ff;font-size:14px;line-height:1.4;vertical-align:top;">📅 {{date_label}}</td><td style="padding:11px 0;border-bottom:1px solid #e2e8f0;color:#2d3748;font-size:14px;line-height:1.4;vertical-align:top;">{{date_value}}</td></tr></table></div>
          <div style="display:{{row_extra_display}};"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td class="lbl" width="128" style="width:128px;padding:11px 12px 11px 0;border-bottom:1px solid #e2e8f0;font-weight:700;color:#0400ff;font-size:14px;line-height:1.4;vertical-align:top;">{{extra_label}}</td><td style="padding:11px 0;border-bottom:1px solid #e2e8f0;color:#2d3748;font-size:14px;line-height:1.4;vertical-align:top;">{{extra_value}}</td></tr></table></div>
          <div style="display:{{row_amount_display}};"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td class="lbl" width="128" style="width:128px;padding:11px 12px 11px 0;border-bottom:1px solid #e2e8f0;font-weight:700;color:#0400ff;font-size:14px;line-height:1.4;vertical-align:top;">💰 {{amount_label}}</td><td style="padding:11px 0;border-bottom:1px solid #e2e8f0;font-weight:700;color:#0400ff;font-size:14px;line-height:1.4;vertical-align:top;">{{currency_symbol}}{{total}} {{currency}}</td></tr></table></div>
          <div style="display:{{g1_display}};"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td class="lbl" width="128" style="width:128px;padding:11px 12px 11px 0;border-bottom:1px solid #e2e8f0;font-weight:700;color:#0400ff;font-size:14px;line-height:1.4;vertical-align:top;">{{g1_label}}</td><td style="padding:11px 0;border-bottom:1px solid #e2e8f0;color:#2d3748;font-size:14px;line-height:1.4;vertical-align:top;">{{g1_value}}</td></tr></table></div>
          <div style="display:{{g2_display}};"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td class="lbl" width="128" style="width:128px;padding:11px 12px 11px 0;border-bottom:1px solid #e2e8f0;font-weight:700;color:#0400ff;font-size:14px;line-height:1.4;vertical-align:top;">{{g2_label}}</td><td style="padding:11px 0;border-bottom:1px solid #e2e8f0;color:#2d3748;font-size:14px;line-height:1.4;vertical-align:top;">{{g2_value}}</td></tr></table></div>
          <div style="display:{{g3_display}};"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td class="lbl" width="128" style="width:128px;padding:11px 12px 11px 0;border-bottom:1px solid #e2e8f0;font-weight:700;color:#0400ff;font-size:14px;line-height:1.4;vertical-align:top;">{{g3_label}}</td><td style="padding:11px 0;border-bottom:1px solid #e2e8f0;color:#2d3748;font-size:14px;line-height:1.4;vertical-align:top;">{{g3_value}}</td></tr></table></div>
          <div style="display:{{g4_display}};"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td class="lbl" width="128" style="width:128px;padding:11px 12px 11px 0;border-bottom:1px solid #e2e8f0;font-weight:700;color:#0400ff;font-size:14px;line-height:1.4;vertical-align:top;">{{g4_label}}</td><td style="padding:11px 0;border-bottom:1px solid #e2e8f0;color:#2d3748;font-size:14px;line-height:1.4;vertical-align:top;">{{g4_value}}</td></tr></table></div>
          <div style="display:{{g5_display}};"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td class="lbl" width="128" style="width:128px;padding:11px 12px 11px 0;border-bottom:1px solid #e2e8f0;font-weight:700;color:#0400ff;font-size:14px;line-height:1.4;vertical-align:top;">{{g5_label}}</td><td style="padding:11px 0;border-bottom:1px solid #e2e8f0;color:#2d3748;font-size:14px;line-height:1.4;vertical-align:top;">{{g5_value}}</td></tr></table></div>
          <div style="display:{{g6_display}};"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td class="lbl" width="128" style="width:128px;padding:11px 12px 11px 0;border-bottom:1px solid #e2e8f0;font-weight:700;color:#0400ff;font-size:14px;line-height:1.4;vertical-align:top;">{{g6_label}}</td><td style="padding:11px 0;border-bottom:1px solid #e2e8f0;color:#2d3748;font-size:14px;line-height:1.4;vertical-align:top;">{{g6_value}}</td></tr></table></div>
                </div>
              </div>

              <!-- Add-ons and price breakdown: only for a booking receipt -->
              <div style="display:{{addons_display}};">
                <div style="font-size:17px;font-weight:700;color:#1a1a2e;margin:0 0 12px;padding-bottom:8px;border-bottom:2px solid #4ce3f7;display:inline-block;">➕ Add-ons</div>
                <div style="background:#f7f9fc;border-radius:16px;padding:16px 18px;margin:0 0 24px;font-size:14px;color:#2d3748;line-height:1.6;">
                  {{addons}}
                  <div style="color:#4a5568;font-size:12px;margin-top:4px;">* Charged per day of rental</div>
                </div>
                <div style="font-size:17px;font-weight:700;color:#1a1a2e;margin:0 0 12px;padding-bottom:8px;border-bottom:2px solid #4ce3f7;display:inline-block;">💰 Payment Summary</div>
                <div style="background:#f0f9ff;border-radius:16px;padding:16px 18px;margin:0 0 24px;">
                  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="font-size:14px;color:#2d3748;">
                    <tr><td style="padding:10px 0;border-bottom:1px solid #dbeafe;">Car Rental ({{days}} days)</td><td align="right" style="padding:10px 0;border-bottom:1px solid #dbeafe;">{{currency_symbol}}{{car_total}} {{currency}}</td></tr>
                    <tr><td style="padding:10px 0;border-bottom:1px solid #dbeafe;">Add-ons Total</td><td align="right" style="padding:10px 0;border-bottom:1px solid #dbeafe;">{{currency_symbol}}{{addons_total}} {{currency}}</td></tr>
                    <tr><td style="padding:14px 0 4px;font-weight:800;font-size:18px;color:#0400ff;">Total Amount</td><td align="right" style="padding:14px 0 4px;font-weight:800;font-size:18px;color:#0400ff;">{{currency_symbol}}{{total}} {{currency}}</td></tr>
                  </table>
                </div>
              </div>

              <!-- Closing line: only when the email has one -->
              <div style="display:{{footer_display}};background:#f5f8ff;text-align:center;padding:18px 20px;border-radius:16px;margin:0 0 24px;font-size:14px;line-height:1.6;color:#4a5568;white-space:pre-line;">{{footer_message}}</div>

              <!-- Button: text and link change with the email type; hidden when an email has no button -->
              <div style="display:{{button_display}};text-align:center;margin:0 0 4px;">
                <a href="{{button_url}}" style="display:inline-block;background:#0400ff;background-image:linear-gradient(30deg,#0400ff,#4ce3f7);color:#ffffff;padding:13px 30px;border-radius:40px;text-decoration:none;font-weight:700;font-size:14px;">{{button_text}}</a>
              </div>

            </td>
          </tr>

          <tr>
            <td align="center" style="padding:22px 24px;background:#f7f9fc;border-top:1px solid #e2e8f0;font-size:12px;line-height:1.7;color:#718096;">
              <div>&copy; {{year}} QuickWheels. All rights reserved.</div>
              <div>{{support_email}} &nbsp;|&nbsp; {{support_phone}}</div>
              <div style="margin-top:6px;font-size:11px;">This is a transactional email about your QuickWheels account. Please keep it for your records.</div>
            </td>
          </tr>

        </table>

      </td>
    </tr>
  </table>
</body>
</html>`;

module.exports = { LAYOUT_HTML };