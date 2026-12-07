// Worker Terms: everyone who joins a business on NexGain with an invite code
// (employees, part-time and casual staff, salaried staff, contractors, chair
// renters, commission workers and real estate agents).
// Format: "## " = heading, "- " = bullet point, blank line = new paragraph.
import { COMPANY } from './company';

export const WORKER_TERMS = `These terms are between you (a worker who joins a business on NexGain) and ${COMPANY.name} (ABN ${COMPANY.abn}), which runs NexGain. By ticking "I agree", you agree to them.

## 1. What NexGain does for you

NexGain lets you join your employer's (or the business you work with's) account, so you can see your roster or schedule, clock in and out, see your payslips or send invoices, record leave, keep your details up to date, and use the parts of the app your business uses (for example bookings, listings or job reports).

## 2. Your employer pays you, not NexGain

- The business you join is responsible for paying you correctly and on time, including your wages or commission, super, KiwiSaver or pension contributions, leave, and any tax they must withhold.
- NexGain is a tool the business uses. We don't employ you, we don't pay you, and we can't decide or change your pay.
- If something about your pay looks wrong, talk to your employer first. In Australia you can also contact the Fair Work Ombudsman (or the equivalent in your country).
- **Contractors, chair renters and ABN workers:** you invoice the business directly. That arrangement is between you and them. NexGain isn't part of it.

## 3. Your information and who sees it

To do this, you give NexGain information such as your name, contact details, date of birth, address, bank details (BSB and account number, or your country's equivalent), tax file number or tax details, super fund or pension details, emergency contact, hours and clock-in times, leave, licences, qualifications and insurance, and your ABN if you're a contractor.

- **Your employer can see it.** The business you join can see and use this information to roster you, pay you, pay your super, report to the tax office (such as Single Touch Payroll in Australia), check your licences, and run their business.
- **We protect it.** Sensitive details like your tax file number and bank details are stored encrypted, and we never use them for anything except running NexGain for your employer. We never sell your information.
- **Some services help us.** We share information only as needed with the services that run NexGain, such as our database host, the STP sending service, the super clearing house and payment services. Our Privacy Policy lists them.
- Keep your details correct and up to date in the app. If your bank details are wrong, your pay could go to the wrong place.

## 4. Your login

Keep your password private and don't let anyone else use your account. Tell your employer and us at ${COMPANY.email} if you think someone else has used it.

## 5. Using NexGain properly

Use NexGain only for your work with the business. Don't record false hours, access information that isn't yours, or misuse the app. The business or we can remove your access if you do.

## 6. If you leave, or the business leaves NexGain

- **If you stop working there,** the business can remove you or mark you inactive. They may keep your pay and tax records, because the law usually requires employers to keep them for years.
- **If the business closes its NexGain account,** its data, including your information held for that business, is permanently deleted. Download your payslips or invoices before you leave or if you hear the business is leaving NexGain. Your employer still has to keep the records the law requires, separately from NexGain.
- **You can delete your own account** at any time with "Delete Account" in the app. Your employer may still keep the records the law says they must.

## 7. No promises about the app

We work hard to keep NexGain running, but it may sometimes be unavailable or have errors. To the extent the law allows, we're not liable for losses that come from using NexGain. Nothing here takes away rights you have under consumer or employment law.

## 8. Changes and contact

We may update these terms and will ask you to accept important changes in the app. These terms are governed by the laws of Queensland, Australia, but you keep any rights the law in your own country gives you.

Questions: ${COMPANY.email}
${COMPANY.name}, ${COMPANY.address}`;
