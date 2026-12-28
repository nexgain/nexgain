// Card readers: reading each provider's answer. FAKE data only.
import { assertEquals } from 'jsr:@std/assert@1';

import { linklyOutcome, linklySession } from './linkly.ts';
import { smartpayOutcome } from './smartpay.ts';
import { tyroOutcome } from './tyro-terminal.ts';
import { last4Of, scrub } from './types.ts';
import { scr, windcaveOutcome, windcaveRef } from './windcave.ts';

Deno.test('Linkly: approved, declined and cancelled; never keeps the card number', () => {
  const ok = linklyOutcome({ Success: true, ResponseCode: '00', ResponseText: 'APPROVED            ', CardType: 'VISA   ', Pan: '4111111111111111', AuthCode: 123456, Catid: '12345678', AmtTip: 200, Track2: 'x', PurchaseAnalysisData: { RFN: 'abc' } });
  assertEquals(ok.status, 'approved');
  if (ok.status !== 'approved') return;
  assertEquals([ok.cardType, ok.last4, ok.approvalCode, ok.terminalId, ok.tip, ok.message], ['VISA', '1111', '123456', '12345678', 2, 'APPROVED']);
  assertEquals('Pan' in ok.raw || 'Track2' in ok.raw, false);
  assertEquals((ok.raw.PurchaseAnalysisData as Record<string, unknown>).RFN, 'abc');
  assertEquals(linklyOutcome({ Success: false, ResponseCode: '51', ResponseText: 'DECLINED' }).status, 'declined');
  assertEquals(linklyOutcome({ Success: false, ResponseCode: 'TM', ResponseText: 'OPERATOR CANCELLED' }).status, 'cancelled');
  assertEquals(linklySession('5f0c3a1e-8b2d-4c1a-9e7f-0123456789ab'), '5f0c3a1e8b2d4c1a9e7f0123456789ab');
});

Deno.test('Windcave: request XML, still waiting, approved', () => {
  const xml = scr({ user: 'Nex<Gain', key: 'k' }, 'ST01', { TxnType: 'Purchase', Amount: '13.00' });
  assertEquals(xml, '<Scr action="doScrHIT" user="Nex&lt;Gain" key="k"><Station>ST01</Station><TxnType>Purchase</TxnType><Amount>13.00</Amount></Scr>');
  assertEquals(windcaveOutcome('<Scr><Complete>0</Complete><DL1>PRESENT CARD</DL1></Scr>'), { status: 'pending', message: 'PRESENT CARD' });
  const done = windcaveOutcome('<Scr><Complete>1</Complete><Result><AP>1</AP><CT>Visa</CT><CN>411111........11</CN><AC>654321</AC><TR>0000000a1</TR><TID>T1</TID><AmtS>20</AmtS><AmtT>0</AmtT><RT>APPROVED</RT></Result></Scr>');
  assertEquals(done.status, 'approved');
  if (done.status !== 'approved') return;
  assertEquals([done.cardType, done.last4, done.approvalCode, done.surcharge, done.providerRef], ['Visa', '1111', '654321', 0.2, '0000000a1']);
  assertEquals(windcaveOutcome('<Scr><Complete>1</Complete><Result><AP>0</AP><RT>DECLINED</RT></Result></Scr>').status, 'declined');
  assertEquals(windcaveRef('a1b2-c3'), 'a1b2c3');
});

Deno.test('Smartpay: pending, accepted, declined, cancelled', () => {
  assertEquals(smartpayOutcome({ transactionStatus: 'PENDING' }).status, 'pending');
  assertEquals(smartpayOutcome({ transactionStatus: 'COMPLETED', data: { TransactionResult: 'OK-ACCEPTED', AcceptedCardType: 'MASTERCARD' } }).status, 'approved');
  assertEquals(smartpayOutcome({ data: { TransactionResult: 'OK-DECLINED' } }).status, 'declined');
  assertEquals(smartpayOutcome({ data: { TransactionResult: 'CANCELLED' } }).status, 'cancelled');
});

Deno.test('Tyro: a question on the machine, then approved with surcharge', () => {
  const q = tyroOutcome({ status: 'PENDING', pendingDecision: { decisionId: 'd1', question: 'Signature OK?', options: ['YES', 'NO'] } });
  assertEquals(q, { status: 'pending', message: 'Waiting for the machine…', question: { id: 'd1', text: 'Signature OK?', options: ['YES', 'NO'] } });
  const ok = tyroOutcome({ id: 'r1', tid: '123', status: 'SUCCESS', transactionOutcome: { transactionResult: 'Approved', cardType: 'VISA', elidedPan: 'XXXXXXXXXXXX4242', authorisationNumber: 'A1', surchargeAmount: 18, tipAmount: 0 } });
  assertEquals(ok.status === 'approved' && [ok.last4, ok.surcharge, ok.approvalCode], ['4242', 0.18, 'A1']);
  assertEquals(tyroOutcome({ status: 'FAILED', transactionOutcome: { transactionResult: 'Cancelled' } }).status, 'cancelled');
});

Deno.test('card numbers are never kept', () => {
  assertEquals(last4Of('4111 1111 1111 1234'), '1234');
  assertEquals(scrub({ note: 'card 4111111111111111 used', nested: { cardNumber: '4111' } }), { note: 'card •••• used', nested: {} });
});
