// Ready-to-use fix file per trade — generated from the audit result.
// Honest by construction: unmeasured checks are listed as "waiting on owner /
// Google", never scored or guessed.
const TRADES = {
  nail: { label: 'nail salon',
    greeting: 'Thanks for calling {shop}! We can book manicures, pedicures and full sets. Would you like an appointment today or later this week?',
    services: 'Basic manicure from $X · Gel manicure from $X · Pedicure from $X · Full set from $X',
    faq: ['Do you take walk-ins?', 'How long does a gel manicure take?', 'What is the price for a full set?', 'Where can I park?'] },
  hvac: { label: 'HVAC company',
    greeting: 'Thanks for calling {shop}! Is this an emergency repair, or would you like to schedule maintenance?',
    services: 'Diagnostic visit from $X · AC tune-up from $X · Furnace tune-up from $X · Emergency call-out from $X',
    faq: ['How fast can you come out for no heat / no cooling?', 'What does a diagnostic visit cost?', 'Do you service my brand of system?', 'Is the estimate free for a replacement?'] },
  plumbing: { label: 'plumbing company',
    greeting: 'Thanks for calling {shop}! What plumbing problem can we help with today?',
    services: 'Service call from $X · Drain clearing from $X · Water heater install from $X',
    faq: ['How fast can you come for a leak?', 'What does a service call cost?', 'Do you give a price before starting?', 'Are you licensed and insured?'] },
  dental: { label: 'dental office',
    greeting: 'Thanks for calling {shop}! Are you a new patient, or would you like to book your next visit?',
    services: 'Exam + cleaning from $X · Whitening from $X · Emergency visit from $X',
    faq: ['Are you taking new patients?', 'Which insurance do you accept?', 'How soon can I be seen for tooth pain?', 'What does a first exam cost without insurance?'] },
  other: { label: 'local service shop',
    greeting: 'Thanks for calling {shop}! How can we help you today?',
    services: 'List your top services with starting prices here.',
    faq: ['What are your hours?', 'How much does it cost to start?', 'How do I book?', 'Where are you located?'] },
};

function fixFile(result) {
  const t = TRADES[result.trade] || TRADES.other;
  const shop = result.shopName || 'Your shop';
  const pending = (result.checks || []).filter((c) => c.score === null);
  const lines = [
    `${shop} — readiness fix file (${t.label})`,
    `Score: ${result.score}/100 (${result.band})${result.provisional ? ' — provisional' : ''}`,
    `Measured: ${result.measuredCount}/10 checks. Waiting on owner/Google: ${result.pendingCount} (listed below, not scored).`,
    result.website ? `Website checked: ${result.website}` : 'Website checked: none provided',
    `Generated: ${result.generatedAt || ''}`,
    '',
    'YOUR 3 BIGGEST GAPS',
    ...result.gaps.flatMap((g, i) => [`${i + 1}. ${g.name} (${g.score}/10)`, `   Evidence: ${g.evidence}`, `   Fix: ${g.fix}`, '']),
    'ALL 10 CHECKS',
    ...(result.checks || []).map((c) => `- ${c.name}: ${c.score === null ? 'WAITING (not scored)' : c.score + '/10'} — ${c.evidence}`),
    '',
  ];
  if (pending.length) {
    lines.push(
      'WAITING ON YOU / GOOGLE (answer these and the score becomes final)',
      ...pending.map((c) => `- ${c.name}: ${c.evidence}`),
      '',
    );
  }
  lines.push(
    'READY-TO-USE FIXES',
    '',
    '1) Phone greeting (30 seconds)',
    `   "${t.greeting.replace('{shop}', shop)}"`,
    '',
    '2) Missed-call text-back (send within 5 minutes)',
    `   "Hi, this is ${shop} — sorry we missed your call! Reply here with what you need, or tell us a good time and we will call you back. You can also book online anytime."`,
    '',
    '3) After-hours reply (evenings and weekends)',
    `   "Thanks for reaching ${shop}. We are closed right now, but your message is saved. Reply with your name and what you need, and we will confirm first thing when we open. For urgent jobs, tell us it is urgent."`,
    '',
    '4) Services + starting prices (put on your page and Google listing; replace $X with your real prices)',
    `   ${t.services}`,
    '',
    '5) FAQ block (paste on your page and Google listing; fill in the answers)',
    ...t.faq.map((q) => `   Q: ${q}\n   A: [your answer]`),
    '',
    '6) Review replies',
    '   5 stars: "Thank you! We are glad you had a great visit — see you next time."',
    '   3 stars: "Thanks for the honest feedback. We would love to do better — please call us so we can make it right."',
    '   1 star: "We are sorry about your experience. That is not our standard — please call us directly so we can fix it."',
    '',
    '7-DAY CHECKLIST',
    '   Day 1: fix the #1 gap above.',
    '   Day 2: put services + starting prices where customers can see them.',
    '   Day 3: turn on the missed-call text-back.',
    '   Day 4: answer the waiting checks (Google listing, missed calls, after-hours).',
    '   Day 5: reply to every unanswered review.',
    '   Day 6: add the FAQ block.',
    '   Day 7: run the audit again and compare the score.',
    '',
    'Next step: get a free trial number that answers and books for you — fenbig.com',
  );
  return lines.join('\n');
}

// Free preview shown when the paywall is in paid mode: score + gaps are
// free (that is the hook), the ready-to-use scripts/checklist are the pack.
function previewFixFile(result) {
  const shop = result.shopName || 'Your shop';
  return [
    `${shop} — readiness fix file (preview)`,
    `Score: ${result.score}/100 (${result.band})${result.provisional ? ' — provisional' : ''}`,
    '',
    'YOUR 3 BIGGEST GAPS',
    ...(result.gaps || []).flatMap((g, i) => [`${i + 1}. ${g.name} (${g.score}/10)`, `   Evidence: ${g.evidence}`, `   Fix: ${g.fix}`, '']),
    'LOCKED IN THE FULL FIX PACK',
    '- Phone greeting script for your trade',
    '- Missed-call text-back + after-hours reply (copy-paste)',
    '- Services + starting-prices block, FAQ block, review replies',
    '- 7-day checklist',
    '',
    'Pay via the PayPal button on your report, then enter the unlock code',
    'we send you to download the full file.',
  ].join('\n');
}

module.exports = { fixFile, previewFixFile, TRADES };
