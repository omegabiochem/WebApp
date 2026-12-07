import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { BillingPaymentMethod, Prisma, UserRole } from '@prisma/client';
import { PrismaService } from 'prisma/prisma.service';
import { getRequestContext } from '../common/request-context';

type AuthUser = { userId: string; role: UserRole };
type PaymentInput = {
  amount: string | number;
  paidAt: string;
  method: BillingPaymentMethod;
  reference?: string;
  notes?: string;
};
const ALLOWED_METHODS: BillingPaymentMethod[] = [
  'ACH',
  'CHECK',
  'WIRE',
  'CASH',
  'CARD',
  'OTHER',
];

/** Resolve carry-forward lines against the latest issued destination revision.
 * Historical sent invoices remain immutable. A draft/confirmed replacement is
 * not effective until SENT. Any active destination payments require review.
 */
export async function activeCarryForwardRows(
  tx: Prisma.TransactionClient,
  versions: Array<{ id: string; invoiceNumber: string | null }>,
  options: { allowDraftPreparation?: boolean } = {},
) {
  if (!versions.length) return [];
  const rows = await tx.billingManualInvoiceLine.findMany({
    where: {
      OR: versions.flatMap((v) => [
        {
          description: {
            startsWith: `Previous Month Pending: Outstanding Invoice [${v.id}]`,
          },
        },
        {
          description: `Previous Month Pending: Previous Month Outstanding Balance – Invoice ${v.invoiceNumber ?? v.id}`,
        },
      ]),
      invoiceId: { notIn: versions.map((v) => v.id) },
      invoice: { status: { not: 'VOID' } },
    },
    select: {
      id: true,
      description: true,
      amount: true,
      invoiceId: true,
      invoice: {
        select: {
          id: true,
          invoiceNumber: true,
          status: true,
          revisionOfInvoiceId: true,
          revisionNumber: true,
        },
      },
    },
    orderBy: { createdAt: 'asc' },
  });
  if (!rows.length) return [];
  const roots = [
    ...new Set(rows.map((r) => r.invoice.revisionOfInvoiceId ?? r.invoiceId)),
  ];
  const destinations = await tx.billingInvoice.findMany({
    where: {
      OR: [{ id: { in: roots } }, { revisionOfInvoiceId: { in: roots } }],
    },
    select: {
      id: true,
      invoiceNumber: true,
      revisionOfInvoiceId: true,
      revisionNumber: true,
      status: true,
      payments: { where: { reversedAt: null }, select: { id: true } },
    },
    orderBy: { revisionNumber: 'desc' },
  });
  return rows.flatMap((row) => {
    const root = row.invoice.revisionOfInvoiceId ?? row.invoiceId;
    const family = destinations.filter(
      (v) => (v.revisionOfInvoiceId ?? v.id) === root,
    );
    const latestSent = family.find((v) => v.status === 'SENT');
    const open = family.find(
      (v) =>
        ['DRAFT', 'CONFIRMED'].includes(v.status) &&
        v.revisionNumber > row.invoice.revisionNumber,
    );
    const newerSent =
      row.invoice.status === 'SENT' &&
      latestSent &&
      latestSent.revisionNumber > row.invoice.revisionNumber;
    // If the latest issued version still contains the transfer, its own row
    // remains in this result. Only release a removed historical transfer when
    // no destination cash payments need allocation/reconciliation.
    const hasPayments = family.some((v) => v.payments.length > 0);
    const paymentReview = Boolean(
      newerSent &&
        hasPayments &&
        !rows.some((r) => r.invoiceId === latestSent?.id),
    );
    if (newerSent && !paymentReview) return [];
    // A corrected draft can release preparation only, not issuance or cash activity.
    // Never release if the latest issued or open destination still has a matching
    // transfer in the open revision, or if destination cash requires allocation.
    const draftPrepared =
      options.allowDraftPreparation &&
      row.invoice.status === 'SENT' &&
      open &&
      latestSent &&
      open.revisionNumber > latestSent.revisionNumber &&
      !hasPayments &&
      !rows.some((r) => r.invoiceId === open.id);
    if (draftPrepared) return [];
    return [
      {
        ...row,
        openRevision: open
          ? {
              id: open.id,
              invoiceNumber: open.invoiceNumber ?? open.id,
              status: open.status,
            }
          : null,
        paymentReview,
      },
    ];
  });
}

@Injectable()
export class BillingPaymentService {
  constructor(private readonly prisma: PrismaService) {}

  private assertReader(user: AuthUser) {
    if (!['FRONTDESK', 'ADMIN', 'SYSTEMADMIN'].includes(user?.role))
      throw new ForbiddenException('Billing access denied');
  }
  private assertManager(user: AuthUser) {
    if (!['ADMIN', 'SYSTEMADMIN'].includes(user?.role))
      throw new ForbiddenException(
        'Payment changes require ADMIN or SYSTEMADMIN',
      );
  }

  // Carry-forward is a receivable relocation, not a cash payment. Do not
  // allow new cash activity against the old invoice while an import exists.
  private async assertNotCarried(
    tx: Prisma.TransactionClient,
    invoiceId: string,
  ) {
    const invoice = await tx.billingInvoice.findUnique({
      where: { id: invoiceId },
      select: { id: true, revisionOfInvoiceId: true },
    });
    if (!invoice) throw new NotFoundException('Invoice not found');
    const root = invoice.revisionOfInvoiceId ?? invoice.id;
    const versions = await tx.billingInvoice.findMany({
      where: { OR: [{ id: root }, { revisionOfInvoiceId: root }] },
      select: { id: true, invoiceNumber: true },
    });
    const carried = await activeCarryForwardRows(tx, versions);
    if (carried.length)
      throw new BadRequestException(
        'This balance is carried forward to another invoice. Remove the draft carry-forward or record payments on the destination invoice.',
      );
    const openInterest = await tx.billingManualInvoiceLine.findFirst({
      where: {
        description: {
          startsWith: 'Previous Month Pending: Interest on outstanding ',
        },
        invoice: {
          revisionOfInvoiceId: root,
          status: { in: ['DRAFT', 'CONFIRMED'] },
        },
      },
    });
    if (openInterest)
      throw new BadRequestException(
        'An open revision contains interest. Remove or complete that revision before changing its source payments.',
      );
  }

  async getSummary(user: AuthUser, invoiceId: string) {
    this.assertReader(user);
    const invoice = await this.prisma.billingInvoice.findUnique({
      where: { id: invoiceId },
      select: {
        id: true,
        invoiceNumber: true,
        status: true,
        total: true,
        revisionOfInvoiceId: true,
        payments: { orderBy: { createdAt: 'desc' } },
      },
    });
    if (!invoice) throw new NotFoundException('Invoice not found');
    const paid = invoice.payments
      .filter((p) => !p.reversedAt)
      .reduce((s, p) => s.plus(p.amount), new Prisma.Decimal(0));
    const balance = Prisma.Decimal.max(
      new Prisma.Decimal(0),
      invoice.total.minus(paid),
    );
    const paymentStatus =
      invoice.status === 'VOID'
        ? 'VOID'
        : paid.gte(invoice.total) && invoice.total.gt(0)
          ? 'PAID'
          : paid.gt(0)
            ? 'PARTIALLY_PAID'
            : 'UNPAID';
    const root = invoice.revisionOfInvoiceId ?? invoice.id;
    const family = await this.prisma.billingInvoice.findMany({
      where: {
        OR: [{ id: root }, { revisionOfInvoiceId: root }],
        status: { not: 'VOID' },
      },
      include: { manualLines: true, payments: { where: { reversedAt: null } } },
      orderBy: { revisionNumber: 'desc' },
    });
    const issued = family.find((v) => v.status === 'SENT');
    const pending = family.find(
      (v) =>
        ['DRAFT', 'CONFIRMED'].includes(v.status) &&
        (!issued || v.revisionNumber > issued.revisionNumber),
    );
    const snapshot = (v: NonNullable<typeof issued>) => ({
      invoiceId: v.id,
      invoiceNumber: v.invoiceNumber ?? v.id,
      status: v.status,
      total: v.total.toFixed(2),
      balance: Prisma.Decimal.max(
        0,
        this.familyBalance(v, family).balance,
      ).toFixed(2),
    });
    return {
      invoiceId,
      issuedBalance: issued ? snapshot(issued) : null,
      projectedBalance: pending ? snapshot(pending) : null,
      total: invoice.total.toFixed(2),
      paid: paid.toFixed(2),
      balance: balance.toFixed(2),
      paymentStatus,
      payments: invoice.payments.map((p) => ({
        ...p,
        amount: p.amount.toFixed(2),
      })),
    };
  }

  async record(user: AuthUser, invoiceId: string, input: PaymentInput) {
    this.assertManager(user);
    const amount = new Prisma.Decimal(String(input?.amount ?? ''));
    if (!amount.isFinite() || amount.lte(0) || amount.decimalPlaces() > 2)
      throw new BadRequestException(
        'Enter a positive payment amount with no more than 2 decimals',
      );
    if (!ALLOWED_METHODS.includes(input?.method))
      throw new BadRequestException('Invalid payment method');
    const paidAt = new Date(input?.paidAt);
    if (!Number.isFinite(paidAt.getTime()))
      throw new BadRequestException('Valid payment date is required');
    return this.prisma.$transaction(
      async (tx) => {
        const invoice = await tx.billingInvoice.findUnique({
          where: { id: invoiceId },
          select: {
            id: true,
            status: true,
            total: true,
            revisionOfInvoiceId: true,
            revisionNumber: true,
          },
        });
        if (!invoice) throw new NotFoundException('Invoice not found');
        if (!['CONFIRMED', 'SENT'].includes(invoice.status))
          throw new BadRequestException(
            'Only confirmed or sent invoices accept payment',
          );
        const root = invoice.revisionOfInvoiceId ?? invoice.id;
        const newer = await tx.billingInvoice.findFirst({
          where: {
            revisionOfInvoiceId: root,
            revisionNumber: { gt: invoice.revisionNumber },
            status: 'SENT',
          },
        });
        if (newer)
          throw new BadRequestException(
            'Record payments on the latest sent revision',
          );
        await this.assertNotCarried(tx, invoiceId);
        const existing = await tx.billingInvoicePayment.aggregate({
          where: { invoiceId, reversedAt: null },
          _sum: { amount: true },
        });
        const current = existing._sum.amount ?? new Prisma.Decimal(0);
        if (current.plus(amount).gt(invoice.total))
          throw new BadRequestException(
            `Payment exceeds outstanding balance: $${invoice.total.minus(current).toFixed(2)}`,
          );
        const payment = await tx.billingInvoicePayment.create({
          data: {
            invoiceId,
            amount,
            paidAt,
            method: input.method,
            reference: input.reference?.trim() || null,
            notes: input.notes?.trim() || null,
            recordedBy: user.userId,
          },
        });
        const ctx = getRequestContext();
        await tx.auditTrail.create({
          data: {
            action: 'BILLING_PAYMENT_RECORDED',
            entity: 'BILLING_INVOICE',
            entityId: invoiceId,
            userId: user.userId,
            role: user.role,
            ipAddress: ctx?.ip ?? null,
            details: `Payment ${payment.id} recorded: $${amount.toFixed(2)}`,
            changes: {
              paymentId: payment.id,
              amount: amount.toFixed(2),
              method: input.method,
              paidAt: paidAt.toISOString(),
            },
          },
        });
        return { id: payment.id };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );
  }

  /** Correct an unapplied payment while retaining its identity and audit history. */
  async updatePayment(
    user: AuthUser,
    invoiceId: string,
    paymentId: string,
    input: PaymentInput & { reason: string },
  ) {
    this.assertManager(user);
    if (typeof input?.reason !== 'string' || !input.reason.trim())
      throw new BadRequestException('Correction reason is required');
    let amount: Prisma.Decimal;
    try {
      amount = new Prisma.Decimal(String(input.amount ?? ''));
    } catch {
      throw new BadRequestException('Invalid payment amount');
    }
    if (!amount.isFinite() || amount.lte(0) || amount.decimalPlaces() > 2)
      throw new BadRequestException(
        'Enter a positive payment amount with no more than 2 decimals',
      );
    if (!ALLOWED_METHODS.includes(input.method))
      throw new BadRequestException('Invalid payment method');
    const paidAt = new Date(input.paidAt);
    if (!Number.isFinite(paidAt.getTime()))
      throw new BadRequestException('Valid payment date is required');
    return this.prisma.$transaction(
      async (tx) => {
        const invoice = await tx.billingInvoice.findUnique({
          where: { id: invoiceId },
        });
        if (!invoice) throw new NotFoundException('Invoice not found');
        if (!['CONFIRMED', 'SENT'].includes(invoice.status))
          throw new BadRequestException(
            'Only confirmed or sent invoices accept payment corrections',
          );
        const payment = await tx.billingInvoicePayment.findFirst({
          where: { id: paymentId, invoiceId },
        });
        if (!payment || payment.reversedAt)
          throw new BadRequestException('Active payment not found');
        await this.assertNotCarried(tx, invoiceId);
        const root = invoice.revisionOfInvoiceId ?? invoice.id;
        const newer = await tx.billingInvoice.findFirst({
          where: {
            revisionOfInvoiceId: root,
            revisionNumber: { gt: invoice.revisionNumber },
            status: 'SENT',
          },
        });
        if (newer)
          throw new BadRequestException(
            'A newer sent revision exists. Resolve the invoice history before correcting this payment.',
          );
        const applied = await tx.billingManualInvoiceLine.findFirst({
          where: {
            description: { startsWith: `Completed Payment: [${payment.id}]` },
            invoice: { status: { not: 'VOID' } },
          },
        });
        if (applied)
          throw new BadRequestException(
            'Payment is applied to a revision. Remove its draft deduction before editing, or resolve the finalized revision.',
          );
        const other = await tx.billingInvoicePayment.aggregate({
          where: { invoiceId, reversedAt: null, id: { not: paymentId } },
          _sum: { amount: true },
        });
        if (
          (other._sum.amount ?? new Prisma.Decimal(0))
            .plus(amount)
            .gt(invoice.total)
        )
          throw new BadRequestException('Payment exceeds outstanding balance');
        const updated = await tx.billingInvoicePayment.update({
          where: { id: paymentId },
          data: {
            amount,
            paidAt,
            method: input.method,
            reference: input.reference?.trim() || null,
            notes: input.notes?.trim() || null,
          },
        });
        const snapshot = (p: typeof payment) => ({
          amount: p.amount.toFixed(2),
          paidAt: p.paidAt.toISOString(),
          method: p.method,
          reference: p.reference,
          notes: p.notes,
        });
        await tx.auditTrail.create({
          data: {
            action: 'BILLING_PAYMENT_UPDATED',
            entity: 'BILLING_INVOICE',
            entityId: invoiceId,
            clientCode: invoice.clientCode,
            userId: user.userId,
            role: user.role,
            ipAddress: getRequestContext()?.ip ?? null,
            details: `Payment ${paymentId} corrected`,
            changes: {
              paymentId,
              reason: input.reason.trim(),
              before: snapshot(payment),
              after: snapshot(updated),
            },
          },
        });
        return { id: updated.id };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );
  }

  async reverse(
    user: AuthUser,
    invoiceId: string,
    paymentId: string,
    reason: string,
  ) {
    this.assertManager(user);
    if (!reason?.trim())
      throw new BadRequestException('Reversal reason is required');
    return this.prisma.$transaction(
      async (tx) => {
        const payment = await tx.billingInvoicePayment.findFirst({
          where: { id: paymentId, invoiceId },
        });
        if (!payment) throw new NotFoundException('Payment not found');
        if (payment.reversedAt)
          throw new BadRequestException('Payment already reversed');
        await this.assertNotCarried(tx, invoiceId);
        const applied = await tx.billingManualInvoiceLine.findFirst({
          where: {
            description: { startsWith: `Completed Payment: [${payment.id}]` },
            invoice: { status: { not: 'VOID' } },
          },
        });
        if (applied)
          throw new BadRequestException(
            'Payment is applied to a non-void revision. Resolve the revision before reversing the payment.',
          );
        const updated = await tx.billingInvoicePayment.update({
          where: { id: paymentId },
          data: {
            reversedAt: new Date(),
            reversedBy: user.userId,
            reversalReason: reason.trim(),
          },
        });
        const ctx = getRequestContext();
        await tx.auditTrail.create({
          data: {
            action: 'BILLING_PAYMENT_REVERSED',
            entity: 'BILLING_INVOICE',
            entityId: invoiceId,
            userId: user.userId,
            role: user.role,
            ipAddress: ctx?.ip ?? null,
            details: `Payment ${paymentId} reversed`,
            changes: {
              paymentId,
              amount: payment.amount.toFixed(2),
              reason: reason.trim(),
            },
          },
        });
        return { id: updated.id };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );
  }

  /** Apply previously recorded, non-reversed payments once per revision. */
  async applyCompletedPayments(user: AuthUser, invoiceId: string) {
    this.assertManager(user);
    return this.prisma.$transaction(
      async (tx) => {
        const target = await tx.billingInvoice.findUnique({
          where: { id: invoiceId },
          include: { manualLines: true },
        });
        if (
          !target ||
          target.status !== 'DRAFT' ||
          !target.revisionOfInvoiceId ||
          target.invoiceKind !== 'REPORT'
        ) {
          throw new BadRequestException(
            'Open a draft report invoice revision first',
          );
        }
        const family = {
          OR: [
            { id: target.revisionOfInvoiceId },
            { revisionOfInvoiceId: target.revisionOfInvoiceId },
          ],
        };
        const sources = await tx.billingInvoice.findMany({
          where: { ...family, status: 'SENT' },
          include: { payments: { where: { reversedAt: null } } },
        });
        const applied = new Set(
          target.manualLines.flatMap((line) => {
            const match = /^Completed Payment: \[([^\]]+)\]/.exec(
              line.description,
            );
            return match ? [match[1]] : [];
          }),
        );
        const pending = sources.flatMap((source) =>
          source.payments
            .filter((payment) => !applied.has(payment.id))
            .map((payment) => ({ source, payment })),
        );
        if (!pending.length)
          throw new BadRequestException(
            'No unapplied completed payments. Record the payment on the latest sent invoice first.',
          );
        const deduction = pending.reduce(
          (sum, row) => sum.plus(row.payment.amount),
          new Prisma.Decimal(0),
        );
        if (deduction.gt(target.total))
          throw new BadRequestException(
            'Completed payments exceed the revised invoice total',
          );
        const ids: string[] = [];
        for (const { source, payment } of pending) {
          const amount = payment.amount.negated();
          const line = await tx.billingManualInvoiceLine.create({
            data: {
              invoiceId,
              description: `Completed Payment: [${payment.id}] Payment received - ${source.invoiceNumber ?? source.id}`,
              quantity: 1,
              unitPrice: amount,
              amount,
              createdBy: user.userId,
              updatedBy: user.userId,
            },
          });
          ids.push(line.id);
        }
        await tx.billingInvoice.update({
          where: { id: invoiceId },
          data: {
            subtotal: { decrement: deduction },
            total: { decrement: deduction },
            updatedBy: user.userId,
          },
        });
        await tx.auditTrail.create({
          data: {
            action: 'COMPLETED_PAYMENTS_APPLIED',
            entity: 'BILLING_INVOICE',
            entityId: invoiceId,
            clientCode: target.clientCode,
            userId: user.userId,
            role: user.role,
            ipAddress: getRequestContext()?.ip ?? null,
            details: `Applied completed payments: $${deduction.toFixed(2)}`,
            changes: {
              paymentIds: pending.map((row) => row.payment.id),
              manualLineIds: ids,
              amount: deduction.negated().toFixed(2),
            },
          },
        });
        return { amount: deduction.toFixed(2), count: pending.length };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );
  }

  private monthKey(date: Date) {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: process.env.BILLING_TIME_ZONE || 'America/New_York',
      year: 'numeric',
      month: '2-digit',
    }).formatToParts(date);
    return `${parts.find((p) => p.type === 'year')!.value}-${parts.find((p) => p.type === 'month')!.value}`;
  }

  private monthIndex(month: string) {
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month))
      throw new BadRequestException('Interest month must be YYYY-MM');
    const [year, m] = month.split('-').map(Number);
    return year * 12 + m - 1;
  }

  private interestSuggestion(
    due: Date | null,
    month: string,
    balance: Prisma.Decimal,
    lastBilledMonth?: string,
  ) {
    const end = this.monthIndex(month);
    const start = due ? this.monthIndex(this.monthKey(due)) : end;
    const count = due ? end - start : -1;
    if (count > 120)
      throw new BadRequestException('Interest period exceeds 120 months');
    let running = balance;
    const breakdown: Array<{ month: string; rate: number; amount: string }> =
      [];
    for (
      let i = Math.max(
        0,
        lastBilledMonth ? this.monthIndex(lastBilledMonth) - start + 1 : 0,
      );
      i <= count;
      i++
    ) {
      const rate = i === 0 ? 2 : 3;
      const amount = running.mul(rate).div(100).toDecimalPlaces(2);
      running = running.plus(amount);
      const index = start + i;
      breakdown.push({
        month: `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, '0')}`,
        rate,
        amount: amount.toFixed(2),
      });
    }
    return {
      breakdown,
      amount: running.minus(balance),
      rate: breakdown[breakdown.length - 1]?.rate ?? 0,
    };
  }

  // The latest version's total already includes any applied payment deductions.
  // Subtract only ledger payments that have not yet been represented there.
  private familyBalance(
    source: {
      total: Prisma.Decimal;
      manualLines: Array<{ description: string }>;
    },
    family: Array<{ payments: Array<{ id: string; amount: Prisma.Decimal }> }>,
  ) {
    const applied = new Set(
      source.manualLines.flatMap((line) => {
        const match = /^Completed Payment: \[([^\]]+)\]/.exec(line.description);
        return match ? [match[1]] : [];
      }),
    );
    const paid = family
      .flatMap((v) => v.payments)
      .filter((p) => !applied.has(p.id))
      .reduce((sum, p) => sum.plus(p.amount), new Prisma.Decimal(0));
    return { paid, balance: source.total.minus(paid) };
  }

  private interestContext(
    due: Date | null,
    paymentDates: Date[],
    descriptions: string[],
  ) {
    const own = descriptions.filter((d) =>
      /^Previous Month Pending: Interest on outstanding /i.test(d),
    );
    const lastMonths = own
      .flatMap((d) =>
        [...d.matchAll(/(\d{4}-\d{2}) \d+(?:\.\d+)?% \(\$[\d.]+\)/g)].map(
          (m) => m[1],
        ),
      )
      .sort();
    const lastBilledMonth = lastMonths[lastMonths.length - 1];
    const unknown =
      own.some(
        (d) =>
          d.includes('[manual rate]') ||
          !/\d{4}-\d{2} \d+(?:\.\d+)?% \(\$[\d.]+\)/.test(d),
      ) || descriptions.some((d) => /\+ (?:accrued )?interest/i.test(d));
    const cutoff = lastBilledMonth ?? (due ? this.monthKey(due) : null);
    const automatic =
      !!due &&
      !!cutoff &&
      !unknown &&
      paymentDates.every(
        (date) =>
          this.monthIndex(this.monthKey(date)) <= this.monthIndex(cutoff),
      );
    return { automatic, lastBilledMonth };
  }

  /** Independent revision interest; never imports the principal again. */
  private async revisionInterestContext(
    tx: Prisma.TransactionClient,
    id: string,
    month?: string,
    dueDateOverride?: string,
  ) {
    const target = await tx.billingInvoice.findUnique({
      where: { id },
      include: { manualLines: true },
    });
    if (
      !target ||
      target.status !== 'DRAFT' ||
      !target.revisionOfInvoiceId ||
      target.invoiceKind !== 'REPORT'
    )
      throw new BadRequestException(
        'Open a draft report invoice revision first',
      );
    const root = target.revisionOfInvoiceId;
    const family = await tx.billingInvoice.findMany({
      where: {
        clientCode: target.clientCode,
        OR: [{ id: root }, { revisionOfInvoiceId: root }],
        status: { in: ['SENT', 'CONFIRMED'] },
      },
      include: { manualLines: true, payments: { where: { reversedAt: null } } },
      orderBy: { revisionNumber: 'desc' },
    });
    const original = family.find((v) => v.id === root);
    const source = family[0];
    if (
      !original ||
      !source ||
      source.status !== 'SENT' ||
      source.revisionNumber >= target.revisionNumber
    )
      throw new BadRequestException('A valid earlier sent invoice is required');
    const originalDue =
      original.dueDate ??
      (original.sentAt
        ? new Date(original.sentAt.getTime() + 30 * 86400000)
        : null);
    if (!originalDue)
      throw new BadRequestException('Original invoice due date is missing');
    let due = originalDue;
    const dateKey = (date: Date) => {
      const parts = new Intl.DateTimeFormat('en-US', {
        timeZone: process.env.BILLING_TIME_ZONE || 'America/New_York',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      }).formatToParts(date);
      return ['year', 'month', 'day']
        .map((type) => parts.find((p) => p.type === type)!.value)
        .join('-');
    };
    if (dueDateOverride !== undefined) {
      if (
        typeof dueDateOverride !== 'string' ||
        !/^\d{4}-\d{2}-\d{2}$/.test(dueDateOverride)
      )
        throw new BadRequestException('Override due date must be YYYY-MM-DD');
      const parsed = new Date(`${dueDateOverride}T12:00:00.000Z`);
      if (
        !Number.isFinite(parsed.getTime()) ||
        parsed.toISOString().slice(0, 10) !== dueDateOverride
      )
        throw new BadRequestException('Invalid override due date');
      // Find an instant on the requested calendar date in the billing timezone.
      if (dateKey(parsed) !== dueDateOverride) {
        parsed.setUTCHours(
          parsed.getUTCHours() + (dateKey(parsed) < dueDateOverride ? 12 : -12),
        );
      }
      if (
        dateKey(parsed) !== dueDateOverride ||
        dueDateOverride > dateKey(new Date())
      )
        throw new BadRequestException(
          'Override due date must be today or earlier',
        );
      due = parsed;
    }
    const through = month || this.monthKey(new Date());
    if (this.monthIndex(through) > this.monthIndex(this.monthKey(new Date())))
      throw new BadRequestException(
        'Interest cannot be calculated for a future month',
      );
    const issuedBalance = this.familyBalance(source, family).balance;
    // The draft already reflects removed charges and applied payment deductions.
    // Subtract only payments not represented in the draft, and require their
    // explicit application before interest can be saved.
    const { balance, paid: unappliedPayments } = this.familyBalance(
      target,
      family,
    );
    const sourceInterest = source.manualLines.filter((l) =>
      l.description.startsWith(
        'Previous Month Pending: Interest on outstanding ',
      ),
    );
    const targetInterest = target.manualLines.filter((l) =>
      l.description.startsWith(
        'Previous Month Pending: Interest on outstanding ',
      ),
    );
    const signature = (lines: typeof targetInterest) =>
      lines
        .map((l) => `${l.description}|${l.amount.toFixed(2)}`)
        .sort()
        .join('\n');
    const hasDraftInterest =
      signature(sourceInterest) !== signature(targetInterest);
    const history = this.interestContext(
      due,
      family.flatMap((v) => v.payments.map((p) => p.paidAt)),
      source.manualLines.map((l) => l.description),
    );
    const { lastBilledMonth } = history;
    // Changes to the charge base require explicit review of historical interest.
    const automatic =
      history.automatic &&
      balance.eq(issuedBalance) &&
      dueDateOverride === undefined;
    const suggestion = this.interestSuggestion(
      due,
      through,
      Prisma.Decimal.max(0, balance),
      lastBilledMonth,
    );
    // Match all source versions, and exclude all destinations belonging to
    // this same revision family (including draft versions).
    const versions = await tx.billingInvoice.findMany({
      where: {
        clientCode: target.clientCode,
        OR: [{ id: root }, { revisionOfInvoiceId: root }],
      },
      select: { id: true, invoiceNumber: true },
    });
    const externalRows = await activeCarryForwardRows(tx, versions, {
      allowDraftPreparation: true,
    });
    const issuanceConflicts = await activeCarryForwardRows(tx, versions);
    const carryForwardConflicts = externalRows.map((row) => ({
      lineId: row.id,
      invoiceId: row.invoiceId,
      invoiceNumber: row.invoice.invoiceNumber ?? row.invoiceId,
      status: row.invoice.status,
      amount: row.amount.toFixed(2),
      description: row.description,
      openRevision: row.openRevision,
      paymentReview: row.paymentReview,
    }));
    const blocker =
      carryForwardConflicts.length > 0
        ? 'A carry-forward line exists on another invoice. Review the destination below before applying interest.'
        : hasDraftInterest
          ? 'Interest lines differ from the sent invoice. Remove newly added draft interest before recalculating.'
          : unappliedPayments.gt(0)
            ? 'Apply all completed payments to this draft before adding interest.'
            : (
                  dueDateOverride === undefined
                    ? due.getTime() > Date.now()
                    : dueDateOverride > dateKey(new Date())
                )
              ? 'The original due date has not been reached. Interest shown is a projection only.'
              : balance.lte(0)
                ? 'No outstanding balance remains.'
                : null;
    return {
      target,
      source,
      due,
      originalDue,
      dueDateOverride,
      through,
      balance,
      issuedBalance,
      automatic,
      lastBilledMonth,
      suggestion,
      blocker,
      carryForwardConflicts,
      pendingDestinationSend:
        !carryForwardConflicts.length && issuanceConflicts.length > 0,
    };
  }

  async previewRevisionInterest(
    user: AuthUser,
    id: string,
    month?: string,
    dueDateOverride?: string,
  ) {
    this.assertReader(user);
    if (dueDateOverride !== undefined) this.assertManager(user);
    const c = await this.prisma.$transaction((tx) =>
      this.revisionInterestContext(tx, id, month, dueDateOverride),
    );
    return {
      invoiceId: id,
      sourceInvoiceNumber: c.source.invoiceNumber ?? c.source.id,
      dueDate: c.originalDue.toISOString(),
      effectiveDueDate: c.dueDateOverride ?? null,
      month: c.through,
      balance: c.balance.toFixed(2),
      issuedBalance: c.issuedBalance.toFixed(2),
      rows: c.suggestion.breakdown,
      automatic: c.automatic,
      blocker: c.blocker,
      carryForwardConflicts: c.carryForwardConflicts,
      pendingDestinationSend: c.pendingDestinationSend,
      lastBilledMonth: c.lastBilledMonth ?? null,
    };
  }

  async addRevisionInterest(
    user: AuthUser,
    id: string,
    input: {
      month: string;
      months: string[];
      overrides?: Record<string, string>;
      reason?: string;
      expectedBalance: string;
      interestBase?: string;
      dueDateOverride?: string;
    },
  ) {
    this.assertManager(user);
    return this.prisma.$transaction(
      async (tx) => {
        if (
          !input ||
          typeof input.month !== 'string' ||
          typeof input.expectedBalance !== 'string' ||
          (input.reason !== undefined && typeof input.reason !== 'string') ||
          (input.overrides !== undefined &&
            (!input.overrides ||
              typeof input.overrides !== 'object' ||
              Array.isArray(input.overrides)))
        )
          throw new BadRequestException('Invalid interest request');
        const c = await this.revisionInterestContext(
          tx,
          id,
          input.month,
          input.dueDateOverride,
        );
        if (c.blocker) throw new BadRequestException(c.blocker);
        if (input.expectedBalance !== c.balance.toFixed(2))
          throw new BadRequestException(
            'Balance changed. Refresh interest preview.',
          );
        if (
          !Array.isArray(input.months) ||
          !input.months.length ||
          new Set(input.months).size !== input.months.length
        )
          throw new BadRequestException(
            'Select at least one distinct interest month',
          );
        // An approved override changes only the calculation base, never receivables.
        const rawBase = input.interestBase;
        if (
          rawBase !== undefined &&
          (typeof rawBase !== 'string' || !/^\d+(?:\.\d{1,2})?$/.test(rawBase))
        )
          throw new BadRequestException(
            'Enter a valid interest calculation balance',
          );
        const interestBase =
          rawBase === undefined ? c.balance : new Prisma.Decimal(rawBase);
        if (interestBase.lte(0) || interestBase.gt(c.balance))
          throw new BadRequestException(
            'Interest calculation balance must be positive and cannot exceed the actual outstanding balance',
          );
        const baseOverridden = !interestBase.eq(c.balance);
        const available = c.suggestion.breakdown.filter((r) =>
          input.months.includes(r.month),
        );
        if (available.length !== input.months.length)
          throw new BadRequestException(
            'Invalid or previously billed interest month',
          );
        const overrides = input.overrides ?? {};
        if (Object.keys(overrides).some((k) => !input.months.includes(k)))
          throw new BadRequestException(
            'Override must refer to a selected month',
          );
        if (
          (!c.automatic ||
            baseOverridden ||
            Object.keys(overrides).length ||
            available.length !== c.suggestion.breakdown.length) &&
          !input.reason?.trim()
        )
          throw new BadRequestException(
            'Enter a reason approving the interest calculation or skipped months',
          );
        let running = interestBase;
        const rows: Array<{
          month: string;
          rate: number;
          amount: string;
          overridden: boolean;
        }> = [];
        for (const row of available) {
          const raw = overrides[row.month];
          if (
            raw !== undefined &&
            (typeof raw !== 'string' || !/^\d+(?:\.\d{1,2})?$/.test(raw))
          )
            throw new BadRequestException('Enter a valid interest amount');
          const amount =
            raw === undefined
              ? running.mul(row.rate).div(100).toDecimalPlaces(2)
              : new Prisma.Decimal(raw);
          if (amount.lte(0) || amount.gt(running))
            throw new BadRequestException(
              'Interest must be positive and cannot exceed the current balance',
            );
          rows.push({
            month: row.month,
            rate: row.rate,
            amount: amount.toFixed(2),
            overridden: raw !== undefined,
          });
          running = running.plus(amount);
        }
        const amount = running.minus(interestBase);
        const line = await tx.billingManualInvoiceLine.create({
          data: {
            invoiceId: id,
            description: `Previous Month Pending: Interest on outstanding ${c.source.invoiceNumber ?? c.source.id}; ${rows.map((r) => `${r.month} ${r.rate}% ($${r.amount})${r.overridden ? ' [manual rate]' : ''}`).join('; ')}${baseOverridden ? `; calculation base $${interestBase.toFixed(2)} [manual rate]` : ''}${c.dueDateOverride ? `; effective due date ${c.dueDateOverride} [manual rate]` : ''}`,
            quantity: 1,
            unitPrice: amount,
            amount,
            createdBy: user.userId,
            updatedBy: user.userId,
          },
        });
        await tx.billingInvoice.update({
          where: { id },
          data: {
            subtotal: { increment: amount },
            total: { increment: amount },
            updatedBy: user.userId,
          },
        });
        await tx.auditTrail.create({
          data: {
            action: 'REVISION_INTEREST_ADDED',
            entity: 'BILLING_INVOICE',
            entityId: id,
            clientCode: c.target.clientCode,
            userId: user.userId,
            role: user.role,
            ipAddress: getRequestContext()?.ip ?? null,
            details: `Revision interest added: $${amount.toFixed(2)}`,
            changes: {
              sourceInvoiceId: c.source.id,
              manualLineId: line.id,
              balance: c.balance.toFixed(2),
              issuedBalance: c.issuedBalance.toFixed(2),
              interestBase: interestBase.toFixed(2),
              baseOverridden,
              originalDueDate: c.originalDue.toISOString(),
              effectiveDueDate: c.dueDateOverride ?? null,
              dueDateOverridden: c.dueDateOverride !== undefined,
              rows,
              reason: input.reason?.trim() ?? null,
              automatic: c.automatic && !baseOverridden,
            },
          },
        });
        return { amount: amount.toFixed(2), lineId: line.id };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );
  }

  /** Prior-month invoice balances eligible for optional carry-forward. */
  async previousOutstanding(
    user: AuthUser,
    targetInvoiceId: string,
    requestedMonth?: string,
  ) {
    this.assertReader(user);
    const target = await this.prisma.billingInvoice.findUnique({
      where: { id: targetInvoiceId },
      select: {
        id: true,
        clientCode: true,
        status: true,
        invoiceKind: true,
        periodStart: true,
        periodEnd: true,
        revisionOfInvoiceId: true,
        total: true,
      },
    });
    if (!target) throw new NotFoundException('Invoice not found');
    const sources = await this.prisma.billingInvoice.findMany({
      where: {
        clientCode: target.clientCode,
        status: { in: ['CONFIRMED', 'SENT'] },
        OR: [
          { periodStart: { lte: target.periodStart } },
          ...(target.revisionOfInvoiceId
            ? [
                { id: target.revisionOfInvoiceId },
                { revisionOfInvoiceId: target.revisionOfInvoiceId },
              ]
            : []),
        ],
        id: { not: target.id },
      },
      select: {
        id: true,
        invoiceNumber: true,
        periodStart: true,
        total: true,
        payments: {
          where: { reversedAt: null },
          select: { id: true, amount: true, paidAt: true },
        },
        revisionOfInvoiceId: true,
        revisionNumber: true,
        sentAt: true,
        dueDate: true,
        manualLines: { select: { description: true } },
      },
      orderBy: { periodStart: 'desc' },
    });
    const sourceRoots = [
      ...new Set(sources.map((v) => v.revisionOfInvoiceId ?? v.id)),
    ];
    const allVersions = await this.prisma.billingInvoice.findMany({
      where: {
        OR: [
          { id: { in: sourceRoots } },
          { revisionOfInvoiceId: { in: sourceRoots } },
        ],
      },
      select: { id: true, invoiceNumber: true, revisionOfInvoiceId: true },
    });
    const imported = (
      await Promise.all(
        sourceRoots.map((root) =>
          activeCarryForwardRows(
            this.prisma,
            allVersions.filter((v) => (v.revisionOfInvoiceId ?? v.id) === root),
          ),
        ),
      )
    ).flat();
    const importedIds = new Set(
      imported.flatMap((row) => {
        const match =
          /^Previous Month Pending: Outstanding Invoice \[([^\]]+)\]/.exec(
            row.description,
          );
        return match ? [match[1]] : [];
      }),
    );
    const targetMonth = this.monthKey(target.periodStart);
    const interestMonth =
      target.revisionOfInvoiceId && requestedMonth
        ? requestedMonth
        : targetMonth;
    this.monthIndex(interestMonth);
    const items = sources.flatMap((source) => {
      const root = source.revisionOfInvoiceId ?? source.id;
      if (
        sources.some(
          (other) =>
            (other.revisionOfInvoiceId ?? other.id) === root &&
            other.revisionNumber > source.revisionNumber,
        )
      )
        return [];
      if (
        sources.some(
          (other) =>
            (other.revisionOfInvoiceId ?? other.id) === root &&
            (importedIds.has(other.id) ||
              imported.some(
                (row) =>
                  row.description ===
                  `Previous Month Pending: Previous Month Outstanding Balance – Invoice ${other.invoiceNumber ?? other.id}`,
              )),
        )
      )
        return [];
      const sameFamily = root === (target.revisionOfInvoiceId ?? target.id);
      if (sameFamily) return [];
      const rootSource = sources.find((v) => v.id === root);
      const due =
        rootSource?.dueDate ??
        (rootSource?.sentAt
          ? new Date(rootSource.sentAt.getTime() + 30 * 86400000)
          : null);
      const family = sources.filter(
        (v) => (v.revisionOfInvoiceId ?? v.id) === root,
      );
      const { automatic, lastBilledMonth } = this.interestContext(
        due,
        family.flatMap((v) => v.payments.map((p) => p.paidAt)),
        source.manualLines.map((l) => l.description),
      );
      const { paid, balance } = this.familyBalance(source, family);
      if (balance.lte(0)) return [];
      const suggestion = this.interestSuggestion(
        due,
        sameFamily ? interestMonth : targetMonth,
        balance,
        lastBilledMonth,
      );
      return [
        {
          invoiceId: source.id,
          invoiceNumber: source.invoiceNumber ?? source.id,
          periodStart: source.periodStart,
          total: source.total.toFixed(2),
          paid: paid.toFixed(2),
          balance: balance.toFixed(2),
          sameFamily,
          interestMonth: sameFamily ? interestMonth : targetMonth,
          originalDueDate: due?.toISOString() ?? null,
          automaticInterestAllowed: automatic,
          suggestedInterestRate: suggestion.rate,
          suggestedInterestAmount: suggestion.amount.toFixed(2),
          interestBreakdown: suggestion.breakdown,
        },
      ];
    });

    // Read-only diagnostics for the current revision's own invoice family.
    // Do not relax carry-forward protections or change financial data.
    let revisionEligibility: Record<string, unknown> | null = null;
    if (target.revisionOfInvoiceId) {
      const rootId = target.revisionOfInvoiceId;
      const versions = await this.prisma.billingInvoice.findMany({
        where: {
          clientCode: target.clientCode,
          OR: [{ id: rootId }, { revisionOfInvoiceId: rootId }],
        },
        select: {
          id: true,
          invoiceNumber: true,
          status: true,
          revisionNumber: true,
          total: true,
          dueDate: true,
          sentAt: true,
          payments: {
            where: { reversedAt: null },
            select: { id: true, amount: true, paidAt: true },
          },
          manualLines: { select: { description: true } },
        },
        orderBy: { revisionNumber: 'desc' },
      });
      const family = sources.filter(
        (v) => (v.revisionOfInvoiceId ?? v.id) === rootId,
      );
      const candidate = [...family].sort(
        (a, b) => b.revisionNumber - a.revisionNumber,
      )[0];
      const matches = imported.filter((row) =>
        family.some(
          (v) =>
            row.description.startsWith(
              `Previous Month Pending: Outstanding Invoice [${v.id}]`,
            ) ||
            row.description ===
              `Previous Month Pending: Previous Month Outstanding Balance – Invoice ${v.invoiceNumber ?? v.id}`,
        ),
      );
      const calculated = candidate
        ? this.familyBalance(candidate, family)
        : null;
      const own = items.find((row) => row.sameFamily);
      const reason = own
        ? 'ELIGIBLE'
        : candidate && !matches.length && calculated && calculated.balance.gt(0)
          ? 'USE_REVISION_INTEREST_ENDPOINT'
          : !candidate
            ? 'NO_CONFIRMED_OR_SENT_SOURCE'
            : matches.length
              ? 'ALREADY_CARRIED_FORWARD'
              : calculated && calculated.balance.lte(0)
                ? 'NO_POSITIVE_OUTSTANDING_BALANCE'
                : 'SOURCE_EXCLUDED';
      revisionEligibility = {
        reason,
        targetTotal: target.total.toFixed(2),
        requestedInterestMonth: interestMonth,
        sourceInvoiceNumber: candidate?.invoiceNumber ?? null,
        calculatedPaid: calculated?.paid.toFixed(2) ?? null,
        calculatedBalance: calculated?.balance.toFixed(2) ?? null,
        versions: versions.map((v) => ({
          invoiceNumber: v.invoiceNumber,
          status: v.status,
          revisionNumber: v.revisionNumber,
          total: v.total.toFixed(2),
          dueDate: v.dueDate?.toISOString() ?? null,
          sentAt: v.sentAt?.toISOString() ?? null,
          activePayments: v.payments.map((p) => ({
            amount: p.amount.toFixed(2),
            paidAt: p.paidAt.toISOString(),
          })),
        })),
        existingCarryForwards: matches.map((row) => ({
          destinationInvoiceNumber: row.invoice.invoiceNumber,
          destinationStatus: row.invoice.status,
        })),
        automaticInterestAllowed: own?.automaticInterestAllowed ?? null,
      };
    }
    return { interestMonth, items, revisionEligibility };
  }

  /** Adds an explicit prior invoice balance as a manual last-month charge. */
  async carryForward(
    user: AuthUser,
    targetInvoiceId: string,
    sourceInvoiceId: string,
    options: {
      addInterest?: boolean;
      interestRate?: number;
      interestMonth?: string;
    } = {},
  ) {
    this.assertManager(user);
    if (!sourceInvoiceId)
      throw new BadRequestException('Source invoice is required');
    const result = await this.prisma.$transaction(
      async (tx) => {
        const [target, source] = await Promise.all([
          tx.billingInvoice.findUnique({ where: { id: targetInvoiceId } }),
          tx.billingInvoice.findUnique({
            where: { id: sourceInvoiceId },
            include: {
              payments: { where: { reversedAt: null } },
              manualLines: true,
            },
          }),
        ]);
        if (!target || !source)
          throw new NotFoundException('Invoice not found');
        if (target.status !== 'DRAFT' || target.invoiceKind !== 'REPORT')
          throw new BadRequestException(
            'Target must be a draft report invoice',
          );
        if (
          source.clientCode !== target.clientCode ||
          !['SENT', 'CONFIRMED'].includes(source.status) ||
          source.periodStart > target.periodStart ||
          source.id === target.id
        )
          throw new BadRequestException(
            'Select a finalized invoice for the same client in this or an earlier billing month',
          );
        const root = source.revisionOfInvoiceId ?? source.id;
        const versions = await tx.billingInvoice.findMany({
          where: { OR: [{ id: root }, { revisionOfInvoiceId: root }] },
          select: {
            id: true,
            status: true,
            revisionNumber: true,
            invoiceNumber: true,
          },
        });
        if (
          versions.some(
            (v) =>
              ['SENT', 'CONFIRMED'].includes(v.status) &&
              v.revisionNumber > source.revisionNumber,
          )
        )
          throw new BadRequestException('Select the latest sent revision');
        const existing = await activeCarryForwardRows(tx, versions);
        if (existing.length)
          throw new BadRequestException(
            'This invoice balance has already been carried forward',
          );
        const sameFamily = root === (target.revisionOfInvoiceId ?? target.id);
        if (sameFamily)
          throw new BadRequestException(
            'Use Add Interest Charges on this revision',
          );
        if (
          !sameFamily &&
          versions.some(
            (v) =>
              v.id !== source.id && ['DRAFT', 'CONFIRMED'].includes(v.status),
          )
        )
          throw new BadRequestException(
            'Complete or void the open revision before carrying this balance to another invoice',
          );
        const original = await tx.billingInvoice.findUnique({
          where: { id: root },
        });
        const due =
          original?.dueDate ??
          (original?.sentAt
            ? new Date(original.sentAt.getTime() + 30 * 86400000)
            : null);
        const month =
          sameFamily && options.interestMonth
            ? options.interestMonth
            : this.monthKey(target.periodStart);
        const family = await tx.billingInvoice.findMany({
          where: {
            OR: [{ id: root }, { revisionOfInvoiceId: root }],
            status: { in: ['SENT', 'CONFIRMED'] },
          },
          include: {
            payments: { where: { reversedAt: null } },
            manualLines: true,
          },
        });
        const { balance } = this.familyBalance(source, family);
        if (balance.lte(0))
          throw new BadRequestException(
            'The source invoice has no outstanding balance',
          );
        const { automatic, lastBilledMonth } = this.interestContext(
          due,
          family.flatMap((v) => v.payments.map((p) => p.paidAt)),
          source.manualLines.map((l) => l.description),
        );
        const suggested = this.interestSuggestion(
          due,
          month,
          balance,
          lastBilledMonth,
        );
        if (
          options.addInterest &&
          lastBilledMonth &&
          this.monthIndex(month) <= this.monthIndex(lastBilledMonth)
        )
          throw new BadRequestException(
            'Interest has already been billed through this month',
          );
        if (sameFamily && !target.total.eq(balance))
          throw new BadRequestException(
            'Apply all completed payments and reconcile the revision balance before adding interest',
          );
        if (sameFamily && !options.addInterest)
          throw new BadRequestException(
            'Principal is already included in this revision; no additional balance is required',
          );
        if (
          options.addInterest &&
          options.interestRate === undefined &&
          !automatic
        )
          throw new BadRequestException(
            'Historical payments or previously billed interest require manual review. Enter an approved interest rate.',
          );
        if (
          sameFamily &&
          (await tx.billingManualInvoiceLine.findFirst({
            where: {
              invoiceId: target.id,
              description: {
                startsWith: 'Previous Month Pending: Interest on outstanding ',
              },
            },
          })) &&
          !lastBilledMonth
        )
          throw new BadRequestException(
            'Interest already exists in this draft. Remove it before adding another charge.',
          );
        if (
          options.addInterest !== undefined &&
          typeof options.addInterest !== 'boolean'
        )
          throw new BadRequestException('addInterest must be boolean');
        const rate = options.addInterest
          ? (options.interestRate ?? suggested.rate)
          : 0;
        if (
          typeof rate !== 'number' ||
          !Number.isFinite(rate) ||
          rate < 0 ||
          rate > 100 ||
          new Prisma.Decimal(rate).decimalPlaces() > 2
        )
          throw new BadRequestException(
            'Interest rate must be between 0 and 100, with at most two decimals',
          );
        if (
          rate > 0 &&
          (!source.sentAt ||
            !due ||
            this.monthIndex(month) < this.monthIndex(this.monthKey(due)))
        )
          throw new BadRequestException(
            'Interest requires a previously sent invoice and a month on or after its original due month',
          );
        const interest = !options.addInterest
          ? new Prisma.Decimal(0)
          : options.interestRate === undefined
            ? suggested.amount
            : balance.mul(rate).div(100).toDecimalPlaces(2);
        const combined = sameFamily ? interest : balance.plus(interest);
        if (combined.lte(0))
          throw new BadRequestException('No additional amount is due');
        const breakdown =
          options.addInterest && options.interestRate === undefined
            ? suggested.breakdown
            : [];
        const detail = breakdown.length
          ? breakdown
              .map((row) => `${row.month} ${row.rate}% ($${row.amount})`)
              .join('; ')
          : `${month} ${rate}% ($${interest.toFixed(2)}) [manual rate]`;
        const description = sameFamily
          ? `Previous Month Pending: Interest on outstanding ${source.invoiceNumber ?? source.id}; ${detail}`
          : `Previous Month Pending: Outstanding Invoice [${source.id}] ${source.invoiceNumber ?? source.id} - unpaid balance` +
            (interest.gt(0)
              ? `; principal $${balance.toFixed(2)} + accrued interest ${detail}`
              : '');
        const line = await tx.billingManualInvoiceLine.create({
          data: {
            invoiceId: target.id,
            description,
            quantity: 1,
            unitPrice: combined,
            amount: combined,
            createdBy: user.userId,
            updatedBy: user.userId,
          },
        });
        await tx.billingInvoice.update({
          where: { id: target.id },
          data: {
            subtotal: { increment: combined },
            total: { increment: combined },
            updatedBy: user.userId,
          },
        });
        const ctx = getRequestContext();
        await tx.auditTrail.create({
          data: {
            action: 'OUTSTANDING_INVOICE_CARRIED_FORWARD',
            entity: 'BILLING_INVOICE',
            entityId: target.id,
            clientCode: target.clientCode,
            userId: user.userId,
            role: user.role,
            ipAddress: ctx?.ip ?? null,
            details: `Prior invoice ${source.invoiceNumber} outstanding balance of ${balance.toFixed(2)} added`,
            changes: {
              sourceInvoiceId: source.id,
              targetInvoiceId: target.id,
              manualLineId: line.id,
              amount: combined.toFixed(2),
              principal: balance.toFixed(2),
              interestRate: rate,
              interestAmount: interest.toFixed(2),
              interestMonth: month,
              interestBreakdown: breakdown,
              sameFamily,
            },
          },
        });
        return {
          lineId: line.id,
          amount: combined.toFixed(2),
          interestAmount: interest.toFixed(2),
        };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );
    return result;
  }
}
