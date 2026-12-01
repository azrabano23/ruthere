
import { splitFareCents } from './trips.js';
import { getServiceFeeCents } from './pricing.js';

export function venmoLink(handle, cents) {
    const name = String(handle ?? '')
    .trim()
    .replace(/^@/, '');

    if (
    !/^[a-zA-Z0-9_-]{1,50}$/.test(name) ||
    !Number.isSafeInteger(cents) ||
    cents <= 0
    ) {
    return null;
    }

    return `https://venmo.com/${encodeURIComponent(name)}?txn=pay&amount=${(cents / 100).toFixed(2)}&note=RUThere`;
}

export function changeGroupPayment(
    group,
    members,
    userId,
    action,
    body = {}
) {
    const fail = (reason) => ({ ok: false, reason });

    if (!group) return fail('not_found');

    const member = members.find(m => m.userId === userId);

    if (!member) return fail('not_member');

    if (group.status !== 'locked') {
    return fail('not_locked');
    }

    let payment = group.payment;

    if (action === 'fare') {
    if (member.role !== 'leader') {
    return fail('not_leader');
    }

    if (payment) {
    return fail('fare_finalized');
    }

    if (
    !Number.isSafeInteger(body.fareCents) ||
    body.fareCents < 1 ||
    body.fareCents > 100000 ||
    members.length < 2 ||
    members.length > 4
    ) {
    return fail('invalid_fare');
    }

    const ordered = [...members].sort(
    (a, b) => a.userId.localeCompare(b.userId)
    );

    const shares = splitFareCents(
    body.fareCents,
    ordered.length
    );

    payment = {
    fareCents: body.fareCents,
    serviceFeeCents: getServiceFeeCents(),
    bookerId: userId,

    shares: ordered.map((m, i) => ({
        userId: m.userId,
        shareCents: shares[i],

        status:
        m.userId === userId || shares[i] === 0
            ? 'received'
            : 'unpaid',

        feeStatus: 'unpaid',
    })),
    };
    } else {
    if (!payment) return fail('fare_missing');

    payment = structuredClone(payment);

    const target =
      action === 'received'
        ? body.riderId
        : userId;

    const share = payment.shares.find(
    m => m.userId === target
    );

    if (!share) return fail('not_member');

    if (
    action === 'paid' &&
    share.status === 'unpaid'
    ) {
    share.status = 'paid';

    } else if (
    action === 'received' &&
    userId === payment.bookerId &&
    share.status === 'paid'
    ) {
    share.status = 'received';

    } else if (
    action === 'fee' &&
    share.feeStatus === 'unpaid'
    ) {
    share.feeStatus = 'reported';

    } else {
    return fail('invalid_payment_state');
    }
}

return {
    ok: true,
    payment,
};
}
