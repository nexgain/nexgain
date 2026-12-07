// Owner Terms of Service: the business owner who signs up and pays for NexGain.
// Written in plain English. Format: "## " = heading, "- " = bullet point, blank
// line = new paragraph. Edit freely; when you change something meaningful, bump
// the version in src/constants/legal/index.ts so everyone is asked to accept again.
import { BACKUP_DAYS, COMPANY } from './company';

export const OWNER_TERMS = `These terms are an agreement between you (the business owner who signs up) and ${COMPANY.name} (ABN ${COMPANY.abn}), which runs NexGain ("NexGain", "we", "us"). By ticking "I agree" and using NexGain, you agree to them. If you're signing up for a company, you're agreeing on its behalf and confirming you're allowed to.

## 1. What NexGain is

NexGain is an app that helps small businesses in Australia, New Zealand, the United Kingdom and the United States run day to day. You choose one of six systems when you sign up: Service-based (jobs, quotes and invoices), Booking, Retail & Clothing, Restaurant / Cafe, Entertainment & Leisure, or Real Estate.

Depending on your system and settings, NexGain can help with: quotes, invoices and receipts; jobs, rosters, timesheets and clock in / out; bookings, deposits and cancellation fees; sales, stock and menus; listings, leads, rentals and agent commission; payroll, payslips, leave, overtime, penalty and public holiday rates; super, Single Touch Payroll (STP), GST and BAS figures; bank payment files; linking your bank transactions; an AI Assistant and AI insights; and emails and texts to your customers.

NexGain is a tool. It is not an accountant, bookkeeper, tax agent, BAS agent, payroll provider, lawyer, financial adviser, bank or real estate agent.

## 2. Your account

- You must be at least 18 and able to enter a contract.
- Give us true details and keep them up to date (your business name, ABN or tax number, bank details and contact details).
- Keep your login private. Use a strong password and don't share it. You're responsible for everything done with your login.
- Tell us straight away at ${COMPANY.email} if you think someone else has used your account.

## 3. People you invite

You can invite workers (employees, part-time and casual staff, salaried staff, contractors, chair renters, commission workers and real estate agents) to join your business on NexGain with your invite code or link.

- You're responsible for who you invite, what they can see, and what they do in your business on NexGain.
- You're responsible for having a lawful reason to collect and use their information (bank details, tax file number, super details, hours, licences and so on), and for telling them how you use it.
- If someone leaves your business, remove them or mark them inactive.

## 4. Subscriptions, payments and cancelling

- **Price.** NexGain is a monthly subscription for each business, plus a small fee for each worker, as shown when you sign up. Prices are in your local currency and include GST (or VAT / sales tax) where it applies.
- **Billing.** You're billed monthly in advance through our payment provider, Stripe. By subscribing you authorise us to charge your card or account each month until you cancel.
- **Price changes.** We can change our prices. We'll tell you at least 30 days before a new price applies to you. If you don't want to pay the new price, you can cancel before it starts.
- **Failed payments.** If a payment fails, we'll let you know and try again. If it still isn't paid, we may pause your account (you won't be able to use it until it's paid). If it stays unpaid, we may cancel it.
- **Cancelling.** You can cancel at any time. You keep full access until the end of the month you've already paid for. After that, no more payments are taken, and your account and all its data are permanently deleted.
- **Deleting your account.** If you use "Delete Account" in the app, your account and all its data are deleted straight away, and no more payments are taken.
- **Refunds.** We don't give refunds for part-months or unused time, except where the law says we must (for example, under the Australian Consumer Law, the New Zealand Consumer Guarantees Act or UK consumer law). Nothing in these terms takes away rights you have under those laws.

## 5. Your data, exporting it, and deleting it

- **It's your data.** The information you and your workers put into NexGain belongs to your business. You give us permission to store and use it only to run NexGain for you, keep it secure, fix problems and improve the app, as explained in our Privacy Policy.
- **Export before you leave.** Before you cancel or delete your account, export everything you need to keep: payroll and payslips, invoices and receipts, GST / BAS figures, super and STP records, leave balances and tax records. The app's Accountant export and the download buttons on payslips and invoices help with this.
- **Keeping records is your job.** The law requires businesses to keep many records for years (for example, in Australia, payroll and employee records for 7 years and tax records for 5 years; similar rules apply in New Zealand, the UK and the US). You're responsible for keeping them. NexGain is not your record-keeping system once your account is closed.
- **Deleted means gone.** When your account is deleted, your business data and your workers' accounts with your business are permanently deleted. We can't get them back. Copies in our backups are cleared within ${BACKUP_DAYS} days.

## 6. Payroll, super, STP, tax and GST

NexGain works out figures from the information you and your workers give it. Those figures can be wrong if the information is wrong, incomplete or out of date, or if the rules change.

- **You're responsible for** checking and deciding: pay rates and the award or agreement that applies; leave, overtime, penalty and public holiday rates; PAYG / PAYE withholding and other income tax; payroll tax; super (Australia), KiwiSaver (New Zealand), workplace pensions and National Insurance (UK), and federal and state payroll contributions (US); GST, BAS, VAT and sales tax; and Single Touch Payroll reports and any other reports to a tax office.
- **Check before you approve.** Review every pay run, payslip, super payment, STP report and GST figure before you approve, send or rely on it.
- **Get advice.** If you're not sure, ask a registered tax agent, BAS agent, accountant or the Fair Work Ombudsman (or the equivalent in your country).
- **We're not liable** for wrong figures, underpayments or overpayments, late payments or lodgements, penalties, interest or fines, to the extent the law allows.

## 7. Bank payment files, Wise and the super clearing house

NexGain can make payment files (such as ABA files) for your bank, send payments through Wise where you've connected it, and send super through a clearing house.

- You check and approve every payment before it's sent, including the amount, the person and their bank details.
- We're not responsible for wrong bank details, payments sent to the wrong account, failed or rejected transfers, delays, or fees charged by banks, Wise or the clearing house.

## 8. Other services NexGain connects to

NexGain works with other companies' services, including: Stripe and Stripe Connect (payments and deposits), Square (sales and payments), Wise (payments), Basiq (bank transaction linking), Groq (the AI Assistant and AI insights), Anthropic (reading receipts), Resend (emails), Twilio (text messages), Google (Gmail) and Microsoft (Outlook) for sending email from your own account, Xero, MYOB, QuickBooks, Shopify, Tyro, Zeller and other point-of-sale and online ordering systems, an STP sending service, and a super clearing house.

- Each of these has its own terms and privacy policy, which you accept when you connect it.
- They can change, stop working, have outages or make mistakes. We're not responsible for that, or for what they do with your information.
- **You're the seller.** When your customers pay you through Stripe, Square or another payment service, the sale is between you and your customer. NexGain isn't the seller and isn't part of that sale.

## 9. Linking your bank transactions

- When you link a bank account, we get read-only access to your transactions through our bank data provider. We can't move money with it.
- We use your transactions to show them in the app, sort them into categories with AI, match them to invoices and receipts, and give you insights.
- You can disconnect at any time in the app. After you disconnect, we stop getting new transactions.

## 10. The AI Assistant and AI insights

- The AI Assistant and AI insights can be wrong or out of date, and web search results come from other websites.
- They aren't financial, tax, legal or employment advice.
- Check anything important before you act on it.
- If you ask the AI to make a change (such as adding an expense or a menu item) and approve it, you're responsible for that change.
- What you type into the AI Assistant, and the business information it needs to answer, is sent to our AI provider to get the answer (see our Privacy Policy). Only your search words are sent to the web.

## 11. Bookings, deposits and cancellation fees

If you take bookings through NexGain:

- You set your deposits, cancellation fees and cancellation policy.
- You're responsible for following them, for refunds, and for any disputes or chargebacks with your customers.
- The booking, and any deposit or fee, is between you and your customer. NexGain isn't part of that deal.
- Make sure your policy is fair and follows the consumer laws that apply to you.

## 12. Emails and texts to your customers

NexGain can send booking confirmations and reminders, quotes, invoices, receipts, payment reminders, follow-up messages and discounts, and supplier orders for you, by email or text.

- You're responsible for having permission to send them, and for following spam and marketing laws (such as Australia's Spam Act, New Zealand's Unsolicited Electronic Messages Act, the UK's PECR and the US CAN-SPAM and TCPA rules).
- You're responsible for what your messages say.
- Marketing messages include an unsubscribe link. Don't contact people who have unsubscribed.

## 13. Your workers

- You're responsible for classifying each worker correctly: employee (full-time, part-time, casual or salaried), contractor, chair renter, commission worker, or a real estate pay type (salary + commission, wage only, commission-only employee or ABN contractor). Getting this wrong can mean unpaid wages, super, tax and penalties.
- Contractors, chair renters and ABN workers invoice you directly. That arrangement is between you and them. NexGain isn't part of it and doesn't pay them.
- You, not NexGain, are responsible for paying your workers correctly and on time.

## 14. Real estate

If you use NexGain Real Estate, you and your agents are responsible for:

- holding the right licences and registrations, and keeping them current;
- trust accounting and trust account rules (NexGain is not a trust accounting system);
- the accuracy of listings, prices, photos and descriptions, and following advertising and underquoting laws; and
- commission agreements, including commission-only arrangements under the Real Estate Industry Award.

## 15. Using NexGain properly

Don't:

- break the law, or use NexGain to mislead, harass or harm anyone;
- send spam or upload anything you don't have the right to share;
- try to get into accounts or data that aren't yours, or test, probe or attack our systems;
- copy, resell or rebuild NexGain, or use bots or scrapers on it; or
- overload the service or get around our limits.

We may suspend or close an account that breaks these terms, puts other people or NexGain at risk, or isn't paid. Where we reasonably can, we'll tell you first and give you a chance to fix it.

## 16. Availability and changes to the app

- We work hard to keep NexGain running, but we don't promise it will always be available, fast or free of errors. It may be down for maintenance, updates or problems outside our control.
- We may change, add or remove features. If we remove something important you're paying for, we'll tell you first.

## 17. Our liability

- NexGain is provided "as is". To the extent the law allows, we don't give any promises beyond those in these terms.
- To the extent the law allows, we're not liable for indirect or consequential loss, such as lost profits, lost revenue, lost data, or fines and penalties.
- To the extent the law allows, our total liability to you for anything to do with NexGain is limited to the fees you paid us in the 3 months before the claim.
- Some laws (such as the Australian Consumer Law) give you rights that can't be excluded. Where they apply, our liability is limited (where the law allows) to supplying the service again or paying for it to be supplied again.

## 18. Your responsibility to us

You agree to cover us (indemnify us) for claims, losses and costs (including reasonable legal costs) that come from: how you or your workers use NexGain; your breach of these terms or the law; your dealings with your customers and workers; or the information and content you put into NexGain. This doesn't apply to the extent we caused the loss.

## 19. Changes to these terms

We may update these terms. If a change is important, we'll tell you in the app or by email at least 30 days before it applies (unless the change is needed sooner by law or for security), and ask you to accept the new terms before you keep using NexGain. If you don't agree, you can cancel.

## 20. Ending this agreement

You can cancel at any time (see section 4). We can end this agreement with 30 days' notice, or straight away if you seriously breach these terms. Sections that by their nature should continue (such as payment owed, liability and the indemnity) continue after it ends.

## 21. The law that applies

These terms are governed by the laws of Queensland, Australia, and you agree to the courts of Queensland. If you're a consumer, you keep any rights the law in your own country gives you.

## 22. Contact us

${COMPANY.name}
ABN ${COMPANY.abn}
${COMPANY.address}
Email: ${COMPANY.email}`;
