// Booking Client Terms: customers who book with a business through its
// NexGain booking link (the public booking page, docs/book).
// Format: "## " = heading, "- " = bullet point, blank line = new paragraph.
import { COMPANY } from './company';

export const BOOKING_TERMS = `These terms apply when you book an appointment with a business through its NexGain booking page. NexGain is run by ${COMPANY.name} (ABN ${COMPANY.abn}).

## 1. Your booking is with the business

- Your booking is between you and the business you're booking with. NexGain only provides the booking page and sends the confirmations and reminders for them.
- The business is responsible for the service, its prices, and how it handles changes, cancellations and refunds.

## 2. Deposits and cancellation fees

- The business sets its own deposit, cancellation fee and cancellation policy. They're shown before you book.
- If a deposit is due, you pay it through Stripe's secure payment page. The payment goes to the business, not NexGain. We never see your full card number.
- If you cancel or change your booking, the business's policy decides whether your deposit is refunded or a cancellation fee applies.
- For refunds, disputes or questions about a charge, contact the business first. Your rights under consumer law (such as the Australian Consumer Law) still apply.

## 3. Your information

- We collect what you enter (your name, email, mobile number and any notes) and the details of your booking, and share them with the business so they can provide your service and contact you about it.
- We email (and may text) your confirmation, reminders and any changes.
- Marketing and offers are only sent if you tick the box to receive them, and you can unsubscribe at any time.
- Deposits are processed by Stripe under its own terms and privacy policy.
- See NexGain's Privacy Policy for more, including how to ask to see or delete your information.

## 4. Contact

Questions about your booking: contact the business.
Questions about NexGain or your information: ${COMPANY.email}`;
