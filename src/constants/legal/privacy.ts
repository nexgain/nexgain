// Privacy Policy: owners, workers, and their customers (booking clients,
// quote and invoice recipients). Covers the Australian Privacy Act (APPs),
// UK GDPR, the NZ Privacy Act 2020 and US basics (including California).
// Format: "## " = heading, "- " = bullet point, blank line = new paragraph.
import { BACKUP_DAYS, COMPANY } from './company';

export const PRIVACY_POLICY = `This policy explains what information NexGain collects, why, who we share it with, how long we keep it, and your choices. NexGain is run by ${COMPANY.name} (ABN ${COMPANY.abn}), ${COMPANY.address}.

It's written to meet the Australian Privacy Act 1988 (including the Australian Privacy Principles), the UK GDPR and Data Protection Act 2018, the New Zealand Privacy Act 2020, and US privacy laws (including California's).

## 1. Who's responsible for what

- **Business owners' own data** (your account, subscription and billing): NexGain is responsible for it.
- **Data a business puts into NexGain about its workers and customers:** the business is responsible for it (under UK GDPR it's the "controller"). NexGain stores and processes it for the business, following their instructions (we're the "processor"). If you're a worker or a customer of a business, you can also contact that business about your information.

## 2. What we collect

**Business owners:** your name, email, phone, password (stored securely, we can't read it), business name, ABN or tax number, address, logo, industry, settings, bank details for receiving payments, and subscription and billing details (card details are held by Stripe, not us).

**Workers:** name, contact details, date of birth, address, position and employment type, pay rates, bank details, tax file number or tax details, super fund or pension details, emergency contact, rosters, hours and clock-in times, leave, payslips, invoices (contractors), licences, qualifications and insurance (with any photos or files you upload), and for real estate agents, your listings, schedule and commission.

**The business's customers and contacts:** names, contact details, addresses, bookings, quotes, invoices, sales, notes, and whether they agreed to receive marketing.

**Business records:** jobs, quotes, invoices, sales, stock, menus, expenses and receipts (including photos), listings and rentals, payroll, super, GST and tax figures, and, if you link your bank, your bank transactions (read-only).

**AI:** what you type into the AI Assistant and its answers.

**Technical information:** your device type, app version, log-in times and error logs, so we can keep NexGain secure and working.

We don't knowingly collect information from children under 16 (the app is for businesses and their workers).

## 3. Why we use it

- To run NexGain: your account, rosters, payroll, payslips, bookings, invoices and everything else you use.
- To process payments, deposits and payroll payments, and send super and Single Touch Payroll reports that the business approves.
- To send emails and texts the business asks us to (confirmations, reminders, quotes, invoices), and messages about your account.
- To sort bank transactions, read receipts and give AI answers and insights.
- To keep NexGain secure, prevent fraud, fix problems and improve the app.
- To meet our legal obligations.

**Legal bases (UK GDPR):** to perform our contract with you; our legitimate interests in running a secure, useful service; your consent (for example marketing, which you can withdraw at any time); and legal obligations.

We never sell your personal information, and we don't share it for targeted advertising.

## 4. Who we share it with

Only as needed to run NexGain, with:

- **The business you work for or book with**, who can see the information about you held in their account.
- **Supabase**: our database, logins and file storage host.
- **Stripe and Stripe Connect**: subscriptions, deposits and payments.
- **Square, Shopify, Tyro, Zeller** and other point-of-sale or ordering systems the business connects.
- **Wise**: payments the business sends.
- **Basiq**: read-only bank transaction linking.
- **Groq**: the AI Assistant, AI insights and web search. Only the information needed for an answer is sent.
- **Anthropic**: reading receipt photos.
- **Resend** (emails) and **Twilio** (text messages).
- **Google (Gmail) and Microsoft (Outlook)**, if the business sends emails from its own account.
- **Xero, MYOB and QuickBooks**, if the business connects them.
- **An STP sending service** and the tax office (for example the ATO), and **a super clearing house** and super funds, for reports and payments the business approves.
- **Professional advisers, and authorities** where the law requires it.

Some of these providers store or process information outside your country, including in the United States. Where that happens, we take reasonable steps to make sure your information is protected to the standard your country's law requires (for example, through the provider's data protection terms and, for UK information, approved transfer safeguards).

## 5. Where it's stored and how we protect it

- NexGain's data is stored with Supabase in ${COMPANY.dataRegion}.
- Information is encrypted when it's sent and when it's stored. Tax file numbers and bank details have extra protection.
- Each business can only see its own data, and workers only see what's theirs.
- No system is perfectly secure. If a data breach is likely to cause serious harm, we'll notify the people affected and the regulator, as the law requires.

## 6. How long we keep it

- **While the account is open**, we keep the business's data so NexGain works.
- **When a business cancels**, its data is kept until the end of the month already paid for, then permanently deleted. "Delete Account" deletes it straight away.
- **When a worker's own account is deleted**, their login and personal information are deleted. The business may need to keep its payroll records, so it should export them first.
- **Backups** are cleared within ${BACKUP_DAYS} days of deletion.
- We may keep a small amount of information for longer where the law requires it (for example, our own billing and tax records).

The business, not NexGain, is responsible for keeping the records the law requires it to keep (such as payroll and tax records), so it should export them before leaving.

## 7. Your rights and choices

Depending on where you live, you can ask to:

- see the information we hold about you, and get a copy;
- correct it;
- delete it;
- limit or object to how we use it, or withdraw your consent; and
- (UK) move it to another service.

You can also:

- update most of your details yourself in the app;
- delete your account with "Delete Account" in the app;
- unsubscribe from marketing with the link in any marketing message; and
- disconnect a linked bank account or other service at any time.

To make a request, email ${COMPANY.privacyEmail}. We'll reply within 30 days. We may need to check who you are first. If your information is held for a business (for example you're a worker or a customer), we may pass your request to that business, as they control it.

California residents have the right to know, delete and correct their information and not to be discriminated against for using these rights. We don't sell or share personal information as defined by California law.

## 8. Complaints

Contact us first at ${COMPANY.privacyEmail}, and we'll try to fix it. If you're not happy with our answer, you can complain to:

- **Australia:** the Office of the Australian Information Commissioner (oaic.gov.au)
- **New Zealand:** the Office of the Privacy Commissioner (privacy.org.nz)
- **United Kingdom:** the Information Commissioner's Office (ico.org.uk)
- **United States:** your state's attorney general or privacy regulator.

UK representative: ${COMPANY.ukRepresentative}

## 9. Changes to this policy

We'll update this policy when NexGain changes. If the change is important, we'll tell you in the app and ask you to accept it.

## 10. Contact us

${COMPANY.name}
${COMPANY.address}
Privacy: ${COMPANY.privacyEmail}
General: ${COMPANY.email}`;
