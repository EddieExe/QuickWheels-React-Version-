// functions/scripts/reprocess-emails.js
//
// Manual retry tool for emails still marked unsent in email_queue.
// Uses the same buildTemplateParams/sendEmailOnce logic as index.js (via
// ../emailCore.js) so this can never drift out of sync with what the
// deployed functions actually send — the old version of this script had
// its own separate, wrong copy of the template params.
//
// Usage:
//   EMAILJS_PRIVATE_KEY=<your-emailjs-private-key> node scripts/reprocess-emails.js
//
// Get the current private key value with:
//   firebase functions:secrets:access EMAILJS_PRIVATE_KEY

const { initializeApp } = require("firebase-admin/app");
const { getFirestore, FieldValue } = require("firebase-admin/firestore");
const {
  buildTemplateParams,
  sendEmailOnce,
  queueDocToBooking,
  queueDocToExtra,
} = require("../emailCore");

initializeApp();
const db = getFirestore();

// The old version of this script had the EmailJS private key hardcoded in
// plaintext ("NvSGsx-OQXTuPtEjDp8tV"). Since this is a manual script (not a
// deployed Cloud Function), it can't use defineSecret().value() the way
// index.js does — instead it reads the key from an environment variable
// you supply at run time, so it's never written to disk in this repo.
const PRIVATE_KEY = process.env.EMAILJS_PRIVATE_KEY;

async function run() {
  if (!PRIVATE_KEY) {
    console.error(
      "EMAILJS_PRIVATE_KEY is not set. Run:\n" +
        "  EMAILJS_PRIVATE_KEY=<key> node scripts/reprocess-emails.js\n" +
        "Get the key with: firebase functions:secrets:access EMAILJS_PRIVATE_KEY",
    );
    process.exit(1);
  }

  const snap = await db
    .collection("email_queue")
    .where("sent", "==", false)
    .get();
  console.log(`Found ${snap.size} unsent emails`);

  for (const doc of snap.docs) {
    const data = doc.data();
    console.log(`Sending: ${data.type} → ${data.to}`);

    const booking = queueDocToBooking(data);
    const extra = queueDocToExtra(data);
    const templateParams = await buildTemplateParams(
      db,
      data.type,
      booking,
      extra,
    );
    templateParams.email = data.to;

    const result = await sendEmailOnce(templateParams, PRIVATE_KEY);

    if (result.success) {
      await doc.ref.update({
        sent: true,
        sentAt: FieldValue.serverTimestamp(),
        retriedSuccessfully: true,
      });
      await db.collection("email_logs").add({
        to: data.to,
        type: data.type,
        subject: templateParams.email_subject,
        success: true,
        sentAt: FieldValue.serverTimestamp(),
      });
      console.log(`✅ Sent: ${data.type} → ${data.to}`);
    } else {
      await doc.ref.update({
        retryCount: (data.retryCount || 0) + 1,
        lastAttemptAt: FieldValue.serverTimestamp(),
        lastError: result.error,
      });
      await db.collection("email_logs").add({
        to: data.to,
        type: data.type,
        subject: templateParams.email_subject,
        success: false,
        error: result.error,
        sentAt: FieldValue.serverTimestamp(),
      });
      console.error(`❌ Failed: ${data.type} → ${data.to}:`, result.error);
    }
  }
  console.log("Done!");
}

run().catch(console.error);