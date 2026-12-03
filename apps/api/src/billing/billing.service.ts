import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';

import {
  BillingInvoiceStatus,
  BillingPriceBasis,
  BillingPriceRule,
  BillingSourceType,
  FormType,
  Prisma,
  UserRole,
} from '@prisma/client';

import { PrismaService } from 'prisma/prisma.service';

import { getRequestContext } from '../common/request-context';

import { BillingPricingService } from './billing-pricing.service';
import { activeCarryForwardRows } from './billing-payment.service';
import { GenerateInvoicesDto } from './dto/generate-invoices.dto';
import { UpdateInvoiceLineDto } from './dto/update-invoice-line.dto';
import { UpdateInvoiceDraftDto } from './dto/update-invoice-draft.dto';
import { ConfirmInvoiceDto } from './dto/confirm-invoice.dto';
import { VoidInvoiceDto } from './dto/void-invoice.dto';

type AuthUser = {
  userId: string;
  role: UserRole;
};

type BillingCandidate = {
  sourceType: BillingSourceType;

  sourceId: string;

  chargeKey: string;

  formType: FormType;

  formNumber: string;

  reportNumber: string;

  clientCode: string;

  /*
   * Exact client/customer name selected on the source report.
   *
   * Example:
   * clientCode = JJL
   * client     = Client A
   *
   * Pricing resolution:
   *   exact client rule
   *   -> clientCode default rule (client=null)
   *   -> pricing exception
   */
  client: string | null;

  resultSentToClientAt: Date | null;

  billingReadyAt: Date;

  testKey: string;

  testLabel: string | null;

  /*
   * Exact individual pricing item.
   *
   * MICRO:
   * null
   *
   * CHEMISTRY_MIX:
   * AVOBENZONE
   * DIMETHICONE
   *
   * COA:
   * ASSAY
   * WATER
   */
  itemKey: string | null;

  itemLabel: string | null;

  /*
   * Legacy field retained for old pricing/invoice lines.
   * New Chemistry/COA item candidates use null.
   */
  activeCount: number | null;

  priceBasis: BillingPriceBasis;

  quantity: number;

  unitPrice: Prisma.Decimal | null;

  amount: Prisma.Decimal | null;

  pricingRuleId: string | null;

  pricingIssue: string | null;

  sourceSnapshot: Prisma.InputJsonValue;
};

const DEFAULT_BILLING_TIME_ZONE =
  process.env.BILLING_TIME_ZONE || 'America/New_York';

const PREVIOUS_MONTH_MANUAL_PREFIX = 'Previous Month Pending: ';
const CUSTOM_CHARGE_PREFIX = 'Custom Charge: ';

/*
 * Large billing months can contain hundreds/thousands of
 * candidate invoice lines. Keep DB statements bounded so we
 * do not hit PostgreSQL/Prisma parameter limits or spend the
 * whole interactive transaction doing one query per report.
 */
const BILLING_DB_BATCH_SIZE = 250;

const BILLING_GENERATE_TRANSACTION_TIMEOUT_MS = Number(
  process.env.BILLING_GENERATE_TRANSACTION_TIMEOUT_MS ?? 60000,
);

const BILLING_GENERATE_TRANSACTION_MAX_WAIT_MS = Number(
  process.env.BILLING_GENERATE_TRANSACTION_MAX_WAIT_MS ?? 10000,
);

function chunkArray<T>(items: T[], size = BILLING_DB_BATCH_SIZE): T[][] {
  if (items.length === 0) {
    return [];
  }

  const safeSize = Math.max(1, Math.floor(size));
  const chunks: T[][] = [];

  for (let i = 0; i < items.length; i += safeSize) {
    chunks.push(items.slice(i, i + safeSize));
  }

  return chunks;
}

/* =========================================================
   TIMEZONE HELPERS
========================================================= */

function getZonedParts(date: Date, timeZone: string) {
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone,

    year: 'numeric',
    month: '2-digit',
    day: '2-digit',

    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',

    hourCycle: 'h23',
  });

  const parts = formatter.formatToParts(date);

  const map = Object.fromEntries(
    parts
      .filter((part) => part.type !== 'literal')
      .map((part) => [part.type, part.value]),
  );

  return {
    year: Number(map.year),

    month: Number(map.month),

    day: Number(map.day),

    hour: Number(map.hour),

    minute: Number(map.minute),

    second: Number(map.second),
  };
}

function getTimeZoneOffsetMs(date: Date, timeZone: string) {
  const p = getZonedParts(date, timeZone);

  const representedAsUtc = Date.UTC(
    p.year,
    p.month - 1,
    p.day,
    p.hour,
    p.minute,
    p.second,
  );

  return representedAsUtc - date.getTime();
}

function zonedMidnightToUtc(
  year: number,
  month: number,
  day: number,
  timeZone: string,
) {
  const guess = Date.UTC(year, month - 1, day, 0, 0, 0, 0);

  let offset = getTimeZoneOffsetMs(new Date(guess), timeZone);

  let result = new Date(guess - offset);

  /*
   * Recalculate once because the first guess may be
   * on the opposite side of a DST boundary.
   */
  const secondOffset = getTimeZoneOffsetMs(result, timeZone);

  if (secondOffset !== offset) {
    offset = secondOffset;

    result = new Date(guess - offset);
  }

  return result;
}

function monthKeyForNow(timeZone: string) {
  const p = getZonedParts(new Date(), timeZone);

  return `${p.year}-${String(p.month).padStart(2, '0')}`;
}

function getMonthRange(monthInput: string | undefined, timeZone: string) {
  const month = monthInput?.trim() || monthKeyForNow(timeZone);

  const match = /^(\d{4})-(\d{2})$/.exec(month);

  if (!match) {
    throw new BadRequestException('month must use YYYY-MM format');
  }

  const year = Number(match[1]);

  const monthNumber = Number(match[2]);

  if (monthNumber < 1 || monthNumber > 12) {
    throw new BadRequestException('Invalid billing month');
  }

  const nextYear = monthNumber === 12 ? year + 1 : year;

  const nextMonth = monthNumber === 12 ? 1 : monthNumber + 1;

  const periodStart = zonedMidnightToUtc(year, monthNumber, 1, timeZone);

  const periodEnd = zonedMidnightToUtc(nextYear, nextMonth, 1, timeZone);

  return {
    month,
    periodStart,
    periodEnd,
  };
}

function niceTestLabel(value: string) {
  return value.replace(/_/g, ' ').replace(/\s+/g, ' ').trim();
}

type BillingSourceItem = {
  itemKey: string;
  itemLabel: string;
  sourceKey: string | null;
  sourceValue: string | null;
};

function normalizeBillingIdentity(value: unknown) {
  return String(value ?? '')
    .trim()
    .toUpperCase()
    .replace(/&/g, ' AND ')
    .replace(/[^A-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

function buildCombinationIdentity(items: BillingSourceItem[]) {
  const ordered = [...items]
    .filter((item) => !!item.itemKey)
    .sort((a, b) => a.itemKey.localeCompare(b.itemKey));

  if (ordered.length < 2) {
    return null;
  }

  /*
   * Use a deterministic semantic key so selection order
   * does not change the pricing identity.
   *
   * Example:
   *   COMBO_E_COLI_PLUS_P_AER_PLUS_S_AUR
   */
  const itemKey = `COMBO_${ordered.map((item) => item.itemKey).join('_PLUS_')}`;

  const itemLabel = ordered.map((item) => item.itemLabel).join(' + ');

  return {
    itemKey,
    itemLabel,
    items: ordered,
  };
}

function pricingClientIdentity(value: unknown) {
  const client = String(value ?? '')
    .trim()
    .replace(/\s+/g, ' ')
    .toUpperCase();

  return client || null;
}

/*
 * Determine whether the selected Client + Form + Type of Test
 * is configured as FIXED COMBINATION pricing.
 *
 * No extra database column is required:
 *   - if the applicable pricing scope contains COMBO_* rules,
 *     that scope is treated as fixed-combination pricing;
 *   - otherwise it remains individual-item pricing.
 *
 * Exact report-level client rules have priority over the
 * clientCode DEFAULT rules, matching BillingPricingService.
 */
function usesFixedCombinationPricing(
  rules: BillingPriceRule[],
  args: {
    clientCode: string;
    client: string | null;
    formType: FormType;
    testKey: string;
    at: Date;
  },
) {
  const clientCode = String(args.clientCode ?? '')
    .trim()
    .toUpperCase();

  const testKey = normalizeBillingIdentity(args.testKey);

  const applicable = rules.filter((rule) => {
    if (rule.clientCode !== clientCode) return false;
    if (rule.formType !== args.formType) return false;
    if (normalizeBillingIdentity(rule.testKey) !== testKey) return false;
    if (rule.effectiveFrom > args.at) return false;
    if (rule.effectiveTo && rule.effectiveTo <= args.at) return false;
    return true;
  });

  const requestedClient = pricingClientIdentity(args.client);

  const exactClientRules =
    requestedClient == null
      ? []
      : applicable.filter(
          (rule) =>
            rule.client != null &&
            pricingClientIdentity(rule.client) === requestedClient,
        );

  /*
   * If this exact client has any rules for the scope, those
   * rules define its method. Otherwise use clientCode DEFAULT.
   */
  const scopeRules =
    exactClientRules.length > 0
      ? exactClientRules
      : applicable.filter((rule) => rule.client == null);

  return scopeRules.some((rule) =>
    String(rule.itemKey ?? '').startsWith('COMBO_'),
  );
}

function extractSelectedActives(actives: any): BillingSourceItem[] {
  if (!Array.isArray(actives)) {
    return [];
  }

  const byKey = new Map<string, BillingSourceItem>();

  for (const row of actives) {
    if (!row || (row.checked !== true && row.selected !== true)) {
      continue;
    }

    const sourceKey = String(
      row.key ??
        row.value ??
        row.activeKey ??
        row.label ??
        row.name ??
        row.active ??
        '',
    ).trim();

    const baseLabel = String(
      row.label ?? row.name ?? row.active ?? sourceKey,
    ).trim();

    const otherName = String(row.otherName ?? row.customName ?? '').trim();

    const isOtherSlot =
      /^OTHER(?:_\d+)?$/i.test(sourceKey) ||
      /^OTHER(?:\s*\d+)?$/i.test(baseLabel);

    /*
     * OTHER / OTHER_2 are form slots, not semantic actives.
     *
     * If the user entered a custom active name, use that
     * name in the billing identity so the price follows the
     * actual active rather than whichever OTHER slot was used.
     */
    const itemLabel =
      isOtherSlot && otherName ? otherName : baseLabel || sourceKey;

    const normalizedSourceKey = normalizeBillingIdentity(
      sourceKey || itemLabel,
    );

    const normalizedCustomName = normalizeBillingIdentity(itemLabel);

    const itemKey =
      isOtherSlot && otherName
        ? `OTHER_${normalizedCustomName}`
        : normalizedSourceKey;

    if (!itemKey || !itemLabel) {
      continue;
    }

    if (!byKey.has(itemKey)) {
      byKey.set(itemKey, {
        itemKey,
        itemLabel,
        sourceKey: sourceKey || null,
        sourceValue: otherName || null,
      });
    }
  }

  return [...byKey.values()];
}

function extractSelectedPathogens(pathogens: any): BillingSourceItem[] {
  if (!Array.isArray(pathogens)) {
    return [];
  }

  const byKey = new Map<string, BillingSourceItem>();

  for (const row of pathogens) {
    if (!row || (row.checked !== true && row.selected !== true)) {
      continue;
    }

    const sourceKey = String(
      row.key ?? row.value ?? row.pathogenKey ?? row.label ?? row.name ?? '',
    ).trim();

    const label = String(row.label ?? row.name ?? sourceKey).trim();

    if (!label && !sourceKey) {
      continue;
    }

    const normalizedSourceKey = normalizeBillingIdentity(sourceKey || label);

    const normalizedLabel = normalizeBillingIdentity(label);

    const isOtherSlot = /^OTHER(?:_\d+)?$/i.test(sourceKey);

    const isGenericOtherLabel = /^OTHER(?:\s*\d+)?$/i.test(label);

    /*
     * The Micro forms use an editable OTHER row.
     *
     * If OTHER was renamed to a real pathogen/test organism,
     * use the actual name as the semantic billing identity.
     */
    const itemKey =
      isOtherSlot && label && !isGenericOtherLabel
        ? `OTHER_${normalizedLabel}`
        : normalizedSourceKey;

    const itemLabel = label || sourceKey;

    if (!itemKey || !itemLabel) {
      continue;
    }

    if (!byKey.has(itemKey)) {
      byKey.set(itemKey, {
        itemKey,
        itemLabel,
        sourceKey: sourceKey || null,
        sourceValue: null,
      });
    }
  }

  return [...byKey.values()];
}

function extractSelectedCoaItems(coaRows: any): BillingSourceItem[] {
  if (!Array.isArray(coaRows)) {
    return [];
  }

  const byKey = new Map<string, BillingSourceItem>();

  for (const row of coaRows) {
    if (!row) {
      continue;
    }

    /*
     * A COA item participates in billing only when that row
     * was actually selected/used by having a Specification.
     *
     * Support older/imported property names defensively.
     */
    const specification = String(
      row.Specification ?? row.specification ?? row.standard ?? row.spec ?? '',
    ).trim();

    if (!specification) {
      continue;
    }

    const sourceKey = String(row.key ?? row.itemKey ?? row.item ?? '').trim();

    const itemLabel = String(row.item ?? row.label ?? sourceKey).trim();

    if (!itemLabel) {
      continue;
    }

    const normalizedSourceKey = normalizeBillingIdentity(
      sourceKey || itemLabel,
    );

    const normalizedLabel = normalizeBillingIdentity(itemLabel);

    const isOtherSlot = /^OTHER(?:_\d+)?$/i.test(sourceKey);

    const isGenericOtherLabel = /^OTHER(?:\s*\d+)?$/i.test(itemLabel);

    /*
     * OTHER_1 ... OTHER_12 are positional slots.
     *
     * If an OTHER row was renamed to a real test/item,
     * use the real name as the semantic billing identity.
     */
    const itemKey =
      isOtherSlot && !isGenericOtherLabel
        ? `OTHER_${normalizedLabel}`
        : normalizedSourceKey;

    if (!itemKey) {
      continue;
    }

    if (!byKey.has(itemKey)) {
      byKey.set(itemKey, {
        itemKey,
        itemLabel,
        sourceKey: sourceKey || null,
        sourceValue: specification,
      });
    }
  }

  return [...byKey.values()];
}

function parseDeclaredActiveCount(value: any): number | null {
  if (value == null || value === '') {
    return null;
  }

  const n = Number(String(value).trim());

  if (!Number.isInteger(n) || n < 1) {
    return null;
  }

  return n;
}

/* =========================================================
   SERVICE
========================================================= */

@Injectable()
export class BillingService {
  constructor(
    private readonly prisma: PrismaService,

    private readonly pricing: BillingPricingService,
  ) {}

  /* =======================================================
     AUTHORIZATION
  ======================================================= */

  private assertReader(user: AuthUser) {
    if (!['FRONTDESK', 'ADMIN', 'SYSTEMADMIN'].includes(user.role)) {
      throw new ForbiddenException('You do not have access to billing');
    }
  }

  private assertManager(user: AuthUser) {
    if (!['ADMIN', 'SYSTEMADMIN'].includes(user.role)) {
      throw new ForbiddenException(
        'Only ADMIN or SYSTEMADMIN can modify or confirm invoices',
      );
    }
  }

  /* =======================================================
     AUDIT
  ======================================================= */

  private async auditInvoice(
    user: AuthUser,
    args: {
      action: string;
      invoiceId: string;
      clientCode: string;
      details: string;
      changes?: Record<string, any>;
    },
  ) {
    const ctx = getRequestContext();

    await this.prisma.auditTrail.create({
      data: {
        action: args.action,

        entity: 'BILLING_INVOICE',

        entityId: args.invoiceId,

        userId: user.userId,

        role: user.role,

        ipAddress: ctx?.ip ?? null,

        clientCode: args.clientCode,

        details: args.details,

        changes: (args.changes ?? {}) as Prisma.InputJsonValue,
      },
    });
  }

  /* =======================================================
   MONEY
======================================================= */

  private parseMoney(
    value: number | string,
    fieldName: string,
    options?: {
      allowNegative?: boolean;
    },
  ) {
    const raw = String(value ?? '').trim();

    if (!raw) {
      throw new BadRequestException(`${fieldName} is required`);
    }

    try {
      const amount = new Prisma.Decimal(raw);

      if (!options?.allowNegative && amount.lt(0)) {
        throw new BadRequestException(`${fieldName} cannot be negative`);
      }

      return amount.toDecimalPlaces(2);
    } catch (error) {
      if (error instanceof BadRequestException) {
        throw error;
      }

      throw new BadRequestException(
        `${fieldName} must be a valid monetary amount`,
      );
    }
  }

  /* =======================================================
   TOTAL RECALCULATION
======================================================= */

  private async recalculateInvoiceTotals(
    tx: Prisma.TransactionClient,
    invoiceId: string,
  ) {
    const invoice = await tx.billingInvoice.findUnique({
      where: {
        id: invoiceId,
      },

      select: {
        id: true,
        status: true,
        adjustmentAmount: true,
      },
    });

    if (!invoice) {
      throw new NotFoundException('Invoice not found');
    }

    if (invoice.status !== 'DRAFT') {
      throw new BadRequestException('Only DRAFT invoices can be recalculated');
    }

    const [lineAggregate, manualLineAggregate, extraChargeAggregate] =
      await Promise.all([
        tx.billingInvoiceLine.aggregate({
          where: {
            invoiceId,
          },

          _sum: {
            amount: true,
          },
        }),

        tx.billingManualInvoiceLine.aggregate({
          where: {
            invoiceId,
          },

          _sum: {
            amount: true,
          },
        }),

        tx.billingInvoiceExtraCharge.aggregate({
          where: {
            invoiceId,
          },

          _sum: {
            amount: true,
          },
        }),
      ]);

    const lineSubtotal = lineAggregate._sum.amount ?? new Prisma.Decimal(0);

    const manualLineSubtotal =
      manualLineAggregate._sum.amount ?? new Prisma.Decimal(0);

    const extraChargeSubtotal =
      extraChargeAggregate._sum.amount ?? new Prisma.Decimal(0);

    const subtotal = lineSubtotal
      .plus(manualLineSubtotal)
      .plus(extraChargeSubtotal)
      .toDecimalPlaces(2);

    const total = subtotal.plus(invoice.adjustmentAmount).toDecimalPlaces(2);

    if (total.lt(0)) {
      throw new BadRequestException('Invoice total cannot be negative');
    }

    return tx.billingInvoice.update({
      where: {
        id: invoiceId,
      },

      data: {
        subtotal,
        total,
      },
    });
  }

  /* =======================================================
     CANDIDATE PRICE
  ======================================================= */

  private priceCandidate(
    rules: BillingPriceRule[],
    candidate: Omit<
      BillingCandidate,
      | 'priceBasis'
      | 'quantity'
      | 'unitPrice'
      | 'amount'
      | 'pricingRuleId'
      | 'pricingIssue'
    > & {
      dataIssue?: string | null;
    },
  ): BillingCandidate {
    /*
     * Missing/invalid source data always wins over
     * the pricing lookup.
     */
    if (candidate.dataIssue) {
      return {
        ...candidate,

        priceBasis: 'FLAT',

        quantity: 1,

        unitPrice: null,
        amount: null,

        pricingRuleId: null,

        pricingIssue: candidate.dataIssue,
      };
    }

    const resolved = this.pricing.resolveFromRules(rules, {
      clientCode: candidate.clientCode,

      client: candidate.client,

      formType: candidate.formType,

      testKey: candidate.testKey,

      itemKey: candidate.itemKey,

      activeCount: candidate.activeCount,

      at: candidate.billingReadyAt,
    });

    return {
      ...candidate,
      ...resolved,
    };
  }

  /* =======================================================
     MICRO CANDIDATES
  ======================================================= */

  private buildMicroCandidates(
    reports: any[],
    rules: BillingPriceRule[],
    clientStartMap: Map<string, Date | null>,
  ): BillingCandidate[] {
    const items: BillingCandidate[] = [];

    for (const report of reports) {
      const clientCode = String(report.clientCode ?? '')
        .trim()
        .toUpperCase();

      if (!clientCode || !report.billingReadyAt || !report.reportNumber) {
        continue;
      }

      const clientStart = clientStartMap.get(clientCode);

      if (clientStart && report.billingReadyAt < clientStart) {
        continue;
      }

      const details =
        report.microMix ??
        report.microMixWater ??
        report.sterility ??
        report.ape ??
        null;

      const client = this.pricing.normalizeClientName(details?.client);

      const rawTypeOfTest = String(details?.typeOfTest ?? '').trim();

      const testKey = rawTypeOfTest
        ? this.pricing.normalizeTestKey(rawTypeOfTest)
        : 'UNSPECIFIED';

      const supportsPathogens =
        report.formType === 'MICRO_MIX' ||
        report.formType === 'MICRO_MIX_WATER';

      const selectedPathogens = supportsPathogens
        ? extractSelectedPathogens(details?.pathogens)
        : [];

      /*
       * MICRO_MIX / MICRO_MIX_WATER
       *
       * Pricing method is inferred from the configured rules
       * for the exact Client + Form + Type of Test:
       *
       *   no COMBO_* rules -> INDIVIDUAL pricing
       *   COMBO_* rules    -> FIXED COMBINATION pricing
       *
       * Once a scope is configured for fixed combinations,
       * an unconfigured exact combination becomes a billing
       * exception. It MUST NOT silently fall back to the
       * individual pathogen prices.
       */
      if (supportsPathogens && selectedPathogens.length > 0) {
        const combination = buildCombinationIdentity(selectedPathogens);

        const fixedCombinationPricing = rawTypeOfTest
          ? usesFixedCombinationPricing(rules, {
              clientCode,
              client,
              formType: report.formType,
              testKey,
              at: report.billingReadyAt,
            })
          : false;

        if (fixedCombinationPricing && combination && rawTypeOfTest) {
          const combinationCandidate = this.priceCandidate(rules, {
            sourceType: 'REPORT',

            sourceId: report.id,

            chargeKey: `REPORT:${report.id}:${report.formType}:${testKey}:COMBINATION:${combination.itemKey}`,

            formType: report.formType,

            formNumber: report.formNumber,

            reportNumber: report.reportNumber,

            clientCode,

            client,

            resultSentToClientAt: report.resultSentToClientAt ?? null,

            billingReadyAt: report.billingReadyAt,

            testKey,

            testLabel: rawTypeOfTest,

            itemKey: combination.itemKey,

            itemLabel: combination.itemLabel,

            activeCount: null,

            sourceSnapshot: {
              pricingMethod: 'COMBINATION',

              typeOfTest: rawTypeOfTest,

              client: details?.client ?? null,

              description: details?.description ?? null,

              sampleType: details?.sampleType ?? null,

              combinationKey: combination.itemKey,

              combinationLabel: combination.itemLabel,

              selectedPathogens: combination.items.map((item) => ({
                itemKey: item.itemKey,

                itemLabel: item.itemLabel,
              })),
            },

            dataIssue: null,
          });

          /*
           * FIXED COMBINATION means the combination candidate
           * is authoritative even when the exact price is
           * missing. A missing price remains visible as a
           * pricing exception in Unbilled.
           */
          items.push(combinationCandidate);

          continue;
        }

        for (const pathogen of selectedPathogens) {
          const candidate = this.priceCandidate(rules, {
            sourceType: 'REPORT',

            sourceId: report.id,

            chargeKey: `REPORT:${report.id}:${report.formType}:${testKey}:PATHOGEN:${pathogen.itemKey}`,

            formType: report.formType,

            formNumber: report.formNumber,

            reportNumber: report.reportNumber,

            clientCode,

            client,

            resultSentToClientAt: report.resultSentToClientAt ?? null,

            billingReadyAt: report.billingReadyAt,

            testKey,

            testLabel: rawTypeOfTest || null,

            itemKey: pathogen.itemKey,

            itemLabel: pathogen.itemLabel,

            activeCount: null,

            sourceSnapshot: {
              pricingMethod: 'INDIVIDUAL',

              typeOfTest: rawTypeOfTest || null,

              client: details?.client ?? null,

              description: details?.description ?? null,

              sampleType: details?.sampleType ?? null,

              pathogenKey: pathogen.itemKey,

              pathogenLabel: pathogen.itemLabel,

              sourcePathogenKey: pathogen.sourceKey,

              selectedPathogens: selectedPathogens.map((item) => ({
                itemKey: item.itemKey,

                itemLabel: item.itemLabel,
              })),
            },

            dataIssue: rawTypeOfTest ? null : 'Missing Type of Test',
          });

          items.push(candidate);
        }

        continue;
      }

      /*
       * No pathogen selected:
       *
       * Keep the original Type-of-Test-only Micro charge.
       * This is important because pathogen selection is optional
       * in the Micro forms.
       *
       * STERILITY and APE also continue to use this path.
       */
      const chargeKey = `REPORT:${report.id}:${report.formType}`;

      const candidate = this.priceCandidate(rules, {
        sourceType: 'REPORT',

        sourceId: report.id,

        chargeKey,

        formType: report.formType,

        formNumber: report.formNumber,

        reportNumber: report.reportNumber,

        clientCode,

        client,

        resultSentToClientAt: report.resultSentToClientAt ?? null,

        billingReadyAt: report.billingReadyAt,

        testKey,

        testLabel: rawTypeOfTest || null,

        itemKey: null,

        itemLabel: null,

        activeCount: null,

        sourceSnapshot: {
          typeOfTest: rawTypeOfTest || null,

          client: details?.client ?? null,

          description: details?.description ?? null,

          sampleType: details?.sampleType ?? null,

          selectedPathogens: selectedPathogens.map((item) => ({
            itemKey: item.itemKey,

            itemLabel: item.itemLabel,
          })),
        },

        dataIssue: rawTypeOfTest ? null : 'Missing Type of Test',
      });

      items.push(candidate);
    }

    return items;
  }

  /* =======================================================
     CHEMISTRY CANDIDATES
  ======================================================= */

  private buildChemistryCandidates(
    reports: any[],
    rules: BillingPriceRule[],
    clientStartMap: Map<string, Date | null>,
  ): BillingCandidate[] {
    const items: BillingCandidate[] = [];

    for (const report of reports) {
      const clientCode = String(report.clientCode ?? '')
        .trim()
        .toUpperCase();

      if (!clientCode || !report.billingReadyAt || !report.reportNumber) {
        continue;
      }

      const clientStart = clientStartMap.get(clientCode);

      if (clientStart && report.billingReadyAt < clientStart) {
        continue;
      }

      /* =====================================================
         COA
         One charge per selected COA row/item.
      ===================================================== */

      if (report.formType === 'COA') {
        const details = report.coa;

        const client = this.pricing.normalizeClientName(details?.client);

        const selectedItems = extractSelectedCoaItems(details?.coaRows);

        /*
         * No COA row selected -> keep the report visible as
         * a billing exception instead of silently dropping it.
         */
        if (selectedItems.length === 0) {
          const candidate = this.priceCandidate(rules, {
            sourceType: 'CHEMISTRY_REPORT',

            sourceId: report.id,

            chargeKey: `CHEMISTRY_REPORT:${report.id}:COA:UNSPECIFIED_ITEM`,

            formType: report.formType,

            formNumber: report.formNumber,

            reportNumber: report.reportNumber,

            clientCode,

            client,

            resultSentToClientAt: report.resultSentToClientAt ?? null,

            billingReadyAt: report.billingReadyAt,

            testKey: 'COA',

            testLabel: 'COA',

            itemKey: null,

            itemLabel: null,

            activeCount: null,

            sourceSnapshot: {
              client: details?.client ?? null,

              description:
                details?.sampleDescription ?? details?.description ?? null,

              sampleTypes: Array.isArray(details?.sampleTypes)
                ? details.sampleTypes
                : [],

              coaRows: Array.isArray(details?.coaRows) ? details.coaRows : [],
            },

            dataIssue: 'No COA item has a Specification',
          });

          items.push(candidate);

          continue;
        }

        for (const selectedItem of selectedItems) {
          const candidate = this.priceCandidate(rules, {
            sourceType: 'CHEMISTRY_REPORT',

            sourceId: report.id,

            /*
             * Individual COA item = individual billable charge.
             */
            chargeKey: `CHEMISTRY_REPORT:${report.id}:COA:${selectedItem.itemKey}`,

            formType: report.formType,

            formNumber: report.formNumber,

            reportNumber: report.reportNumber,

            clientCode,

            client,

            resultSentToClientAt: report.resultSentToClientAt ?? null,

            billingReadyAt: report.billingReadyAt,

            testKey: 'COA',

            testLabel: 'COA',

            itemKey: selectedItem.itemKey,

            itemLabel: selectedItem.itemLabel,

            activeCount: null,

            sourceSnapshot: {
              client: details?.client ?? null,

              description:
                details?.sampleDescription ?? details?.description ?? null,

              sampleTypes: Array.isArray(details?.sampleTypes)
                ? details.sampleTypes
                : [],

              coaItemKey: selectedItem.itemKey,

              coaItemLabel: selectedItem.itemLabel,

              sourceRowKey: selectedItem.sourceKey,

              specification: selectedItem.sourceValue,
            },

            dataIssue: null,
          });

          items.push(candidate);
        }

        continue;
      }

      /* =====================================================
         CHEMISTRY MIX
         One charge for every:
           selected Test Type × selected Active
      ===================================================== */

      const details = report.chemistryMix;

      const client = this.pricing.normalizeClientName(details?.client);

      const rawTestTypes: unknown[] = Array.isArray(details?.testTypes)
        ? details.testTypes
        : [];

      /*
       * Deduplicate by normalized billing key while keeping a
       * readable label from the source.
       */
      const testTypeMap = new Map<string, string>();

      for (const value of rawTestTypes) {
        const raw = String(value ?? '').trim();

        if (!raw) {
          continue;
        }

        const normalized = this.pricing.normalizeTestKey(raw);

        if (normalized && !testTypeMap.has(normalized)) {
          testTypeMap.set(normalized, raw);
        }
      }

      const testTypes = [...testTypeMap.entries()].map(
        ([testKey, rawValue]) => ({
          testKey,
          rawValue,
        }),
      );

      const selectedActives = extractSelectedActives(details?.actives);

      const declaredCount = parseDeclaredActiveCount(details?.numberOfActives);

      /*
       * Missing Test Type -> one source-level exception.
       */
      if (testTypes.length === 0) {
        const candidate = this.priceCandidate(rules, {
          sourceType: 'CHEMISTRY_REPORT',

          sourceId: report.id,

          chargeKey: `CHEMISTRY_REPORT:${report.id}:UNSPECIFIED:UNSPECIFIED_ITEM`,

          formType: report.formType,

          formNumber: report.formNumber,

          reportNumber: report.reportNumber,

          clientCode,

          client,

          resultSentToClientAt: report.resultSentToClientAt ?? null,

          billingReadyAt: report.billingReadyAt,

          testKey: 'UNSPECIFIED',

          testLabel: null,

          itemKey: null,

          itemLabel: null,

          activeCount: null,

          sourceSnapshot: {
            client,

            description:
              details?.sampleDescription ?? details?.description ?? null,

            sampleTypes: Array.isArray(details?.sampleTypes)
              ? details.sampleTypes
              : [],

            testTypes: [],
            selectedActives,
            declaredActiveCount: declaredCount,
            numberOfActives: details?.numberOfActives ?? null,
          },

          dataIssue: 'Missing Chemistry Type of Test',
        });

        items.push(candidate);

        continue;
      }

      /*
       * New individual-active pricing cannot guess which
       * active was tested from numberOfActives alone.
       *
       * Old/imported records without selected active rows are
       * surfaced as pricing/data exceptions.
       */
      if (selectedActives.length === 0) {
        for (const testType of testTypes) {
          const candidate = this.priceCandidate(rules, {
            sourceType: 'CHEMISTRY_REPORT',

            sourceId: report.id,

            chargeKey: `CHEMISTRY_REPORT:${report.id}:${testType.testKey}:UNSPECIFIED_ITEM`,

            formType: report.formType,

            formNumber: report.formNumber,

            reportNumber: report.reportNumber,

            clientCode,

            client,

            resultSentToClientAt: report.resultSentToClientAt ?? null,

            billingReadyAt: report.billingReadyAt,

            testKey: testType.testKey,

            testLabel: niceTestLabel(testType.rawValue),

            itemKey: null,

            itemLabel: null,

            activeCount: null,

            sourceSnapshot: {
              client,

              description:
                details?.sampleDescription ?? details?.description ?? null,

              sampleTypes: Array.isArray(details?.sampleTypes)
                ? details.sampleTypes
                : [],

              testType: testType.rawValue,

              selectedActives: [],

              declaredActiveCount: declaredCount,

              numberOfActives: details?.numberOfActives ?? null,
            },

            dataIssue: declaredCount
              ? `No selected Chemistry active data found; ${declaredCount} active(s) were declared`
              : 'No Chemistry active selected',
          });

          items.push(candidate);
        }

        continue;
      }

      /*
       * The selected rows are the billing source of truth.
       *
       * For each Type of Test:
       *   - scopes without COMBO_* rules use individual actives;
       *   - scopes with COMBO_* rules use one exact fixed
       *     combination charge.
       *
       * A fixed-combination scope does NOT fall back to
       * individual prices when an exact combination is missing.
       * The missing combination is surfaced as a pricing
       * exception instead.
       *
       * numberOfActives remains informational only.
       */
      const activeCombination = buildCombinationIdentity(selectedActives);

      for (const testType of testTypes) {
        const fixedCombinationPricing = usesFixedCombinationPricing(rules, {
          clientCode,
          client,
          formType: report.formType,
          testKey: testType.testKey,
          at: report.billingReadyAt,
        });

        if (fixedCombinationPricing && activeCombination) {
          const combinationCandidate = this.priceCandidate(rules, {
            sourceType: 'CHEMISTRY_REPORT',

            sourceId: report.id,

            chargeKey: `CHEMISTRY_REPORT:${report.id}:${testType.testKey}:COMBINATION:${activeCombination.itemKey}`,

            formType: report.formType,

            formNumber: report.formNumber,

            reportNumber: report.reportNumber,

            clientCode,

            client,

            resultSentToClientAt: report.resultSentToClientAt ?? null,

            billingReadyAt: report.billingReadyAt,

            testKey: testType.testKey,

            testLabel: niceTestLabel(testType.rawValue),

            itemKey: activeCombination.itemKey,

            itemLabel: activeCombination.itemLabel,

            activeCount: null,

            sourceSnapshot: {
              pricingMethod: 'COMBINATION',

              client,

              description:
                details?.sampleDescription ?? details?.description ?? null,

              sampleTypes: Array.isArray(details?.sampleTypes)
                ? details.sampleTypes
                : [],

              testType: testType.rawValue,

              combinationKey: activeCombination.itemKey,

              combinationLabel: activeCombination.itemLabel,

              selectedActives: activeCombination.items.map((active) => ({
                itemKey: active.itemKey,

                itemLabel: active.itemLabel,
              })),

              declaredActiveCount: declaredCount,

              numberOfActives: details?.numberOfActives ?? null,

              selectedActiveCount: selectedActives.length,

              declaredCountMatchesSelection:
                declaredCount == null
                  ? null
                  : declaredCount === selectedActives.length,
            },

            dataIssue: null,
          });

          items.push(combinationCandidate);

          continue;
        }

        for (const selectedActive of selectedActives) {
          const candidate = this.priceCandidate(rules, {
            sourceType: 'CHEMISTRY_REPORT',

            sourceId: report.id,

            chargeKey: `CHEMISTRY_REPORT:${report.id}:${testType.testKey}:${selectedActive.itemKey}`,

            formType: report.formType,

            formNumber: report.formNumber,

            reportNumber: report.reportNumber,

            clientCode,

            client,

            resultSentToClientAt: report.resultSentToClientAt ?? null,

            billingReadyAt: report.billingReadyAt,

            testKey: testType.testKey,

            testLabel: niceTestLabel(testType.rawValue),

            itemKey: selectedActive.itemKey,

            itemLabel: selectedActive.itemLabel,

            activeCount: null,

            sourceSnapshot: {
              pricingMethod: 'INDIVIDUAL',

              client,

              description:
                details?.sampleDescription ?? details?.description ?? null,

              sampleTypes: Array.isArray(details?.sampleTypes)
                ? details.sampleTypes
                : [],

              testType: testType.rawValue,

              itemKey: selectedActive.itemKey,

              itemLabel: selectedActive.itemLabel,

              sourceActiveKey: selectedActive.sourceKey,

              sourceActiveValue: selectedActive.sourceValue,

              selectedActives: selectedActives.map((active) => ({
                itemKey: active.itemKey,

                itemLabel: active.itemLabel,
              })),

              declaredActiveCount: declaredCount,

              numberOfActives: details?.numberOfActives ?? null,

              selectedActiveCount: selectedActives.length,

              declaredCountMatchesSelection:
                declaredCount == null
                  ? null
                  : declaredCount === selectedActives.length,
            },

            dataIssue: null,
          });

          items.push(candidate);
        }
      }
    }

    return items;
  }

  /* =======================================================
     DISCOVER UNBILLED
  ======================================================= */

  private async discoverUnbilled(
    user: AuthUser,
    query: {
      month?: string;
      clientCode?: string;
    },
  ) {
    this.assertReader(user);

    const { month, periodStart, periodEnd } = getMonthRange(
      query.month,
      DEFAULT_BILLING_TIME_ZONE,
    );

    const requestedClient = query.clientCode
      ? String(query.clientCode).trim().toUpperCase()
      : null;

    /*
     * Only enabled/active clients participate.
     */
    const clients = await this.prisma.clientDetails.findMany({
      where: {
        active: true,

        billingEnabled: true,

        ...(requestedClient
          ? {
              clientCode: requestedClient,
            }
          : {}),
      },

      select: {
        clientCode: true,
        billingStartAt: true,
      },
    });

    const clientCodes = clients.map((client) => client.clientCode);

    const clientStartMap = new Map<string, Date | null>(
      clients.map((client) => [
        client.clientCode,
        client.billingStartAt ?? null,
      ]),
    );

    if (clientCodes.length === 0) {
      return {
        month,
        periodStart,
        periodEnd,
        candidates: [] as BillingCandidate[],
      };
    }

    /*
     * Fetch all price rules once.
     * Avoid N database queries for N reports.
     */
    const rules = await this.pricing.getRulesForPeriod(
      clientCodes,
      periodStart,
      periodEnd,
    );

    /*
     * ROOT MICRO reports only.
     *
     * parentReportId=null and reportType=null explicitly
     * exclude APE child outputs.
     */
    const microReports = await this.prisma.report.findMany({
      where: {
        clientCode: {
          in: clientCodes,
        },

        billingReadyAt: {
          gte: periodStart,
          lt: periodEnd,
        },

        reportNumber: {
          not: null,
        },

        status: {
          not: 'VOID',
        },

        parentReportId: null,

        reportType: null,

        formType: {
          in: ['MICRO_MIX', 'MICRO_MIX_WATER', 'STERILITY', 'APE'],
        },
      },

      include: {
        microMix: true,
        microMixWater: true,
        sterility: true,
        ape: true,
      },

      orderBy: {
        billingReadyAt: 'asc',
      },
    });

    const chemistryReports = await this.prisma.chemistryReport.findMany({
      where: {
        clientCode: {
          in: clientCodes,
        },

        billingReadyAt: {
          gte: periodStart,
          lt: periodEnd,
        },

        reportNumber: {
          not: null,
        },

        status: {
          not: 'VOID',
        },

        formType: {
          in: ['CHEMISTRY_MIX', 'COA'],
        },
      },

      include: {
        chemistryMix: true,
        coa: true,
      },

      orderBy: {
        billingReadyAt: 'asc',
      },
    });

    let candidates = [
      ...this.buildMicroCandidates(microReports, rules, clientStartMap),

      ...this.buildChemistryCandidates(chemistryReports, rules, clientStartMap),
    ];

    /*
     * Remove anything already captured by its exact chargeKey.
     */
    const chargeKeys = candidates.map((item) => item.chargeKey);

    const alreadyCaptured = new Set<string>();

    if (chargeKeys.length > 0) {
      for (const chargeKeyBatch of chunkArray(chargeKeys)) {
        const activeLines = await this.prisma.billingInvoiceLine.findMany({
          where: {
            activeChargeKey: {
              in: chargeKeyBatch,
            },
          },

          select: {
            activeChargeKey: true,
          },
        });

        for (const line of activeLines) {
          if (line.activeChargeKey) {
            alreadyCaptured.add(line.activeChargeKey);
          }
        }
      }
    }

    /*
     * Rollout safety for invoices generated BEFORE
     * individual item pricing existed.
     *
     * Old Chemistry/COA lines have itemKey = null and charge
     * keys such as:
     *
     * CHEMISTRY_REPORT:<id>:PERCENT_ASSAY
     * CHEMISTRY_REPORT:<id>:COA
     *
     * If such a line is already on a CONFIRMED/SENT invoice,
     * that source was historically billed and MUST NOT be
     * billed again as new itemized charges.
     *
     * If the old line is only on a DRAFT invoice we allow the
     * new candidates through; generateDraftInvoices() safely
     * replaces those legacy draft lines.
     */
    const itemizedChemistrySourceIds = Array.from(
      new Set(
        candidates
          .filter(
            (item) =>
              item.sourceType === 'CHEMISTRY_REPORT' && item.itemKey != null,
          )
          .map((item) => item.sourceId),
      ),
    );

    const itemizedMicroSourceIds = Array.from(
      new Set(
        candidates
          .filter(
            (item) => item.sourceType === 'REPORT' && item.itemKey != null,
          )
          .map((item) => item.sourceId),
      ),
    );

    const finalizedLegacyMicroSources = new Set<string>();

    if (itemizedMicroSourceIds.length > 0) {
      for (const sourceIdBatch of chunkArray(itemizedMicroSourceIds)) {
        const legacyMicroLines = await this.prisma.billingInvoiceLine.findMany({
          where: {
            sourceType: 'REPORT',

            sourceId: {
              in: sourceIdBatch,
            },

            itemKey: null,

            activeChargeKey: {
              not: null,
            },
          },

          select: {
            sourceId: true,

            invoice: {
              select: {
                status: true,
              },
            },
          },
        });

        for (const line of legacyMicroLines) {
          if (
            line.invoice.status === 'CONFIRMED' ||
            line.invoice.status === 'SENT'
          ) {
            finalizedLegacyMicroSources.add(line.sourceId);
          }
        }
      }
    }

    const finalizedLegacySources = new Set<string>();

    if (itemizedChemistrySourceIds.length > 0) {
      for (const sourceIdBatch of chunkArray(itemizedChemistrySourceIds)) {
        const legacyLines = await this.prisma.billingInvoiceLine.findMany({
          where: {
            sourceType: 'CHEMISTRY_REPORT',

            sourceId: {
              in: sourceIdBatch,
            },

            itemKey: null,

            activeChargeKey: {
              not: null,
            },
          },

          select: {
            sourceId: true,

            invoice: {
              select: {
                status: true,
              },
            },
          },
        });

        for (const line of legacyLines) {
          if (
            line.invoice.status === 'CONFIRMED' ||
            line.invoice.status === 'SENT'
          ) {
            finalizedLegacySources.add(line.sourceId);
          }
        }
      }
    }

    candidates = candidates.filter(
      (item) =>
        !alreadyCaptured.has(item.chargeKey) &&
        !(
          item.sourceType === 'CHEMISTRY_REPORT' &&
          item.itemKey != null &&
          finalizedLegacySources.has(item.sourceId)
        ) &&
        !(
          item.sourceType === 'REPORT' &&
          item.itemKey != null &&
          finalizedLegacyMicroSources.has(item.sourceId)
        ),
    );

    return {
      month,
      periodStart,
      periodEnd,
      candidates,
    };
  }

  /* =======================================================
     DELETED LINE HISTORY FOR UNBILLED
  ======================================================= */

  private async getDeletedChargeHistory(candidates: BillingCandidate[]) {
    const historyByChargeKey = new Map<
      string,
      {
        previouslyDeleted: true;
        deletionCount: number;
        lastDeletedAt: Date;
        lastDeletedBy: string | null;
        lastDeletedInvoiceId: string;
        lastDeletedInvoiceNumber: string | null;
        lastDeletedInvoiceStatus: BillingInvoiceStatus | null;
        canRestoreToOriginalDraft: boolean;
      }
    >();

    if (candidates.length === 0) {
      return historyByChargeKey;
    }

    const candidateChargeKeys = new Set(
      candidates.map((item) => item.chargeKey),
    );

    const clientCodes = Array.from(
      new Set(candidates.map((item) => item.clientCode).filter(Boolean)),
    );

    if (clientCodes.length === 0) {
      return historyByChargeKey;
    }

    const deletionAudits = await this.prisma.auditTrail.findMany({
      where: {
        action: 'INVOICE_LINE_DELETED',
        entity: 'BILLING_INVOICE',
        clientCode: {
          in: clientCodes,
        },
      },
      select: {
        id: true,
        entityId: true,
        userId: true,
        createdAt: true,
        changes: true,
      },
      orderBy: {
        createdAt: 'desc',
      },
    });

    const invoiceIds = new Set<string>();

    for (const audit of deletionAudits) {
      const changes =
        audit.changes &&
        typeof audit.changes === 'object' &&
        !Array.isArray(audit.changes)
          ? (audit.changes as Record<string, any>)
          : null;

      const chargeKey = String(changes?.chargeKey ?? '').trim();

      if (!chargeKey || !candidateChargeKeys.has(chargeKey)) {
        continue;
      }

      const invoiceId = String(audit.entityId ?? '').trim();

      if (!invoiceId) {
        continue;
      }

      invoiceIds.add(invoiceId);

      const existing = historyByChargeKey.get(chargeKey);

      if (!existing) {
        historyByChargeKey.set(chargeKey, {
          previouslyDeleted: true,
          deletionCount: 1,
          lastDeletedAt: audit.createdAt,
          lastDeletedBy: audit.userId ?? null,
          lastDeletedInvoiceId: invoiceId,
          lastDeletedInvoiceNumber: null,
          lastDeletedInvoiceStatus: null,
          canRestoreToOriginalDraft: false,
        });
      } else {
        existing.deletionCount += 1;
      }
    }

    if (invoiceIds.size === 0) {
      return historyByChargeKey;
    }

    const invoices = await this.prisma.billingInvoice.findMany({
      where: {
        id: {
          in: Array.from(invoiceIds),
        },
      },
      select: {
        id: true,
        invoiceNumber: true,
        status: true,
        invoiceKind: true,
      },
    });

    const invoiceById = new Map(
      invoices.map((invoice) => [invoice.id, invoice]),
    );

    for (const history of historyByChargeKey.values()) {
      const invoice = invoiceById.get(history.lastDeletedInvoiceId);

      history.lastDeletedInvoiceNumber = invoice?.invoiceNumber ?? null;

      history.lastDeletedInvoiceStatus = invoice?.status ?? null;

      history.canRestoreToOriginalDraft =
        invoice?.status === 'DRAFT' && invoice?.invoiceKind === 'REPORT';
    }

    return historyByChargeKey;
  }

  private previousMonthKeyFromPeriodStart(periodStart: Date) {
    const parts = getZonedParts(periodStart, DEFAULT_BILLING_TIME_ZONE);

    const previousYear = parts.month === 1 ? parts.year - 1 : parts.year;
    const previousMonth = parts.month === 1 ? 12 : parts.month - 1;

    return `${previousYear}-${String(previousMonth).padStart(2, '0')}`;
  }

  /* =======================================================
     PUBLIC UNBILLED API
  ======================================================= */

  async getUnbilled(
    user: AuthUser,
    query: {
      month?: string;
      clientCode?: string;
    },
  ) {
    const result = await this.discoverUnbilled(user, query);

    let estimatedSubtotal = new Prisma.Decimal(0);

    let exceptionCount = 0;

    for (const item of result.candidates) {
      if (item.amount) {
        estimatedSubtotal = estimatedSubtotal.plus(item.amount);
      }

      if (item.pricingIssue) {
        exceptionCount += 1;
      }
    }

    const deletedHistory = await this.getDeletedChargeHistory(
      result.candidates,
    );

    return {
      month: result.month,

      timeZone: DEFAULT_BILLING_TIME_ZONE,

      periodStart: result.periodStart,

      periodEndExclusive: result.periodEnd,

      count: result.candidates.length,

      exceptionCount,

      estimatedSubtotal: estimatedSubtotal.toFixed(2),

      items: result.candidates.map((item) => ({
        ...item,

        unitPrice: item.unitPrice ? item.unitPrice.toFixed(2) : null,

        amount: item.amount ? item.amount.toFixed(2) : null,

        deletionHistory: deletedHistory.get(item.chargeKey) ?? null,
      })),
    };
  }

  /* =======================================================
     GENERATE DRAFT INVOICES
  ======================================================= */

  async generateDraftInvoices(user: AuthUser, dto: GenerateInvoicesDto) {
    this.assertReader(user);

    const discovery = await this.discoverUnbilled(user, dto);

    /*
     * DRAFT GENERATION SAFETY
     * -------------------------------------------------------
     * A charge is READY only when:
     *   - pricingIssue is empty
     *   - unitPrice is resolved
     *   - amount is resolved
     *
     * A source report is treated atomically.
     * If one pathogen / active / COA item from that report
     * is not READY, the whole report stays in Unbilled.
     */
    const candidatesBySource = new Map<string, BillingCandidate[]>();

    for (const item of discovery.candidates) {
      const sourceKey = `${item.sourceType}:${item.sourceId}`;

      const current = candidatesBySource.get(sourceKey) ?? [];

      current.push(item);

      candidatesBySource.set(sourceKey, current);
    }

    const readyCandidates: BillingCandidate[] = [];

    let skippedNotReadySources = 0;
    let skippedNotReadyCharges = 0;

    for (const sourceLines of candidatesBySource.values()) {
      const sourceReady = sourceLines.every(
        (line) =>
          !line.pricingIssue && line.unitPrice != null && line.amount != null,
      );

      if (!sourceReady) {
        skippedNotReadySources += 1;
        skippedNotReadyCharges += sourceLines.length;
        continue;
      }

      readyCandidates.push(...sourceLines);
    }

    const groups = new Map<string, BillingCandidate[]>();

    for (const item of readyCandidates) {
      const current = groups.get(item.clientCode) ?? [];

      current.push(item);

      groups.set(item.clientCode, current);
    }

    const results: any[] = [];

    for (const [clientCode, lines] of groups.entries()) {
      const activeKey = `${clientCode}:${discovery.month}`;

      const transactionResult = await this.prisma.$transaction(
        async (tx) => {
          /*
           * There may be only ONE open DRAFT slot per client/month.
           *
           * IMPORTANT:
           * A previously CONFIRMED/SENT invoice must NOT keep the
           * monthly activeKey lock. Otherwise any report that becomes
           * Ready later in the same month can never enter a new draft.
           *
           * Historical invoices remain immutable; we only release the
           * activeKey slot so a new DRAFT can be created.
           */
          let invoice = await tx.billingInvoice.findUnique({
            where: {
              activeKey,
            },
          });

          let releasedClosedInvoiceId: string | null = null;

          if (invoice && invoice.status !== 'DRAFT') {
            releasedClosedInvoiceId = invoice.id;

            await tx.billingInvoice.update({
              where: {
                id: invoice.id,
              },

              data: {
                activeKey: null,

                updatedBy: user.userId,
              },
            });

            invoice = null;
          }

          if (!invoice) {
            invoice = await tx.billingInvoice.create({
              data: {
                activeKey,

                clientCode,

                periodStart: discovery.periodStart,

                periodEnd: discovery.periodEnd,

                status: 'DRAFT',

                invoiceKind: 'REPORT',

                createdBy: user.userId,

                updatedBy: user.userId,
              },
            });
          }

          /*
           * Transition old DRAFT Chemistry/COA lines to the new
           * itemized structure.
           *
           * We only replace legacy itemKey=null lines when the
           * current discovery produced exact itemized candidates
           * for that same source.
           *
           * IMPORTANT:
           *
           * A DRAFT invoice is still rebuildable. If an old
           * generic Chemistry/COA draft line had a manual price
           * override, that override belonged to the OLD pricing
           * structure and cannot be mapped safely across multiple
           * new itemized lines.
           *
           * Therefore Generate Drafts intentionally removes the
           * old legacy DRAFT line and recreates the source using
           * the current itemized pricing model.
           *
           * CONFIRMED/SENT invoices are never handled here and
           * remain protected/immutable.
           */
          const itemizedChemistrySourceIds = Array.from(
            new Set(
              lines
                .filter(
                  (line) =>
                    line.sourceType === 'CHEMISTRY_REPORT' &&
                    line.itemKey != null,
                )
                .map((line) => line.sourceId),
            ),
          );

          const itemizedMicroSourceIds = Array.from(
            new Set(
              lines
                .filter(
                  (line) =>
                    line.sourceType === 'REPORT' && line.itemKey != null,
                )
                .map((line) => line.sourceId),
            ),
          );

          let legacyLinesReplaced = 0;
          let legacyManualOverridesReplaced = 0;

          if (itemizedChemistrySourceIds.length > 0) {
            const legacyDraftLines: Array<{
              id: string;
              sourceId: string;
              formNumber: string;
              reportNumber: string;
              testKey: string;
              manualOverride: boolean;
            }> = [];

            for (const sourceIdBatch of chunkArray(
              itemizedChemistrySourceIds,
            )) {
              const batchLines = await tx.billingInvoiceLine.findMany({
                where: {
                  invoiceId: invoice.id,

                  sourceType: 'CHEMISTRY_REPORT',

                  sourceId: {
                    in: sourceIdBatch,
                  },

                  itemKey: null,

                  activeChargeKey: {
                    not: null,
                  },
                },

                select: {
                  id: true,
                  sourceId: true,
                  formNumber: true,
                  reportNumber: true,
                  testKey: true,
                  manualOverride: true,
                },
              });

              legacyDraftLines.push(...batchLines);
            }

            legacyManualOverridesReplaced = legacyDraftLines.filter(
              (line) => line.manualOverride,
            ).length;

            for (const idBatch of chunkArray(
              legacyDraftLines.map((line) => line.id),
            )) {
              const deleted = await tx.billingInvoiceLine.deleteMany({
                where: {
                  id: {
                    in: idBatch,
                  },
                },
              });

              legacyLinesReplaced += deleted.count;
            }
          }

          if (itemizedMicroSourceIds.length > 0) {
            const legacyMicroDraftLines: Array<{
              id: string;
              manualOverride: boolean;
            }> = [];

            for (const sourceIdBatch of chunkArray(itemizedMicroSourceIds)) {
              const batchLines = await tx.billingInvoiceLine.findMany({
                where: {
                  invoiceId: invoice.id,

                  sourceType: 'REPORT',

                  sourceId: {
                    in: sourceIdBatch,
                  },

                  itemKey: null,

                  activeChargeKey: {
                    not: null,
                  },
                },

                select: {
                  id: true,
                  manualOverride: true,
                },
              });

              legacyMicroDraftLines.push(...batchLines);
            }

            legacyManualOverridesReplaced += legacyMicroDraftLines.filter(
              (line) => line.manualOverride,
            ).length;

            for (const idBatch of chunkArray(
              legacyMicroDraftLines.map((line) => line.id),
            )) {
              const deleted = await tx.billingInvoiceLine.deleteMany({
                where: {
                  id: {
                    in: idBatch,
                  },
                },
              });

              legacyLinesReplaced += deleted.count;
            }
          }

          /*
           * PRICING-STRUCTURE RECONCILIATION
           * ---------------------------------------------------
           * Combination pricing changes the number of lines that
           * represent one source report:
           *
           *   individual:
           *     E_COLI + P_AER = two invoice lines
           *
           *   combination:
           *     E_COLI + P_AER = one invoice line
           *
           * A report may already exist on the current DRAFT when
           * a new combination rule is added. Remove obsolete
           * auto-captured lines for that source before inserting
           * the newly discovered pricing shape. This prevents an
           * old individual set and a new combination line from
           * being billed together.
           *
           * As with the existing legacy-itemization migration,
           * a manual override attached to an obsolete structure
           * cannot be mapped safely to the new structure, so it
           * is explicitly counted and replaced during Generate
           * Drafts.
           */
          const desiredChargeKeysBySource = new Map<string, Set<string>>();

          const desiredSourcePairs = new Map<
            string,
            {
              sourceType: BillingSourceType;
              sourceId: string;
            }
          >();

          for (const line of lines) {
            const sourceKey = `${line.sourceType}:${line.sourceId}`;

            const desired =
              desiredChargeKeysBySource.get(sourceKey) ?? new Set<string>();

            desired.add(line.chargeKey);

            desiredChargeKeysBySource.set(sourceKey, desired);

            desiredSourcePairs.set(sourceKey, {
              sourceType: line.sourceType,

              sourceId: line.sourceId,
            });
          }

          let pricingStructureLinesReplaced = 0;

          let pricingStructureManualOverridesReplaced = 0;

          if (desiredSourcePairs.size > 0) {
            const existingSourceLines: Array<{
              id: string;
              sourceType: BillingSourceType;
              sourceId: string;
              chargeKey: string;
              activeChargeKey: string | null;
              manualOverride: boolean;
            }> = [];

            const sourcePairs = Array.from(desiredSourcePairs.values());

            for (const sourceBatch of chunkArray(sourcePairs)) {
              const batchLines = await tx.billingInvoiceLine.findMany({
                where: {
                  invoiceId: invoice.id,

                  OR: sourceBatch.map((source) => ({
                    sourceType: source.sourceType,

                    sourceId: source.sourceId,
                  })),
                },

                select: {
                  id: true,

                  sourceType: true,

                  sourceId: true,

                  chargeKey: true,

                  activeChargeKey: true,

                  manualOverride: true,
                },
              });

              existingSourceLines.push(...batchLines);
            }

            const staleSourceLines = existingSourceLines.filter((existing) => {
              /*
               * Historical/revision ownership lines use a
               * null activeChargeKey and are not part of this
               * monthly DRAFT replacement path.
               */
              if (existing.activeChargeKey == null) {
                return false;
              }

              const sourceKey = `${existing.sourceType}:${existing.sourceId}`;

              const desired = desiredChargeKeysBySource.get(sourceKey);

              return !!desired && !desired.has(existing.chargeKey);
            });

            pricingStructureManualOverridesReplaced = staleSourceLines.filter(
              (line) => line.manualOverride,
            ).length;

            for (const idBatch of chunkArray(
              staleSourceLines.map((line) => line.id),
            )) {
              const deleted = await tx.billingInvoiceLine.deleteMany({
                where: {
                  id: {
                    in: idBatch,
                  },
                },
              });

              pricingStructureLinesReplaced += deleted.count;
            }
          }

          const createData = lines.map((line) => ({
            invoiceId: invoice.id,

            sourceType: line.sourceType,

            sourceId: line.sourceId,

            chargeKey: line.chargeKey,

            activeChargeKey: line.chargeKey,

            formType: line.formType,

            formNumber: line.formNumber,

            reportNumber: line.reportNumber,

            clientCode: line.clientCode,

            client: line.client,

            resultSentToClientAt: line.resultSentToClientAt,

            billingReadyAt: line.billingReadyAt,

            testKey: line.testKey,

            testLabel: line.testLabel,

            itemKey: line.itemKey,

            itemLabel: line.itemLabel,

            activeCount: line.activeCount,

            priceBasis: line.priceBasis,

            quantity: line.quantity,

            unitPrice: line.unitPrice,

            amount: line.amount,

            pricingRuleId: line.pricingRuleId,

            pricingIssue: line.pricingIssue,

            sourceSnapshot: line.sourceSnapshot,
          }));

          let createdCount = 0;

          for (const createBatch of chunkArray(createData)) {
            const created = await tx.billingInvoiceLine.createMany({
              data: createBatch,

              /*
               * activeChargeKey is UNIQUE.
               * This is another layer of duplicate
               * billing protection.
               */
              skipDuplicates: true,
            });

            createdCount += created.count;
          }

          /*
           * CLIENT-SPECIFIC PRICING ROLLOUT
           * ---------------------------------------------------
           * Existing DRAFT invoice lines created before the new
           * BillingInvoiceLine.client column may already own the
           * activeChargeKey, so createMany(skipDuplicates) will
           * not recreate them.
           *
           * Backfill the exact report-level client by source so
           * Refresh Pricing can immediately apply the correct
           * client-specific rule to existing open drafts.
           */
          const clientBySource = new Map<
            string,
            {
              sourceType: BillingSourceType;
              sourceId: string;
              client: string;
            }
          >();

          for (const line of lines) {
            if (!line.client) {
              continue;
            }

            const key = `${line.sourceType}:${line.sourceId}`;

            if (!clientBySource.has(key)) {
              clientBySource.set(key, {
                sourceType: line.sourceType,

                sourceId: line.sourceId,

                client: line.client,
              });
            }
          }

          /*
           * IMPORTANT PERFORMANCE FIX
           * ---------------------------------------------------
           * Do NOT issue one UPDATE per source report.
           *
           * Large billing months can have hundreds of sources.
           * The old loop kept an interactive transaction open
           * while running hundreds of sequential UPDATEs, which
           * can exceed Prisma's transaction timeout.
           *
           * Group by sourceType + client and update source IDs
           * in bounded batches instead.
           */
          const clientBackfillGroups = new Map<
            string,
            {
              sourceType: BillingSourceType;
              client: string;
              sourceIds: Set<string>;
            }
          >();

          for (const source of clientBySource.values()) {
            const groupKey = `${source.sourceType}:${source.client}`;

            const current = clientBackfillGroups.get(groupKey) ?? {
              sourceType: source.sourceType,

              client: source.client,

              sourceIds: new Set<string>(),
            };

            current.sourceIds.add(source.sourceId);

            clientBackfillGroups.set(groupKey, current);
          }

          for (const group of clientBackfillGroups.values()) {
            for (const sourceIdBatch of chunkArray(
              Array.from(group.sourceIds),
            )) {
              await tx.billingInvoiceLine.updateMany({
                where: {
                  invoiceId: invoice.id,

                  sourceType: group.sourceType,

                  sourceId: {
                    in: sourceIdBatch,
                  },

                  client: null,
                },

                data: {
                  client: group.client,
                },
              });
            }
          }

          /*
           * Always recalculate totals from persisted lines.
           * Never trust totals supplied by frontend.
           */
          const persistedLineTotals = await tx.billingInvoiceLine.aggregate({
            where: {
              invoiceId: invoice.id,
            },

            _sum: {
              amount: true,
            },
          });

          const subtotal =
            persistedLineTotals._sum.amount ?? new Prisma.Decimal(0);

          const total = subtotal.plus(invoice.adjustmentAmount);

          const updated = await tx.billingInvoice.update({
            where: {
              id: invoice.id,
            },

            data: {
              subtotal,
              total,

              updatedBy: user.userId,
            },
          });

          return {
            invoice: updated,

            skipped: false,

            added: createdCount,

            legacyLinesReplaced,

            legacyManualOverridesReplaced,

            pricingStructureLinesReplaced,

            pricingStructureManualOverridesReplaced,

            releasedClosedInvoiceId,
          };
        },
        {
          /*
           * Prisma interactive transactions default to a short
           * timeout. Large invoice generation legitimately needs
           * more time, even after batching.
           *
           * These values are configurable through environment
           * variables without another code change.
           */
          maxWait: BILLING_GENERATE_TRANSACTION_MAX_WAIT_MS,

          timeout: BILLING_GENERATE_TRANSACTION_TIMEOUT_MS,
        },
      );

      if (!transactionResult.skipped) {
        await this.auditInvoice(user, {
          action: 'INVOICE_DRAFT_CREATED',

          invoiceId: transactionResult.invoice.id,

          clientCode,

          details: `Generated billing draft for ${clientCode} / ${discovery.month}`,

          changes: {
            month: discovery.month,

            linesAdded: transactionResult.added,

            legacyLinesReplaced: transactionResult.legacyLinesReplaced,

            legacyManualOverridesReplaced:
              transactionResult.legacyManualOverridesReplaced,

            pricingStructureLinesReplaced:
              transactionResult.pricingStructureLinesReplaced,

            pricingStructureManualOverridesReplaced:
              transactionResult.pricingStructureManualOverridesReplaced,

            releasedClosedInvoiceId: transactionResult.releasedClosedInvoiceId,
          },
        });
      }

      results.push({
        invoiceId: transactionResult.invoice.id,

        clientCode,

        status: transactionResult.invoice.status,

        skipped: transactionResult.skipped,

        linesAdded: transactionResult.added,

        legacyLinesReplaced: transactionResult.legacyLinesReplaced,

        legacyManualOverridesReplaced:
          transactionResult.legacyManualOverridesReplaced,

        pricingStructureLinesReplaced:
          transactionResult.pricingStructureLinesReplaced,

        pricingStructureManualOverridesReplaced:
          transactionResult.pricingStructureManualOverridesReplaced,

        releasedClosedInvoiceId: transactionResult.releasedClosedInvoiceId,

        subtotal: transactionResult.invoice.subtotal.toFixed(2),

        total: transactionResult.invoice.total.toFixed(2),
      });
    }

    return {
      month: discovery.month,

      invoices: results,

      invoiceCount: results.length,

      readyChargeCount: readyCandidates.length,

      skippedNotReadySources,

      skippedNotReadyCharges,
    };
  }

  /* =======================================================
   REFRESH INVOICE PRICING
======================================================= */
  async refreshInvoicePricing(user: AuthUser, invoiceId: string) {
    /*
     * FRONTDESK may refresh because this only applies
     * existing configured pricing rules.
     *
     * It cannot choose arbitrary prices.
     */
    this.assertReader(user);

    const invoice = await this.prisma.billingInvoice.findUnique({
      where: {
        id: invoiceId,
      },

      include: {
        lines: true,
      },
    });

    if (!invoice) {
      throw new NotFoundException('Invoice not found');
    }

    if (invoice.status !== 'DRAFT') {
      throw new BadRequestException('Only DRAFT invoices can refresh pricing');
    }

    const rules = await this.pricing.getRulesForPeriod(
      [invoice.clientCode],
      invoice.periodStart,
      invoice.periodEnd,
    );

    /*
     * Recover client names for invoice lines created before
     * BillingInvoiceLine.client existed.
     *
     * Micro/COA snapshots often already contain client, but
     * older Chemistry Mix snapshots may not. Prefetch source
     * details once instead of querying once per invoice line.
     */
    const missingReportSourceIds = Array.from(
      new Set(
        invoice.lines
          .filter((line) => line.client == null && line.sourceType === 'REPORT')
          .map((line) => line.sourceId),
      ),
    );

    const missingChemistrySourceIds = Array.from(
      new Set(
        invoice.lines
          .filter(
            (line) =>
              line.client == null && line.sourceType === 'CHEMISTRY_REPORT',
          )
          .map((line) => line.sourceId),
      ),
    );

    const [sourceReports, sourceChemistryReports] = await Promise.all([
      missingReportSourceIds.length
        ? this.prisma.report.findMany({
            where: {
              id: {
                in: missingReportSourceIds,
              },
            },

            include: {
              microMix: true,

              microMixWater: true,

              sterility: true,

              ape: true,
            },
          })
        : Promise.resolve([]),

      missingChemistrySourceIds.length
        ? this.prisma.chemistryReport.findMany({
            where: {
              id: {
                in: missingChemistrySourceIds,
              },
            },

            include: {
              chemistryMix: true,

              coa: true,
            },
          })
        : Promise.resolve([]),
    ]);

    const sourceClientMap = new Map<string, string | null>();

    for (const report of sourceReports) {
      const details =
        report.microMix ??
        report.microMixWater ??
        report.sterility ??
        report.ape ??
        null;

      sourceClientMap.set(
        `REPORT:${report.id}`,
        this.pricing.normalizeClientName(details?.client),
      );
    }

    for (const report of sourceChemistryReports) {
      const details = report.chemistryMix ?? report.coa ?? null;

      sourceClientMap.set(
        `CHEMISTRY_REPORT:${report.id}`,
        this.pricing.normalizeClientName(details?.client),
      );
    }

    let refreshedCount = 0;
    let manualOverrideCount = 0;

    await this.prisma.$transaction(async (tx) => {
      /*
       * Recheck status inside transaction.
       */
      const current = await tx.billingInvoice.findUnique({
        where: {
          id: invoiceId,
        },

        select: {
          status: true,
        },
      });

      if (!current || current.status !== 'DRAFT') {
        throw new BadRequestException('Invoice is no longer editable');
      }

      for (const line of invoice.lines) {
        /*
         * NEVER overwrite manual pricing.
         */
        if (line.manualOverride) {
          manualOverrideCount += 1;
          continue;
        }

        const snapshot =
          line.sourceSnapshot &&
          typeof line.sourceSnapshot === 'object' &&
          !Array.isArray(line.sourceSnapshot)
            ? (line.sourceSnapshot as Record<string, any>)
            : null;

        const resolvedClient =
          line.client ??
          this.pricing.normalizeClientName(snapshot?.client) ??
          sourceClientMap.get(`${line.sourceType}:${line.sourceId}`) ??
          null;

        const resolved = this.pricing.resolveFromRules(rules, {
          clientCode: line.clientCode,

          client: resolvedClient,

          formType: line.formType,

          testKey: line.testKey,

          itemKey: line.itemKey,

          activeCount: line.activeCount,

          at: line.billingReadyAt,
        });

        await tx.billingInvoiceLine.update({
          where: {
            id: line.id,
          },

          data: {
            client: resolvedClient,

            priceBasis: resolved.priceBasis,

            quantity: resolved.quantity,

            unitPrice: resolved.unitPrice,

            amount: resolved.amount,

            pricingRuleId: resolved.pricingRuleId,

            pricingIssue: resolved.pricingIssue,
          },
        });

        refreshedCount += 1;
      }

      await this.recalculateInvoiceTotals(tx, invoiceId);

      await tx.billingInvoice.update({
        where: {
          id: invoiceId,
        },

        data: {
          updatedBy: user.userId,
        },
      });
    });

    await this.auditInvoice(user, {
      action: 'INVOICE_PRICING_REFRESHED',

      invoiceId,

      clientCode: invoice.clientCode,

      details: 'Refreshed invoice pricing from configured pricing rules',

      changes: {
        refreshedCount,
        manualOverrideCount,
      },
    });

    return this.getInvoice(user, invoiceId);
  }

  /* =======================================================
   MANUAL LINE PRICE OVERRIDE
======================================================= */

  async overrideInvoiceLine(
    user: AuthUser,
    invoiceId: string,
    lineId: string,
    dto: UpdateInvoiceLineDto,
  ) {
    this.assertManager(user);

    const reason = String(dto.reason ?? '').trim();

    if (reason.length < 3) {
      throw new BadRequestException('Manual override reason is required');
    }

    const unitPrice = this.parseMoney(dto.unitPrice, 'unitPrice');

    const result = await this.prisma.$transaction(async (tx) => {
      const invoice = await tx.billingInvoice.findUnique({
        where: {
          id: invoiceId,
        },
      });

      if (!invoice) {
        throw new NotFoundException('Invoice not found');
      }

      if (invoice.status !== 'DRAFT') {
        throw new BadRequestException('Only DRAFT invoices can be edited');
      }

      const line = await tx.billingInvoiceLine.findUnique({
        where: {
          id: lineId,
        },
      });

      if (!line || line.invoiceId !== invoiceId) {
        throw new NotFoundException('Invoice line not found');
      }

      const quantity = new Prisma.Decimal(String(line.quantity ?? 1));

      const amount = unitPrice.mul(quantity).toDecimalPlaces(2);

      await tx.billingInvoiceLine.update({
        where: {
          id: lineId,
        },

        data: {
          unitPrice,
          amount,

          pricingRuleId: null,

          pricingIssue: null,

          manualOverride: true,

          manualOverrideReason: reason,

          manualOverrideBy: user.userId,

          manualOverrideAt: new Date(),
        },
      });

      await this.recalculateInvoiceTotals(tx, invoiceId);

      await tx.billingInvoice.update({
        where: {
          id: invoiceId,
        },

        data: {
          updatedBy: user.userId,
        },
      });

      return {
        clientCode: invoice.clientCode,

        amount,
      };
    });

    await this.auditInvoice(user, {
      action: 'INVOICE_LINE_PRICE_OVERRIDDEN',

      invoiceId,

      clientCode: result.clientCode,

      details: `Manual price override for invoice line ${lineId}`,

      changes: {
        lineId,

        unitPrice: unitPrice.toFixed(2),

        amount: result.amount.toFixed(2),

        reason,
      },
    });

    return this.getInvoice(user, invoiceId);
  }

  /* =======================================================
   RESTORE PREVIOUSLY DELETED REPORT INVOICE LINE
======================================================= */

  async restoreDeletedInvoiceLine(
    user: AuthUser,
    invoiceId: string,
    chargeKeyInput: string,
  ) {
    this.assertManager(user);

    const chargeKey = String(chargeKeyInput ?? '').trim();

    if (!chargeKey) {
      throw new BadRequestException('chargeKey is required');
    }

    const invoice = await this.prisma.billingInvoice.findUnique({
      where: {
        id: invoiceId,
      },
    });

    if (!invoice) {
      throw new NotFoundException('Invoice not found');
    }

    if (invoice.status !== 'DRAFT') {
      throw new BadRequestException(
        'Previously deleted lines can only be restored to a DRAFT invoice',
      );
    }

    if (invoice.invoiceKind !== 'REPORT') {
      throw new BadRequestException(
        'Only report invoice lines can be restored with this route',
      );
    }

    /*
     * Require an actual deletion audit for THIS invoice + charge.
     * This prevents the restore endpoint from becoming a generic
     * arbitrary line-insertion endpoint.
     */
    const deletionAudits = await this.prisma.auditTrail.findMany({
      where: {
        action: 'INVOICE_LINE_DELETED',
        entity: 'BILLING_INVOICE',
        entityId: invoiceId,
      },
      select: {
        id: true,
        createdAt: true,
        changes: true,
      },
      orderBy: {
        createdAt: 'desc',
      },
    });

    const deletionAudit = deletionAudits.find((audit) => {
      const changes =
        audit.changes &&
        typeof audit.changes === 'object' &&
        !Array.isArray(audit.changes)
          ? (audit.changes as Record<string, any>)
          : null;

      return String(changes?.chargeKey ?? '').trim() === chargeKey;
    });

    if (!deletionAudit) {
      throw new BadRequestException(
        'This charge was not previously deleted from the selected invoice',
      );
    }

    const periodParts = getZonedParts(
      invoice.periodStart,
      DEFAULT_BILLING_TIME_ZONE,
    );

    const month = `${periodParts.year}-${String(periodParts.month).padStart(
      2,
      '0',
    )}`;

    /*
     * Rebuild the exact charge from the current billing source and
     * configured pricing. This keeps restore aligned with the same
     * candidate logic used by Unbilled / Generate Drafts.
     */
    const discovery = await this.discoverUnbilled(user, {
      month,
      clientCode: invoice.clientCode,
    });

    const candidate = discovery.candidates.find(
      (item) => item.chargeKey === chargeKey,
    );

    if (!candidate) {
      throw new BadRequestException(
        'This charge is no longer available in Unbilled. Refresh Billing and try again.',
      );
    }

    if (
      candidate.pricingIssue ||
      candidate.unitPrice == null ||
      candidate.amount == null
    ) {
      throw new BadRequestException(
        'Resolve the pricing issue before restoring this invoice line',
      );
    }

    try {
      await this.prisma.$transaction(async (tx) => {
        const currentInvoice = await tx.billingInvoice.findUnique({
          where: {
            id: invoiceId,
          },
          select: {
            status: true,
            invoiceKind: true,
          },
        });

        if (
          !currentInvoice ||
          currentInvoice.status !== 'DRAFT' ||
          currentInvoice.invoiceKind !== 'REPORT'
        ) {
          throw new BadRequestException(
            'Invoice is no longer an editable report DRAFT',
          );
        }

        const alreadyActive = await tx.billingInvoiceLine.findFirst({
          where: {
            activeChargeKey: chargeKey,
          },
          select: {
            id: true,
            invoiceId: true,
          },
        });

        if (alreadyActive) {
          throw new BadRequestException(
            'This charge has already been restored or captured on an invoice',
          );
        }

        await tx.billingInvoiceLine.create({
          data: {
            invoiceId,
            sourceType: candidate.sourceType,
            sourceId: candidate.sourceId,
            chargeKey: candidate.chargeKey,
            activeChargeKey: candidate.chargeKey,
            formType: candidate.formType,
            formNumber: candidate.formNumber,
            reportNumber: candidate.reportNumber,
            clientCode: candidate.clientCode,
            client: candidate.client,
            resultSentToClientAt: candidate.resultSentToClientAt,
            billingReadyAt: candidate.billingReadyAt,
            testKey: candidate.testKey,
            testLabel: candidate.testLabel,
            itemKey: candidate.itemKey,
            itemLabel: candidate.itemLabel,
            activeCount: candidate.activeCount,
            priceBasis: candidate.priceBasis,
            quantity: candidate.quantity,
            unitPrice: candidate.unitPrice,
            amount: candidate.amount,
            pricingRuleId: candidate.pricingRuleId,
            pricingIssue: candidate.pricingIssue,
            sourceSnapshot: candidate.sourceSnapshot,
          },
        });

        await this.recalculateInvoiceTotals(tx, invoiceId);

        await tx.billingInvoice.update({
          where: {
            id: invoiceId,
          },
          data: {
            updatedBy: user.userId,
          },
        });
      });
    } catch (error: any) {
      if (error?.code === 'P2002') {
        throw new BadRequestException(
          'This charge has already been restored or captured on an invoice',
        );
      }

      throw error;
    }

    await this.auditInvoice(user, {
      action: 'INVOICE_LINE_RESTORED',
      invoiceId,
      clientCode: invoice.clientCode,
      details:
        `Restored invoice line ${candidate.formNumber} / ` +
        `${candidate.testLabel ?? candidate.testKey}` +
        `${candidate.itemLabel ? ` / ${candidate.itemLabel}` : ''}`,
      changes: {
        chargeKey: candidate.chargeKey,
        sourceType: candidate.sourceType,
        sourceId: candidate.sourceId,
        formType: candidate.formType,
        formNumber: candidate.formNumber,
        reportNumber: candidate.reportNumber,
        testKey: candidate.testKey,
        testLabel: candidate.testLabel,
        itemKey: candidate.itemKey,
        itemLabel: candidate.itemLabel,
        quantity: candidate.quantity,
        unitPrice: candidate.unitPrice.toFixed(2),
        amount: candidate.amount.toFixed(2),
        restoredFromDeletionAuditId: deletionAudit.id,
        restoredFromDeletionAt: deletionAudit.createdAt.toISOString(),
      },
    });

    return this.getInvoice(user, invoiceId);
  }

  /* =======================================================
   ADD PREVIOUS-MONTH PENDING REPORTS TO CURRENT INVOICE
======================================================= */

  async addPreviousMonthPendingSources(
    user: AuthUser,
    invoiceId: string,
    sourceKeysInput: string[],
  ) {
    this.assertManager(user);

    const sourceKeys = Array.from(
      new Set(
        (Array.isArray(sourceKeysInput) ? sourceKeysInput : [])
          .map((value) => String(value ?? '').trim())
          .filter(Boolean),
      ),
    );

    if (sourceKeys.length === 0) {
      throw new BadRequestException('Select at least one previous-month form');
    }

    if (sourceKeys.length > 250) {
      throw new BadRequestException('Too many forms selected at once');
    }

    const invoice = await this.prisma.billingInvoice.findUnique({
      where: { id: invoiceId },
      select: {
        id: true,
        status: true,
        invoiceKind: true,
        clientCode: true,
        periodStart: true,
      },
    });

    if (!invoice) {
      throw new NotFoundException('Invoice not found');
    }

    if (invoice.status !== 'DRAFT' || invoice.invoiceKind !== 'REPORT') {
      throw new BadRequestException(
        'Previous-month pending forms can only be added to a DRAFT report invoice',
      );
    }

    const previousMonth = this.previousMonthKeyFromPeriodStart(
      invoice.periodStart,
    );

    const discovery = await this.discoverUnbilled(user, {
      month: previousMonth,
      clientCode: invoice.clientCode,
    });

    const bySource = new Map<string, BillingCandidate[]>();

    for (const candidate of discovery.candidates) {
      const sourceKey = `${candidate.sourceType}:${candidate.sourceId}`;
      const current = bySource.get(sourceKey) ?? [];
      current.push(candidate);
      bySource.set(sourceKey, current);
    }

    const missingSources = sourceKeys.filter((key) => !bySource.has(key));

    if (missingSources.length > 0) {
      throw new BadRequestException(
        'One or more selected forms are no longer available in last month pending charges. Refresh the invoice and try again.',
      );
    }

    const selectedCandidates = sourceKeys.flatMap(
      (key) => bySource.get(key) ?? [],
    );

    const notReady = selectedCandidates.filter(
      (candidate) =>
        !!candidate.pricingIssue ||
        candidate.unitPrice == null ||
        candidate.amount == null,
    );

    if (notReady.length > 0) {
      throw new BadRequestException(
        'Resolve pricing for every selected previous-month form before adding it to this invoice',
      );
    }

    const chargeKeys = selectedCandidates.map(
      (candidate) => candidate.chargeKey,
    );

    const result = await this.prisma.$transaction(async (tx) => {
      const currentInvoice = await tx.billingInvoice.findUnique({
        where: { id: invoiceId },
        select: {
          status: true,
          invoiceKind: true,
          clientCode: true,
        },
      });

      if (
        !currentInvoice ||
        currentInvoice.status !== 'DRAFT' ||
        currentInvoice.invoiceKind !== 'REPORT'
      ) {
        throw new BadRequestException(
          'Invoice is no longer an editable report DRAFT',
        );
      }

      if (currentInvoice.clientCode !== invoice.clientCode) {
        throw new BadRequestException(
          'Invoice client changed; refresh and try again',
        );
      }

      const activeConflicts = await tx.billingInvoiceLine.findMany({
        where: {
          activeChargeKey: { in: chargeKeys },
        },
        select: {
          activeChargeKey: true,
          invoiceId: true,
          formNumber: true,
        },
      });

      if (activeConflicts.length > 0) {
        throw new BadRequestException(
          'One or more selected charges were already added to an invoice. Refresh and try again.',
        );
      }

      const createData = selectedCandidates.map((candidate) => ({
        invoiceId,
        sourceType: candidate.sourceType,
        sourceId: candidate.sourceId,
        chargeKey: candidate.chargeKey,
        activeChargeKey: candidate.chargeKey,
        formType: candidate.formType,
        formNumber: candidate.formNumber,
        reportNumber: candidate.reportNumber,
        clientCode: candidate.clientCode,
        client: candidate.client,
        resultSentToClientAt: candidate.resultSentToClientAt,
        billingReadyAt: candidate.billingReadyAt,
        testKey: candidate.testKey,
        testLabel: candidate.testLabel,
        itemKey: candidate.itemKey,
        itemLabel: candidate.itemLabel,
        activeCount: candidate.activeCount,
        priceBasis: candidate.priceBasis,
        quantity: candidate.quantity,
        unitPrice: candidate.unitPrice,
        amount: candidate.amount,
        pricingRuleId: candidate.pricingRuleId,
        pricingIssue: candidate.pricingIssue,
        sourceSnapshot: candidate.sourceSnapshot,
      }));

      let createdCount = 0;

      for (const batch of chunkArray(createData)) {
        const created = await tx.billingInvoiceLine.createMany({
          data: batch,
          skipDuplicates: true,
        });
        createdCount += created.count;
      }

      if (createdCount !== createData.length) {
        throw new BadRequestException(
          'Some selected charges were captured concurrently. Refresh and try again.',
        );
      }

      await this.recalculateInvoiceTotals(tx, invoiceId);

      await tx.billingInvoice.update({
        where: { id: invoiceId },
        data: { updatedBy: user.userId },
      });

      const amount = selectedCandidates.reduce(
        (sum, candidate) => sum.plus(candidate.amount!),
        new Prisma.Decimal(0),
      );

      return {
        createdCount,
        formCount: sourceKeys.length,
        amount: amount.toDecimalPlaces(2),
      };
    });

    await this.auditInvoice(user, {
      action: 'PREVIOUS_MONTH_PENDING_ADDED',
      invoiceId,
      clientCode: invoice.clientCode,
      details: `Added ${result.formCount} previous-month pending form(s) from ${previousMonth}`,
      changes: {
        previousMonth,
        sourceKeys,
        chargeKeys,
        formCount: result.formCount,
        chargeCount: result.createdCount,
        amount: result.amount.toFixed(2),
      },
    });

    return this.getInvoice(user, invoiceId);
  }

  /* =======================================================
   ADD MANUAL PREVIOUS-MONTH PENDING CHARGE
======================================================= */

  async addPreviousMonthManualCharge(
    user: AuthUser,
    invoiceId: string,
    dto: {
      description?: string;
      amount?: string | number;
      charges?: Array<{
        description: string;
        amount: string | number;
      }>;
    },
  ) {
    this.assertManager(user);

    const rawCharges =
      Array.isArray(dto?.charges) && dto.charges.length > 0
        ? dto.charges
        : [
            {
              description: dto?.description ?? '',
              amount: dto?.amount ?? '',
            },
          ];

    if (rawCharges.length > 50) {
      throw new BadRequestException(
        'A maximum of 50 manual previous-month charges can be added at once',
      );
    }

    const charges = rawCharges.map((charge, index) => {
      const description = this.normalizeManualDescription(charge?.description);
      const amount = this.parseMoney(
        charge?.amount,
        `charges[${index}].amount`,
      );

      if (amount.lte(0)) {
        throw new BadRequestException(
          `charges[${index}].amount must be greater than 0`,
        );
      }

      return {
        description,
        amount,
        storedDescription: `${PREVIOUS_MONTH_MANUAL_PREFIX}${description}`,
      };
    });

    const result = await this.prisma.$transaction(async (tx) => {
      const invoice = await tx.billingInvoice.findUnique({
        where: { id: invoiceId },
      });

      if (!invoice) {
        throw new NotFoundException('Invoice not found');
      }

      if (invoice.invoiceKind !== 'REPORT' || invoice.status !== 'DRAFT') {
        throw new BadRequestException(
          'Manual previous-month charges can only be added to a DRAFT report invoice',
        );
      }

      const createdLineIds: string[] = [];

      for (const charge of charges) {
        const line = await tx.billingManualInvoiceLine.create({
          data: {
            invoiceId,
            description: charge.storedDescription,
            quantity: 1,
            unitPrice: charge.amount,
            amount: charge.amount,
            createdBy: user.userId,
            updatedBy: user.userId,
          },
        });
        createdLineIds.push(line.id);
      }

      await this.recalculateInvoiceTotals(tx, invoiceId);

      await tx.billingInvoice.update({
        where: { id: invoiceId },
        data: { updatedBy: user.userId },
      });

      return {
        createdLineIds,
        clientCode: invoice.clientCode,
        previousMonth: this.previousMonthKeyFromPeriodStart(
          invoice.periodStart,
        ),
      };
    });

    await this.auditInvoice(user, {
      action: 'PREVIOUS_MONTH_MANUAL_CHARGE_ADDED',
      invoiceId,
      clientCode: result.clientCode,
      details:
        charges.length === 1
          ? `Added manual previous-month charge: ${charges[0].description}`
          : `Added ${charges.length} manual previous-month charges`,
      changes: {
        previousMonth: result.previousMonth,
        charges: result.createdLineIds.map((manualLineId, index) => ({
          manualLineId,
          description: charges[index].description,
          amount: charges[index].amount.toFixed(2),
        })),
      },
    });

    return this.getInvoice(user, invoiceId);
  }

  /* =======================================================
   ADD CUSTOM CHARGES TO REPORT INVOICE
======================================================= */

  async addCustomCharges(
    user: AuthUser,
    invoiceId: string,
    dto: {
      description?: string;
      amount?: string | number;
      charges?: Array<{
        description: string;
        amount: string | number;
      }>;
    },
  ) {
    this.assertManager(user);

    const rawCharges =
      Array.isArray(dto?.charges) && dto.charges.length > 0
        ? dto.charges
        : [
            {
              description: dto?.description ?? '',
              amount: dto?.amount ?? '',
            },
          ];

    if (rawCharges.length > 50) {
      throw new BadRequestException(
        'A maximum of 50 custom charges can be added at once',
      );
    }

    const charges = rawCharges.map((charge, index) => {
      const description = this.normalizeManualDescription(charge?.description);
      const amount = this.parseMoney(
        charge?.amount,
        `charges[${index}].amount`,
      );

      if (amount.lte(0)) {
        throw new BadRequestException(
          `charges[${index}].amount must be greater than 0`,
        );
      }

      return {
        description,
        amount,
        storedDescription: `${CUSTOM_CHARGE_PREFIX}${description}`,
      };
    });

    const result = await this.prisma.$transaction(async (tx) => {
      const invoice = await tx.billingInvoice.findUnique({
        where: { id: invoiceId },
      });

      if (!invoice) {
        throw new NotFoundException('Invoice not found');
      }

      if (invoice.invoiceKind !== 'REPORT' || invoice.status !== 'DRAFT') {
        throw new BadRequestException(
          'Custom charges can only be added to a DRAFT report invoice',
        );
      }

      const createdLineIds: string[] = [];

      for (const charge of charges) {
        const line = await tx.billingManualInvoiceLine.create({
          data: {
            invoiceId,
            description: charge.storedDescription,
            quantity: 1,
            unitPrice: charge.amount,
            amount: charge.amount,
            createdBy: user.userId,
            updatedBy: user.userId,
          },
        });
        createdLineIds.push(line.id);
      }

      await this.recalculateInvoiceTotals(tx, invoiceId);

      await tx.billingInvoice.update({
        where: { id: invoiceId },
        data: { updatedBy: user.userId },
      });

      return {
        createdLineIds,
        clientCode: invoice.clientCode,
      };
    });

    await this.auditInvoice(user, {
      action: 'CUSTOM_CHARGE_ADDED',
      invoiceId,
      clientCode: result.clientCode,
      details:
        charges.length === 1
          ? `Added custom charge: ${charges[0].description}`
          : `Added ${charges.length} custom charges`,
      changes: {
        charges: result.createdLineIds.map((manualLineId, index) => ({
          manualLineId,
          description: charges[index].description,
          amount: charges[index].amount.toFixed(2),
        })),
      },
    });

    return this.getInvoice(user, invoiceId);
  }

  /* =======================================================
   MOVE REPORT INVOICE LINES BETWEEN DRAFT INVOICES
======================================================= */

  async moveInvoiceLines(
    user: AuthUser,
    sourceInvoiceId: string,
    targetInvoiceIdInput: string,
    lineIdsInput: string[],
  ) {
    this.assertManager(user);

    const targetInvoiceId = String(targetInvoiceIdInput ?? '').trim();

    const lineIds = Array.from(
      new Set(
        (Array.isArray(lineIdsInput) ? lineIdsInput : [])
          .map((value) => String(value ?? '').trim())
          .filter(Boolean),
      ),
    );

    if (!targetInvoiceId) {
      throw new BadRequestException('targetInvoiceId is required');
    }

    if (sourceInvoiceId === targetInvoiceId) {
      throw new BadRequestException(
        'Source and target invoice must be different',
      );
    }

    if (lineIds.length === 0) {
      throw new BadRequestException('Select at least one invoice line to move');
    }

    const now = new Date();

    const result = await this.prisma.$transaction(async (tx) => {
      const [sourceInvoice, targetInvoice] = await Promise.all([
        tx.billingInvoice.findUnique({
          where: {
            id: sourceInvoiceId,
          },
          select: {
            id: true,
            invoiceNumber: true,
            invoiceKind: true,
            clientCode: true,
            periodStart: true,
            periodEnd: true,
            status: true,
            adjustmentAmount: true,
          },
        }),

        tx.billingInvoice.findUnique({
          where: {
            id: targetInvoiceId,
          },
          select: {
            id: true,
            invoiceNumber: true,
            invoiceKind: true,
            clientCode: true,
            periodStart: true,
            periodEnd: true,
            status: true,
            adjustmentAmount: true,
          },
        }),
      ]);

      if (!sourceInvoice) {
        throw new NotFoundException('Source invoice not found');
      }

      if (!targetInvoice) {
        throw new NotFoundException('Target invoice not found');
      }

      if (
        sourceInvoice.status !== 'DRAFT' ||
        targetInvoice.status !== 'DRAFT'
      ) {
        throw new BadRequestException(
          'Invoice lines can only be moved between DRAFT invoices. Reopen a CONFIRMED invoice first.',
        );
      }

      if (
        sourceInvoice.invoiceKind !== 'REPORT' ||
        targetInvoice.invoiceKind !== 'REPORT'
      ) {
        throw new BadRequestException(
          'Invoice lines can only be moved between REPORT invoices',
        );
      }

      if (sourceInvoice.clientCode !== targetInvoice.clientCode) {
        throw new BadRequestException(
          'Invoice lines can only be moved between invoices for the same client',
        );
      }

      if (
        sourceInvoice.periodStart.getTime() !==
          targetInvoice.periodStart.getTime() ||
        sourceInvoice.periodEnd.getTime() !== targetInvoice.periodEnd.getTime()
      ) {
        throw new BadRequestException(
          'Invoice lines can only be moved between invoices for the same billing period',
        );
      }

      const selectedLines = await tx.billingInvoiceLine.findMany({
        where: {
          invoiceId: sourceInvoiceId,
          id: {
            in: lineIds,
          },
        },
      });

      if (selectedLines.length !== lineIds.length) {
        throw new BadRequestException(
          'One or more selected lines no longer belong to the source invoice. Refresh and try again.',
        );
      }

      const selectedChargeKeys = selectedLines.map((line) => line.chargeKey);

      const targetDuplicate = await tx.billingInvoiceLine.findFirst({
        where: {
          invoiceId: targetInvoiceId,
          chargeKey: {
            in: selectedChargeKeys,
          },
        },
        select: {
          id: true,
          chargeKey: true,
          formNumber: true,
        },
      });

      if (targetDuplicate) {
        throw new BadRequestException(
          `Target invoice already contains charge ${targetDuplicate.formNumber} / ${targetDuplicate.chargeKey}`,
        );
      }

      /*
       * Additional charges belong to a report/source rather than to an
       * individual pricing line. Move those charges only when EVERY line
       * for that source is being moved, so a partial move never separates
       * an additional charge from the report that still remains behind.
       */
      const selectedIdSet = new Set(selectedLines.map((line) => line.id));

      const sourcePairs = Array.from(
        new Map(
          selectedLines.map((line) => [
            `${line.sourceType}:${line.sourceId}`,
            {
              sourceType: line.sourceType,
              sourceId: line.sourceId,
            },
          ]),
        ).values(),
      );

      const allLinesForSelectedSources =
        sourcePairs.length > 0
          ? await tx.billingInvoiceLine.findMany({
              where: {
                invoiceId: sourceInvoiceId,
                OR: sourcePairs.map((source) => ({
                  sourceType: source.sourceType,
                  sourceId: source.sourceId,
                })),
              },
              select: {
                id: true,
                sourceType: true,
                sourceId: true,
              },
            })
          : [];

      const lineIdsBySource = new Map<string, string[]>();

      for (const line of allLinesForSelectedSources) {
        const key = `${line.sourceType}:${line.sourceId}`;
        const current = lineIdsBySource.get(key) ?? [];
        current.push(line.id);
        lineIdsBySource.set(key, current);
      }

      const fullyMovedSources = sourcePairs.filter((source) => {
        const key = `${source.sourceType}:${source.sourceId}`;
        const sourceLineIds = lineIdsBySource.get(key) ?? [];

        return (
          sourceLineIds.length > 0 &&
          sourceLineIds.every((id) => selectedIdSet.has(id))
        );
      });

      let movedLineCount = 0;

      for (const lineIdBatch of chunkArray(lineIds)) {
        const moved = await tx.billingInvoiceLine.updateMany({
          where: {
            invoiceId: sourceInvoiceId,
            id: {
              in: lineIdBatch,
            },
          },
          data: {
            invoiceId: targetInvoiceId,
          },
        });

        movedLineCount += moved.count;
      }

      if (movedLineCount !== lineIds.length) {
        throw new BadRequestException(
          'Not all selected invoice lines could be moved. Refresh and try again.',
        );
      }

      let movedExtraChargeCount = 0;

      if (fullyMovedSources.length > 0) {
        const movedCharges = await tx.billingInvoiceExtraCharge.updateMany({
          where: {
            invoiceId: sourceInvoiceId,
            OR: fullyMovedSources.map((source) => ({
              sourceType: source.sourceType,
              sourceId: source.sourceId,
            })),
          },
          data: {
            invoiceId: targetInvoiceId,
            updatedBy: user.userId,
          },
        });

        movedExtraChargeCount = movedCharges.count;
      }

      const [remainingLineCount, remainingExtraChargeCount, manualLineCount] =
        await Promise.all([
          tx.billingInvoiceLine.count({
            where: {
              invoiceId: sourceInvoiceId,
            },
          }),
          tx.billingInvoiceExtraCharge.count({
            where: {
              invoiceId: sourceInvoiceId,
            },
          }),
          tx.billingManualInvoiceLine.count({
            where: {
              invoiceId: sourceInvoiceId,
            },
          }),
        ]);

      const sourceBecameEmpty =
        remainingLineCount === 0 &&
        remainingExtraChargeCount === 0 &&
        manualLineCount === 0;

      let transferredAdjustment = new Prisma.Decimal(0);

      if (sourceBecameEmpty && !sourceInvoice.adjustmentAmount.eq(0)) {
        transferredAdjustment = sourceInvoice.adjustmentAmount;

        await tx.billingInvoice.update({
          where: {
            id: targetInvoiceId,
          },
          data: {
            adjustmentAmount: targetInvoice.adjustmentAmount.plus(
              sourceInvoice.adjustmentAmount,
            ),
            updatedBy: user.userId,
          },
        });

        await tx.billingInvoice.update({
          where: {
            id: sourceInvoiceId,
          },
          data: {
            adjustmentAmount: new Prisma.Decimal(0),
            updatedBy: user.userId,
          },
        });
      }

      await this.recalculateInvoiceTotals(tx, targetInvoiceId);
      await this.recalculateInvoiceTotals(tx, sourceInvoiceId);

      await tx.billingInvoice.update({
        where: {
          id: targetInvoiceId,
        },
        data: {
          updatedBy: user.userId,
        },
      });

      let sourceClosed = false;

      if (sourceBecameEmpty) {
        const targetLabel =
          targetInvoice.invoiceNumber ?? `draft ${targetInvoice.id}`;

        await tx.billingInvoice.update({
          where: {
            id: sourceInvoiceId,
          },
          data: {
            status: 'VOID',
            activeKey: null,
            voidReason: `Merged into ${targetLabel}`,
            voidedAt: now,
            voidedBy: user.userId,
            updatedBy: user.userId,
          },
        });

        sourceClosed = true;
      } else {
        await tx.billingInvoice.update({
          where: {
            id: sourceInvoiceId,
          },
          data: {
            updatedBy: user.userId,
          },
        });
      }

      return {
        clientCode: sourceInvoice.clientCode,
        sourceInvoiceNumber: sourceInvoice.invoiceNumber,
        targetInvoiceNumber: targetInvoice.invoiceNumber,
        movedLineIds: selectedLines.map((line) => line.id),
        movedChargeKeys: selectedLines.map((line) => line.chargeKey),
        movedForms: Array.from(
          new Set(selectedLines.map((line) => line.formNumber)),
        ),
        movedLineCount,
        movedExtraChargeCount,
        sourceClosed,
        transferredAdjustment: transferredAdjustment.toFixed(2),
      };
    });

    await this.auditInvoice(user, {
      action: 'INVOICE_LINES_MOVED_OUT',
      invoiceId: sourceInvoiceId,
      clientCode: result.clientCode,
      details:
        `Moved ${result.movedLineCount} invoice line(s) to ` +
        `${result.targetInvoiceNumber ?? targetInvoiceId}`,
      changes: {
        targetInvoiceId,
        targetInvoiceNumber: result.targetInvoiceNumber,
        movedLineIds: result.movedLineIds,
        movedChargeKeys: result.movedChargeKeys,
        movedForms: result.movedForms,
        movedLineCount: result.movedLineCount,
        movedExtraChargeCount: result.movedExtraChargeCount,
        transferredAdjustment: result.transferredAdjustment,
        sourceClosed: result.sourceClosed,
      },
    });

    await this.auditInvoice(user, {
      action: 'INVOICE_LINES_MOVED_IN',
      invoiceId: targetInvoiceId,
      clientCode: result.clientCode,
      details:
        `Received ${result.movedLineCount} invoice line(s) from ` +
        `${result.sourceInvoiceNumber ?? sourceInvoiceId}`,
      changes: {
        sourceInvoiceId,
        sourceInvoiceNumber: result.sourceInvoiceNumber,
        movedLineIds: result.movedLineIds,
        movedChargeKeys: result.movedChargeKeys,
        movedForms: result.movedForms,
        movedLineCount: result.movedLineCount,
        movedExtraChargeCount: result.movedExtraChargeCount,
        transferredAdjustment: result.transferredAdjustment,
      },
    });

    if (result.sourceClosed) {
      await this.auditInvoice(user, {
        action: 'INVOICE_MERGED_AND_VOIDED',
        invoiceId: sourceInvoiceId,
        clientCode: result.clientCode,
        details:
          `${result.sourceInvoiceNumber ?? sourceInvoiceId} was emptied and ` +
          `voided after its charges were merged into ` +
          `${result.targetInvoiceNumber ?? targetInvoiceId}`,
        changes: {
          targetInvoiceId,
          targetInvoiceNumber: result.targetInvoiceNumber,
          movedLineCount: result.movedLineCount,
          movedExtraChargeCount: result.movedExtraChargeCount,
          transferredAdjustment: result.transferredAdjustment,
        },
      });
    }

    const [sourceInvoice, targetInvoice] = await Promise.all([
      this.getInvoice(user, sourceInvoiceId),
      this.getInvoice(user, targetInvoiceId),
    ]);

    return {
      sourceInvoice,
      targetInvoice,
      movedLineCount: result.movedLineCount,
      movedExtraChargeCount: result.movedExtraChargeCount,
      transferredAdjustment: result.transferredAdjustment,
      sourceClosed: result.sourceClosed,
    };
  }

  /* =======================================================
   DELETE REPORT INVOICE LINE
======================================================= */

  async deleteInvoiceLine(user: AuthUser, invoiceId: string, lineId: string) {
    this.assertManager(user);

    const result = await this.prisma.$transaction(async (tx) => {
      const invoice = await tx.billingInvoice.findUnique({
        where: {
          id: invoiceId,
        },
      });

      if (!invoice) {
        throw new NotFoundException('Invoice not found');
      }

      if (invoice.status !== 'DRAFT') {
        throw new BadRequestException(
          'Only DRAFT invoice lines can be deleted',
        );
      }

      if (invoice.invoiceKind !== 'REPORT') {
        throw new BadRequestException(
          'This route only deletes report invoice lines',
        );
      }

      const existing = await tx.billingInvoiceLine.findFirst({
        where: {
          id: lineId,
          invoiceId,
        },
      });

      if (!existing) {
        throw new NotFoundException('Invoice line not found');
      }

      await tx.billingInvoiceLine.delete({
        where: {
          id: lineId,
        },
      });

      await this.recalculateInvoiceTotals(tx, invoiceId);

      await tx.billingInvoice.update({
        where: {
          id: invoiceId,
        },
        data: {
          updatedBy: user.userId,
        },
      });

      return {
        existing,
        clientCode: invoice.clientCode,
      };
    });

    await this.auditInvoice(user, {
      action: 'INVOICE_LINE_DELETED',
      invoiceId,
      clientCode: result.clientCode,
      details:
        `Deleted invoice line ${result.existing.formNumber} / ` +
        `${result.existing.testLabel ?? result.existing.testKey}` +
        `${result.existing.itemLabel ? ` / ${result.existing.itemLabel}` : ''}`,
      changes: {
        lineId: result.existing.id,
        sourceType: result.existing.sourceType,
        sourceId: result.existing.sourceId,
        chargeKey: result.existing.chargeKey,
        activeChargeKey: result.existing.activeChargeKey,
        formType: result.existing.formType,
        formNumber: result.existing.formNumber,
        reportNumber: result.existing.reportNumber,
        testKey: result.existing.testKey,
        testLabel: result.existing.testLabel,
        itemKey: result.existing.itemKey,
        itemLabel: result.existing.itemLabel,
        quantity: result.existing.quantity,
        unitPrice: result.existing.unitPrice?.toFixed(2) ?? null,
        amount: result.existing.amount?.toFixed(2) ?? null,
        manualOverride: result.existing.manualOverride,
        releasedToUnbilled: result.existing.activeChargeKey != null,
      },
    });

    return this.getInvoice(user, invoiceId);
  }

  /* =======================================================
   UPDATE DRAFT
======================================================= */

  async updateInvoiceDraft(
    user: AuthUser,
    invoiceId: string,
    dto: UpdateInvoiceDraftDto,
  ) {
    this.assertManager(user);

    const adjustmentAmount =
      dto.adjustmentAmount !== undefined
        ? this.parseMoney(dto.adjustmentAmount, 'adjustmentAmount', {
            allowNegative: true,
          })
        : undefined;

    const result = await this.prisma.$transaction(async (tx) => {
      const invoice = await tx.billingInvoice.findUnique({
        where: {
          id: invoiceId,
        },
      });

      if (!invoice) {
        throw new NotFoundException('Invoice not found');
      }

      if (invoice.status !== 'DRAFT') {
        throw new BadRequestException('Only DRAFT invoices can be edited');
      }

      await tx.billingInvoice.update({
        where: {
          id: invoiceId,
        },

        data: {
          ...(adjustmentAmount !== undefined
            ? {
                adjustmentAmount,
              }
            : {}),

          ...(dto.notes !== undefined
            ? {
                notes: dto.notes?.trim() || null,
              }
            : {}),

          updatedBy: user.userId,
        },
      });

      await this.recalculateInvoiceTotals(tx, invoiceId);

      return {
        clientCode: invoice.clientCode,
      };
    });

    await this.auditInvoice(user, {
      action: 'INVOICE_DRAFT_UPDATED',

      invoiceId,

      clientCode: result.clientCode,

      details: 'Updated invoice draft',

      changes: {
        ...(adjustmentAmount !== undefined
          ? {
              adjustmentAmount: adjustmentAmount.toFixed(2),
            }
          : {}),

        ...(dto.notes !== undefined
          ? {
              notes: dto.notes?.trim() || null,
            }
          : {}),
      },
    });

    return this.getInvoice(user, invoiceId);
  }

  /* =======================================================
     MANUAL INVOICES
  ======================================================= */

  async createManualInvoice(
    user: AuthUser,
    dto: {
      clientCode: string;
      notes?: string;
    },
  ) {
    this.assertManager(user);

    const clientCode = String(dto?.clientCode ?? '')
      .trim()
      .toUpperCase();

    if (!clientCode) {
      throw new BadRequestException('clientCode is required');
    }

    const client = await this.prisma.clientDetails.findUnique({
      where: {
        clientCode,
      },
    });

    if (!client) {
      throw new NotFoundException(`Client details not found for ${clientCode}`);
    }

    if (!client.active) {
      throw new BadRequestException(
        'Cannot create an invoice for an inactive client',
      );
    }

    /*
     * Manual invoices are intentionally independent from
     * automatic report billing eligibility.
     *
     * billingEnabled / billingStartAt only control automatic
     * LIMS report discovery.
     */
    const range = getMonthRange(undefined, DEFAULT_BILLING_TIME_ZONE);

    const invoice = await this.prisma.billingInvoice.create({
      data: {
        invoiceKind: 'MANUAL',

        clientCode,

        activeKey: null,

        periodStart: range.periodStart,

        periodEnd: range.periodEnd,

        status: 'DRAFT',

        currency: 'USD',

        subtotal: new Prisma.Decimal(0),

        adjustmentAmount: new Prisma.Decimal(0),

        total: new Prisma.Decimal(0),

        clientName: client.name ?? null,

        clientLegalName: client.legalName ?? null,

        billingContactName: client.billingContactName ?? null,

        billingEmail: client.billingEmail ?? null,

        billingPhone: client.billingPhone ?? null,

        billingAddressLine1: client.billingAddressLine1 ?? null,

        billingAddressLine2: client.billingAddressLine2 ?? null,

        billingCity: client.billingCity ?? null,

        billingState: client.billingState ?? null,

        billingPostalCode: client.billingPostalCode ?? null,

        billingCountry: client.billingCountry ?? null,

        paymentTerms: client.paymentTerms ?? null,

        notes: dto?.notes?.trim() || null,

        createdBy: user.userId,

        updatedBy: user.userId,
      },
    });

    await this.auditInvoice(user, {
      action: 'MANUAL_INVOICE_CREATED',

      invoiceId: invoice.id,

      clientCode: invoice.clientCode,

      details: `Created manual invoice draft for ${invoice.clientCode}`,

      changes: {
        invoiceKind: 'MANUAL',
      },
    });

    return this.getInvoice(user, invoice.id);
  }

  private parseManualQuantity(value: unknown) {
    const quantity = Number(String(value ?? '').trim());

    if (!Number.isInteger(quantity) || quantity < 1 || quantity > 100000) {
      throw new BadRequestException(
        'quantity must be a whole number between 1 and 100000',
      );
    }

    return quantity;
  }

  private normalizeManualDescription(value: unknown) {
    const description = String(value ?? '')
      .trim()
      .replace(/\s+/g, ' ');

    if (description.length < 2 || description.length > 500) {
      throw new BadRequestException(
        'Description must be between 2 and 500 characters',
      );
    }

    return description;
  }

  async addManualInvoiceLine(
    user: AuthUser,
    invoiceId: string,
    dto: {
      description: string;
      quantity: number | string;
      unitPrice: number | string;
    },
  ) {
    this.assertManager(user);

    const description = this.normalizeManualDescription(dto?.description);

    const quantity = this.parseManualQuantity(dto?.quantity);

    const unitPrice = this.parseMoney(dto?.unitPrice, 'unitPrice');

    if (unitPrice.lte(0)) {
      throw new BadRequestException('unitPrice must be greater than 0');
    }

    const amount = unitPrice
      .mul(new Prisma.Decimal(quantity))
      .toDecimalPlaces(2);

    const result = await this.prisma.$transaction(async (tx) => {
      const invoice = await tx.billingInvoice.findUnique({
        where: {
          id: invoiceId,
        },
      });

      if (!invoice) {
        throw new NotFoundException('Invoice not found');
      }

      if (invoice.invoiceKind !== 'MANUAL') {
        throw new BadRequestException(
          'Items can only be added to a MANUAL invoice',
        );
      }

      if (invoice.status !== 'DRAFT') {
        throw new BadRequestException(
          'Manual invoice items can only be changed while the invoice is DRAFT',
        );
      }

      const line = await tx.billingManualInvoiceLine.create({
        data: {
          invoiceId: invoice.id,

          description,

          quantity,

          unitPrice,

          amount,

          createdBy: user.userId,

          updatedBy: user.userId,
        },
      });

      await this.recalculateInvoiceTotals(tx, invoice.id);

      return {
        line,
        clientCode: invoice.clientCode,
      };
    });

    await this.auditInvoice(user, {
      action: 'MANUAL_INVOICE_LINE_ADDED',

      invoiceId,

      clientCode: result.clientCode,

      details: `Added manual invoice item: ${description}`,

      changes: {
        manualLineId: result.line.id,

        description,

        quantity,

        unitPrice: unitPrice.toFixed(2),

        amount: amount.toFixed(2),
      },
    });

    return this.getInvoice(user, invoiceId);
  }

  async updateManualInvoiceLine(
    user: AuthUser,
    invoiceId: string,
    lineId: string,
    dto: {
      description?: string;
      quantity?: number | string;
      unitPrice?: number | string;
    },
  ) {
    this.assertManager(user);

    const result = await this.prisma.$transaction(async (tx) => {
      const invoice = await tx.billingInvoice.findUnique({
        where: { id: invoiceId },
      });

      if (!invoice) {
        throw new NotFoundException('Invoice not found');
      }

      if (
        invoice.invoiceKind !== 'MANUAL' &&
        invoice.invoiceKind !== 'REPORT'
      ) {
        throw new BadRequestException(
          'Invoice items cannot be changed on this invoice type',
        );
      }

      if (invoice.status !== 'DRAFT') {
        throw new BadRequestException(
          'Manual invoice items can only be changed while the invoice is DRAFT',
        );
      }

      const existing = await tx.billingManualInvoiceLine.findFirst({
        where: { id: lineId, invoiceId },
      });

      if (!existing) {
        throw new NotFoundException('Manual invoice item not found');
      }

      const storedDescription = String(existing.description ?? '');
      if (
        /^Previous Month Pending:\s*(?:Outstanding Invoice \[|Previous Month Outstanding Balance|Interest on outstanding )/i.test(
          storedDescription,
        )
      ) {
        throw new BadRequestException(
          'Remove and re-add the outstanding balance to change interest',
        );
      }
      const isPreviousMonthReportLine =
        invoice.invoiceKind === 'REPORT' &&
        storedDescription.startsWith(PREVIOUS_MONTH_MANUAL_PREFIX);
      const isCustomReportLine =
        invoice.invoiceKind === 'REPORT' &&
        storedDescription.startsWith(CUSTOM_CHARGE_PREFIX);

      if (
        invoice.invoiceKind === 'REPORT' &&
        !isPreviousMonthReportLine &&
        !isCustomReportLine
      ) {
        throw new BadRequestException(
          'Only previous-month manual charges or custom charges can be changed on a report invoice',
        );
      }

      const visibleExistingDescription = isPreviousMonthReportLine
        ? storedDescription.slice(PREVIOUS_MONTH_MANUAL_PREFIX.length).trim()
        : isCustomReportLine
          ? storedDescription.slice(CUSTOM_CHARGE_PREFIX.length).trim()
          : existing.description;

      const visibleDescription =
        dto?.description !== undefined
          ? this.normalizeManualDescription(dto.description)
          : visibleExistingDescription;

      const description = isPreviousMonthReportLine
        ? `${PREVIOUS_MONTH_MANUAL_PREFIX}${visibleDescription}`
        : isCustomReportLine
          ? `${CUSTOM_CHARGE_PREFIX}${visibleDescription}`
          : visibleDescription;

      const quantity =
        isPreviousMonthReportLine || isCustomReportLine
          ? 1
          : dto?.quantity !== undefined
            ? this.parseManualQuantity(dto.quantity)
            : existing.quantity;

      const unitPrice =
        dto?.unitPrice !== undefined
          ? this.parseMoney(dto.unitPrice, 'unitPrice')
          : existing.unitPrice;

      if (unitPrice.lte(0)) {
        throw new BadRequestException('unitPrice must be greater than 0');
      }

      const amount = unitPrice
        .mul(new Prisma.Decimal(quantity))
        .toDecimalPlaces(2);

      const updated = await tx.billingManualInvoiceLine.update({
        where: { id: lineId },
        data: {
          description,
          quantity,
          unitPrice,
          amount,
          updatedBy: user.userId,
        },
      });

      await this.recalculateInvoiceTotals(tx, invoice.id);

      return {
        existing,
        updated,
        clientCode: invoice.clientCode,
        isPreviousMonthReportLine,
        isCustomReportLine,
        visibleDescription,
      };
    });

    await this.auditInvoice(user, {
      action: result.isPreviousMonthReportLine
        ? 'PREVIOUS_MONTH_MANUAL_CHARGE_UPDATED'
        : result.isCustomReportLine
          ? 'CUSTOM_CHARGE_UPDATED'
          : 'MANUAL_INVOICE_LINE_UPDATED',
      invoiceId,
      clientCode: result.clientCode,
      details: result.isPreviousMonthReportLine
        ? `Updated manual previous-month charge: ${result.visibleDescription}`
        : result.isCustomReportLine
          ? `Updated custom charge: ${result.visibleDescription}`
          : `Updated manual invoice item ${lineId}`,
      changes: {
        manualLineId: lineId,
        before: {
          description: result.existing.description,
          quantity: result.existing.quantity,
          unitPrice: result.existing.unitPrice.toFixed(2),
          amount: result.existing.amount.toFixed(2),
        },
        after: {
          description: result.updated.description,
          quantity: result.updated.quantity,
          unitPrice: result.updated.unitPrice.toFixed(2),
          amount: result.updated.amount.toFixed(2),
        },
      },
    });

    return this.getInvoice(user, invoiceId);
  }

  async deleteManualInvoiceLine(
    user: AuthUser,
    invoiceId: string,
    lineId: string,
  ) {
    this.assertManager(user);

    const result = await this.prisma.$transaction(async (tx) => {
      const invoice = await tx.billingInvoice.findUnique({
        where: {
          id: invoiceId,
        },
      });

      if (!invoice) {
        throw new NotFoundException('Invoice not found');
      }

      if (
        invoice.invoiceKind !== 'MANUAL' &&
        invoice.invoiceKind !== 'REPORT'
      ) {
        throw new BadRequestException(
          'Invoice items cannot be changed on this invoice type',
        );
      }

      if (invoice.status !== 'DRAFT') {
        throw new BadRequestException(
          'Manual invoice items can only be changed while the invoice is DRAFT',
        );
      }

      const existing = await tx.billingManualInvoiceLine.findFirst({
        where: {
          id: lineId,

          invoiceId,
        },
      });

      if (!existing) {
        throw new NotFoundException('Manual invoice item not found');
      }

      if (invoice.invoiceKind === 'REPORT') {
        const storedDescription = String(existing.description ?? '');
        const allowedReportManualLine =
          storedDescription.startsWith(PREVIOUS_MONTH_MANUAL_PREFIX) ||
          storedDescription.startsWith(CUSTOM_CHARGE_PREFIX) ||
          storedDescription.startsWith('Completed Payment: ');

        if (!allowedReportManualLine) {
          throw new BadRequestException(
            'Only previous-month manual charges or custom charges can be removed from a report invoice',
          );
        }
      }

      if (invoice.revisionOfInvoiceId) {
        const interestPrefix =
          'Previous Month Pending: Interest on outstanding ';
        const latestSent = await tx.billingInvoice.findFirst({
          where: {
            status: 'SENT',
            OR: [
              { id: invoice.revisionOfInvoiceId },
              { revisionOfInvoiceId: invoice.revisionOfInvoiceId },
            ],
          },
          orderBy: { revisionNumber: 'desc' },
          include: { manualLines: true },
        });
        const inherited =
          latestSent?.manualLines.filter((line) =>
            line.description.startsWith(interestPrefix),
          ) ?? [];
        if (
          existing.description.startsWith(interestPrefix) &&
          inherited.some(
            (line) =>
              line.description === existing.description &&
              line.amount.eq(existing.amount),
          )
        ) {
          throw new BadRequestException(
            'Previously sent interest cannot be removed here. Only newly added draft interest can be removed.',
          );
        }
        if (existing.description.startsWith('Completed Payment: ')) {
          const draftInterest = await tx.billingManualInvoiceLine.findMany({
            where: { invoiceId, description: { startsWith: interestPrefix } },
          });
          if (
            draftInterest.some(
              (line) =>
                !inherited.some(
                  (old) =>
                    old.description === line.description &&
                    old.amount.eq(line.amount),
                ),
            )
          )
            throw new BadRequestException(
              'Remove newly added interest before changing completed payment deductions.',
            );
        }
      }

      await tx.billingManualInvoiceLine.delete({
        where: {
          id: lineId,
        },
      });

      await this.recalculateInvoiceTotals(tx, invoice.id);

      return {
        existing,
        clientCode: invoice.clientCode,
      };
    });

    await this.auditInvoice(user, {
      action: 'MANUAL_INVOICE_LINE_DELETED',

      invoiceId,

      clientCode: result.clientCode,

      details: `Deleted manual invoice item: ${result.existing.description}`,

      changes: {
        manualLineId: result.existing.id,

        description: result.existing.description,

        quantity: result.existing.quantity,

        unitPrice: result.existing.unitPrice.toFixed(2),

        amount: result.existing.amount.toFixed(2),
      },
    });

    return this.getInvoice(user, invoiceId);
  }

  /* =======================================================
     REPORT-LEVEL ADDITIONAL CHARGES
  ======================================================= */

  async addInvoiceExtraCharge(
    user: AuthUser,
    invoiceId: string,
    dto: {
      sourceType: BillingSourceType | string;
      sourceId: string;
      name: string;
      amount: string | number;
    },
  ) {
    this.assertManager(user);

    const sourceType = String(
      dto?.sourceType ?? '',
    ).trim() as BillingSourceType;
    const sourceId = String(dto?.sourceId ?? '').trim();
    const name = String(dto?.name ?? '').trim();

    if (!['REPORT', 'CHEMISTRY_REPORT'].includes(sourceType)) {
      throw new BadRequestException('Invalid billing source type');
    }

    if (!sourceId) {
      throw new BadRequestException('sourceId is required');
    }

    if (name.length < 2 || name.length > 120) {
      throw new BadRequestException(
        'Additional charge name must be between 2 and 120 characters',
      );
    }

    const amount = this.parseMoney(dto.amount, 'amount');

    if (amount.lte(0)) {
      throw new BadRequestException(
        'Additional charge amount must be greater than 0',
      );
    }

    const result = await this.prisma.$transaction(async (tx) => {
      const invoice = await tx.billingInvoice.findUnique({
        where: { id: invoiceId },
      });

      if (!invoice) {
        throw new NotFoundException('Invoice not found');
      }

      if (invoice.status !== 'DRAFT') {
        throw new BadRequestException(
          'Additional charges can only be changed while the invoice is DRAFT',
        );
      }

      const sourceLine = await tx.billingInvoiceLine.findFirst({
        where: {
          invoiceId,
          sourceType,
          sourceId,
        },
        select: {
          formNumber: true,
          reportNumber: true,
        },
      });

      if (!sourceLine) {
        throw new BadRequestException(
          'The selected form does not belong to this invoice',
        );
      }

      const charge = await tx.billingInvoiceExtraCharge.create({
        data: {
          invoiceId,
          sourceType,
          sourceId,
          formNumber: sourceLine.formNumber,
          reportNumber: sourceLine.reportNumber,
          name,
          amount,
          createdBy: user.userId,
          updatedBy: user.userId,
        },
      });

      await this.recalculateInvoiceTotals(tx, invoiceId);

      return {
        charge,
        clientCode: invoice.clientCode,
      };
    });

    await this.auditInvoice(user, {
      action: 'INVOICE_EXTRA_CHARGE_ADDED',
      invoiceId,
      clientCode: result.clientCode,
      details: `Added ${name} additional charge`,
      changes: {
        extraChargeId: result.charge.id,
        sourceType,
        sourceId,
        formNumber: result.charge.formNumber,
        reportNumber: result.charge.reportNumber,
        name,
        amount: amount.toFixed(2),
      },
    });

    return this.getInvoice(user, invoiceId);
  }

  async updateInvoiceExtraCharge(
    user: AuthUser,
    invoiceId: string,
    chargeId: string,
    dto: {
      name?: string;
      amount?: string | number;
    },
  ) {
    this.assertManager(user);

    const hasName = dto?.name !== undefined;
    const hasAmount = dto?.amount !== undefined;

    if (!hasName && !hasAmount) {
      throw new BadRequestException('Provide name or amount to update');
    }

    const name = hasName ? String(dto.name ?? '').trim() : undefined;

    if (name !== undefined && (name.length < 2 || name.length > 120)) {
      throw new BadRequestException(
        'Additional charge name must be between 2 and 120 characters',
      );
    }

    const amount = hasAmount
      ? this.parseMoney(dto.amount!, 'amount')
      : undefined;

    if (amount !== undefined && amount.lte(0)) {
      throw new BadRequestException(
        'Additional charge amount must be greater than 0',
      );
    }

    const result = await this.prisma.$transaction(async (tx) => {
      const invoice = await tx.billingInvoice.findUnique({
        where: { id: invoiceId },
      });

      if (!invoice) {
        throw new NotFoundException('Invoice not found');
      }

      if (invoice.status !== 'DRAFT') {
        throw new BadRequestException(
          'Additional charges can only be changed while the invoice is DRAFT',
        );
      }

      const existing = await tx.billingInvoiceExtraCharge.findFirst({
        where: {
          id: chargeId,
          invoiceId,
        },
      });

      if (!existing) {
        throw new NotFoundException('Additional charge not found');
      }

      const updated = await tx.billingInvoiceExtraCharge.update({
        where: { id: chargeId },
        data: {
          ...(name !== undefined ? { name } : {}),
          ...(amount !== undefined ? { amount } : {}),
          updatedBy: user.userId,
        },
      });

      await this.recalculateInvoiceTotals(tx, invoiceId);

      return {
        existing,
        updated,
        clientCode: invoice.clientCode,
      };
    });

    await this.auditInvoice(user, {
      action: 'INVOICE_EXTRA_CHARGE_UPDATED',
      invoiceId,
      clientCode: result.clientCode,
      details: `Updated additional charge ${result.updated.name}`,
      changes: {
        extraChargeId: chargeId,
        before: {
          name: result.existing.name,
          amount: result.existing.amount.toFixed(2),
        },
        after: {
          name: result.updated.name,
          amount: result.updated.amount.toFixed(2),
        },
      },
    });

    return this.getInvoice(user, invoiceId);
  }

  async deleteInvoiceExtraCharge(
    user: AuthUser,
    invoiceId: string,
    chargeId: string,
  ) {
    this.assertManager(user);

    const result = await this.prisma.$transaction(async (tx) => {
      const invoice = await tx.billingInvoice.findUnique({
        where: { id: invoiceId },
      });

      if (!invoice) {
        throw new NotFoundException('Invoice not found');
      }

      if (invoice.status !== 'DRAFT') {
        throw new BadRequestException(
          'Additional charges can only be changed while the invoice is DRAFT',
        );
      }

      const existing = await tx.billingInvoiceExtraCharge.findFirst({
        where: {
          id: chargeId,
          invoiceId,
        },
      });

      if (!existing) {
        throw new NotFoundException('Additional charge not found');
      }

      await tx.billingInvoiceExtraCharge.delete({
        where: { id: chargeId },
      });

      await this.recalculateInvoiceTotals(tx, invoiceId);

      return {
        existing,
        clientCode: invoice.clientCode,
      };
    });

    await this.auditInvoice(user, {
      action: 'INVOICE_EXTRA_CHARGE_DELETED',
      invoiceId,
      clientCode: result.clientCode,
      details: `Deleted additional charge ${result.existing.name}`,
      changes: {
        extraChargeId: chargeId,
        sourceType: result.existing.sourceType,
        sourceId: result.existing.sourceId,
        formNumber: result.existing.formNumber,
        reportNumber: result.existing.reportNumber,
        name: result.existing.name,
        amount: result.existing.amount.toFixed(2),
      },
    });

    return this.getInvoice(user, invoiceId);
  }

  /* =======================================================
   CONFIRM INVOICE
======================================================= */

  async confirmInvoice(
    user: AuthUser,
    invoiceId: string,
    dto: ConfirmInvoiceDto,
  ) {
    this.assertManager(user);

    const now = new Date();

    const invoiceYear = getZonedParts(now, DEFAULT_BILLING_TIME_ZONE).year;

    const confirmed = await this.prisma.$transaction(async (tx) => {
      const invoice = await tx.billingInvoice.findUnique({
        where: {
          id: invoiceId,
        },

        include: {
          lines: true,
          manualLines: true,
          extraCharges: true,
        },
      });

      if (!invoice) {
        throw new NotFoundException('Invoice not found');
      }

      if (invoice.status !== 'DRAFT') {
        throw new BadRequestException('Only DRAFT invoices can be confirmed');
      }

      if (invoice.invoiceKind === 'REPORT' && invoice.lines.length === 0) {
        throw new BadRequestException(
          'Report invoice cannot be confirmed without invoice lines',
        );
      }

      if (
        invoice.invoiceKind === 'MANUAL' &&
        invoice.manualLines.length === 0
      ) {
        throw new BadRequestException(
          'Manual invoice cannot be confirmed without at least one invoice item',
        );
      }

      const unresolvedLines = invoice.lines.filter(
        (line) =>
          !!line.pricingIssue || line.unitPrice == null || line.amount == null,
      );

      if (unresolvedLines.length > 0) {
        throw new BadRequestException({
          message: 'Invoice contains unresolved pricing issues',

          lines: unresolvedLines.map((line) => ({
            id: line.id,

            formNumber: line.formNumber,

            reportNumber: line.reportNumber,

            testKey: line.testKey,

            itemKey: line.itemKey,

            itemLabel: line.itemLabel,

            pricingIssue: line.pricingIssue ?? 'Missing price',
          })),
        });
      }

      const invalidOverrides = invoice.lines.filter(
        (line) =>
          line.manualOverride &&
          !String(line.manualOverrideReason ?? '').trim(),
      );

      if (invalidOverrides.length > 0) {
        throw new BadRequestException(
          'Every manual price override must have a reason',
        );
      }

      const client = await tx.clientDetails.findUnique({
        where: {
          clientCode: invoice.clientCode,
        },
      });

      if (!client) {
        throw new BadRequestException(
          `Client details not found for ${invoice.clientCode}`,
        );
      }

      if (!client.active) {
        throw new BadRequestException(
          'Cannot confirm invoice for an inactive client',
        );
      }

      /*
       * billingEnabled controls automatic REPORT billing only.
       *
       * A MANUAL invoice is intentionally allowed for any
       * active client, even when automatic report billing
       * is disabled.
       */
      if (invoice.invoiceKind === 'REPORT' && !client.billingEnabled) {
        throw new BadRequestException('Billing is disabled for this client');
      }

      let subtotal = new Prisma.Decimal(0);

      for (const line of invoice.lines) {
        subtotal = subtotal.plus(line.amount!);
      }

      for (const line of invoice.manualLines) {
        subtotal = subtotal.plus(line.amount);
      }

      for (const charge of invoice.extraCharges) {
        subtotal = subtotal.plus(charge.amount);
      }

      subtotal = subtotal.toDecimalPlaces(2);

      const total = subtotal.plus(invoice.adjustmentAmount).toDecimalPlaces(2);

      if (total.lt(0)) {
        throw new BadRequestException('Invoice total cannot be negative');
      }

      // A source revision cannot be issued while its debt remains on another invoice.
      if (invoice.revisionOfInvoiceId) {
        const root = invoice.revisionOfInvoiceId;
        const versions = await tx.billingInvoice.findMany({
          where: { OR: [{ id: root }, { revisionOfInvoiceId: root }] },
          select: { id: true, invoiceNumber: true },
        });
        if ((await activeCarryForwardRows(tx, versions)).length) {
          throw new BadRequestException(
            'Outstanding balance is still carried to another invoice. Send the corrected destination revision before confirming this source revision.',
          );
        }
      }

      // Revalidate the basis of newly added interest if other draft charges changed.
      if (invoice.revisionOfInvoiceId) {
        const prefix = 'Previous Month Pending: Interest on outstanding ';
        const family = await tx.billingInvoice.findMany({
          where: {
            status: 'SENT',
            OR: [
              { id: invoice.revisionOfInvoiceId },
              { revisionOfInvoiceId: invoice.revisionOfInvoiceId },
            ],
          },
          include: {
            manualLines: true,
            payments: { where: { reversedAt: null } },
          },
          orderBy: { revisionNumber: 'desc' },
        });
        const source = family[0];
        const existingInterest =
          source?.manualLines.filter((line) =>
            line.description.startsWith(prefix),
          ) ?? [];
        const draftInterest = invoice.manualLines.filter((line) =>
          line.description.startsWith(prefix),
        );
        const newInterest = draftInterest.filter(
          (line) =>
            !existingInterest.some(
              (old) =>
                old.description === line.description &&
                old.amount.eq(line.amount),
            ),
        );
        if (newInterest.length) {
          if (!source)
            throw new BadRequestException('Original sent invoice is missing');
          const represented = new Set(
            invoice.manualLines.flatMap((line) => {
              const match = /^Completed Payment: \[([^\]]+)\]/.exec(
                line.description,
              );
              return match ? [match[1]] : [];
            }),
          );
          const unapplied = family
            .flatMap((v) => v.payments)
            .filter((payment) => !represented.has(payment.id))
            .reduce(
              (sum, payment) => sum.plus(payment.amount),
              new Prisma.Decimal(0),
            );
          if (unapplied.gt(0))
            throw new BadRequestException(
              'Apply all completed payments before confirming this revision.',
            );
          const newInterestTotal = newInterest.reduce(
            (sum, line) => sum.plus(line.amount),
            new Prisma.Decimal(0),
          );
          const currentBase = total.minus(newInterestTotal);
          const audits = await tx.auditTrail.findMany({
            where: {
              entity: 'BILLING_INVOICE',
              entityId: invoice.id,
              action: 'REVISION_INTEREST_ADDED',
            },
            select: { changes: true },
            orderBy: { createdAt: 'desc' },
          });
          for (const line of newInterest) {
            const record = audits
              .map((a) => a.changes)
              .find(
                (value) =>
                  value &&
                  typeof value === 'object' &&
                  !Array.isArray(value) &&
                  value.manualLineId === line.id,
              );
            if (
              record &&
              typeof record === 'object' &&
              !Array.isArray(record) &&
              record.dueDateOverridden === true
            ) {
              const rootInvoice = family.find(
                (v) => v.id === invoice.revisionOfInvoiceId,
              );
              const originalDue =
                rootInvoice?.dueDate ??
                (rootInvoice?.sentAt
                  ? new Date(rootInvoice.sentAt.getTime() + 30 * 86400000)
                  : null);
              if (
                !originalDue ||
                record.originalDueDate !== originalDue.toISOString() ||
                typeof record.effectiveDueDate !== 'string' ||
                !/^\d{4}-\d{2}-\d{2}$/.test(record.effectiveDueDate) ||
                typeof record.reason !== 'string' ||
                !record.reason.trim()
              ) {
                throw new BadRequestException(
                  'Due date override approval is missing or the original due date changed. Remove and recalculate interest.',
                );
              }
            }
            const savedBase =
              record && typeof record === 'object' && !Array.isArray(record)
                ? record.balance
                : null;
            if (
              typeof savedBase !== 'string' ||
              !currentBase.eq(new Prisma.Decimal(savedBase))
            ) {
              throw new BadRequestException(
                'The revised outstanding balance changed or its interest basis is missing. Remove and recalculate draft interest before confirming.',
              );
            }
          }
        }
      }

      /*
       * NUMBERING RULE
       * -----------------------------------------------------
       * Brand-new DRAFT:
       *   invoiceNumber is null -> allocate INV-YYYYNNNN.
       *
       * Reopened CONFIRMED invoice:
       *   already has INV-YYYYNNNN -> KEEP SAME NUMBER.
       *
       * Revision:
       *   already has INV-YYYYNNNN-R1 / R2... -> KEEP IT.
       */
      let invoiceNumber = invoice.invoiceNumber;

      if (!invoiceNumber) {
        const sequence = await tx.billingInvoiceSequence.upsert({
          where: {
            year: invoiceYear,
          },

          update: {
            lastNumber: {
              increment: 1,
            },
          },

          create: {
            year: invoiceYear,

            lastNumber: 1,
          },
        });

        invoiceNumber = `INV-${invoiceYear}${String(
          sequence.lastNumber,
        ).padStart(4, '0')}`;
      }

      const updateResult = await tx.billingInvoice.updateMany({
        where: {
          id: invoiceId,

          status: 'DRAFT',
        },

        data: {
          invoiceNumber,

          status: 'CONFIRMED',

          /*
           * Release the client/month DRAFT slot immediately.
           * activeChargeKey on the lines still prevents any
           * already-confirmed report from being billed twice.
           */
          activeKey: null,

          subtotal,
          total,

          clientName: client.name ?? null,

          clientLegalName: client.legalName ?? null,

          billingContactName: client.billingContactName ?? null,

          billingEmail: client.billingEmail ?? null,

          billingPhone: client.billingPhone ?? null,

          billingAddressLine1: client.billingAddressLine1 ?? null,

          billingAddressLine2: client.billingAddressLine2 ?? null,

          billingCity: client.billingCity ?? null,

          billingState: client.billingState ?? null,

          billingPostalCode: client.billingPostalCode ?? null,

          billingCountry: client.billingCountry ?? null,

          paymentTerms: client.paymentTerms ?? null,

          ...(dto.notes !== undefined
            ? {
                notes: dto.notes?.trim() || null,
              }
            : {}),

          confirmedAt: now,

          confirmedBy: user.userId,

          updatedBy: user.userId,
        },
      });

      if (updateResult.count !== 1) {
        throw new BadRequestException('Invoice is no longer in DRAFT status');
      }

      const result = await tx.billingInvoice.findUnique({
        where: {
          id: invoiceId,
        },
      });

      if (!result) {
        throw new NotFoundException('Invoice not found after confirmation');
      }

      return result;
    });

    await this.auditInvoice(user, {
      action: 'INVOICE_CONFIRMED',

      invoiceId,

      clientCode: confirmed.clientCode,

      details: `Confirmed invoice ${confirmed.invoiceNumber}`,

      changes: {
        invoiceNumber: confirmed.invoiceNumber,

        subtotal: confirmed.subtotal.toFixed(2),

        adjustmentAmount: confirmed.adjustmentAmount.toFixed(2),

        total: confirmed.total.toFixed(2),
      },
    });

    return this.getInvoice(user, invoiceId);
  }

  /* =======================================================
     REOPEN CONFIRMED INVOICE
  ======================================================= */

  async reopenConfirmedInvoice(user: AuthUser, invoiceId: string) {
    this.assertManager(user);

    const result = await this.prisma.$transaction(async (tx) => {
      const invoice = await tx.billingInvoice.findUnique({
        where: {
          id: invoiceId,
        },

        include: {
          lines: {
            select: {
              id: true,
            },
          },
        },
      });

      if (!invoice) {
        throw new NotFoundException('Invoice not found');
      }

      if (invoice.status !== 'CONFIRMED') {
        throw new BadRequestException(
          invoice.status === 'SENT'
            ? 'Sent invoices cannot be reopened. Create a revision instead.'
            : 'Only CONFIRMED invoices can be reopened for editing',
        );
      }

      if (!invoice.invoiceNumber) {
        throw new BadRequestException(
          'Confirmed invoice is missing invoiceNumber',
        );
      }

      const previous = {
        status: invoice.status,

        invoiceNumber: invoice.invoiceNumber,

        confirmedAt: invoice.confirmedAt,

        confirmedBy: invoice.confirmedBy,

        pdfFilename: invoice.pdfFilename,

        pdfStorageKey: invoice.pdfStorageKey,

        pdfChecksum: invoice.pdfChecksum,

        pdfCreatedAt: invoice.pdfCreatedAt,

        dueDate: invoice.dueDate,

        scheduledSendAt: invoice.scheduledSendAt,

        scheduledToEmail: invoice.scheduledToEmail,
      };

      /*
       * Reopening is allowed only before delivery.
       *
       * Keep:
       *   - same invoiceNumber
       *   - same invoice id
       *   - same line charge identities
       *   - same revision relationship
       *
       * Clear confirmation/PDF/schedule metadata because
       * the invoice is editable again and a new official
       * PDF must be generated after re-confirmation.
       *
       * activeKey stays null. A confirmed invoice already
       * released the monthly draft slot and reopening must
       * not steal that slot from a newer monthly draft.
       */
      const updated = await tx.billingInvoice.updateMany({
        where: {
          id: invoice.id,

          status: 'CONFIRMED',
        },

        data: {
          status: 'DRAFT',

          activeKey: null,

          confirmedAt: null,

          confirmedBy: null,

          dueDate: null,

          scheduledSendAt: null,

          scheduledToEmail: null,

          scheduledBy: null,

          scheduledAt: null,

          pdfFilename: null,

          pdfStorageKey: null,

          pdfStorageBucket: null,

          pdfChecksum: null,

          pdfCreatedAt: null,

          updatedBy: user.userId,
        },
      });

      if (updated.count !== 1) {
        throw new BadRequestException('Invoice is no longer CONFIRMED');
      }

      return {
        clientCode: invoice.clientCode,

        invoiceNumber: invoice.invoiceNumber,

        revisionNumber: invoice.revisionNumber,

        revisionOfInvoiceId: invoice.revisionOfInvoiceId,

        previous,

        lineCount: invoice.lines.length,
      };
    });

    await this.auditInvoice(user, {
      action: 'INVOICE_REOPENED_FOR_EDITING',

      invoiceId,

      clientCode: result.clientCode,

      details: `Reopened ${result.invoiceNumber} for editing`,

      changes: {
        previousStatus: 'CONFIRMED',

        newStatus: 'DRAFT',

        invoiceNumber: result.invoiceNumber,

        revisionNumber: result.revisionNumber,

        revisionOfInvoiceId: result.revisionOfInvoiceId,

        lineCount: result.lineCount,

        previousConfirmedAt: result.previous.confirmedAt?.toISOString() ?? null,

        previousConfirmedBy: result.previous.confirmedBy,

        previousPdfChecksum: result.previous.pdfChecksum,

        previousDueDate: result.previous.dueDate?.toISOString() ?? null,

        previousScheduledSendAt:
          result.previous.scheduledSendAt?.toISOString() ?? null,
      },
    });

    return this.getInvoice(user, invoiceId);
  }

  /* =======================================================
     CREATE REVISION FROM SENT INVOICE
  ======================================================= */

  async createInvoiceRevision(user: AuthUser, invoiceId: string) {
    this.assertManager(user);

    let transactionResult: {
      revisionId: string;
      revisionInvoiceNumber: string;
      revisionNumber: number;
      rootInvoiceId: string;
      rootInvoiceNumber: string;
      copiedFromInvoiceId: string;
      copiedFromInvoiceNumber: string;
      clientCode: string;
      lineCount: number;
      extraChargeCount: number;
    };

    try {
      transactionResult = await this.prisma.$transaction(async (tx) => {
        const requestedInvoice = await tx.billingInvoice.findUnique({
          where: {
            id: invoiceId,
          },
        });

        if (!requestedInvoice) {
          throw new NotFoundException('Invoice not found');
        }

        if (requestedInvoice.status !== 'SENT') {
          throw new BadRequestException(
            requestedInvoice.status === 'CONFIRMED'
              ? 'Confirmed invoices should be reopened for editing instead of revised'
              : 'Only SENT invoices can create a revision',
          );
        }

        /*
         * Every revision points directly to the ORIGINAL
         * invoice, not to the previous revision.
         *
         * Original:
         *   revisionOfInvoiceId = null
         *
         * R1 / R2 / R3:
         *   revisionOfInvoiceId = original.id
         */
        const rootInvoiceId =
          requestedInvoice.revisionOfInvoiceId ?? requestedInvoice.id;

        const rootInvoice = await tx.billingInvoice.findUnique({
          where: {
            id: rootInvoiceId,
          },

          select: {
            id: true,
            invoiceNumber: true,
            clientCode: true,
          },
        });

        if (!rootInvoice || !rootInvoice.invoiceNumber) {
          throw new BadRequestException(
            'Original invoice could not be resolved for revision',
          );
        }

        const familyVersions = await tx.billingInvoice.findMany({
          where: {
            OR: [{ id: rootInvoiceId }, { revisionOfInvoiceId: rootInvoiceId }],
          },
          select: { id: true, invoiceNumber: true },
        });
        const carried = await activeCarryForwardRows(tx, familyVersions, {
          allowDraftPreparation: true,
        });
        if (carried.length)
          throw new BadRequestException(
            'This outstanding balance has already been carried to another invoice. Resolve that carry-forward before creating a revision.',
          );

        const existingRevisions = await tx.billingInvoice.findMany({
          where: {
            revisionOfInvoiceId: rootInvoiceId,
          },

          select: {
            id: true,
            invoiceNumber: true,
            revisionNumber: true,
            status: true,
          },

          orderBy: {
            revisionNumber: 'desc',
          },
        });

        /*
         * Only one revision may be "in progress".
         *
         * If R1 is still DRAFT or CONFIRMED, the user
         * must finish/reopen that revision instead of
         * accidentally creating R2.
         */
        const openRevision = existingRevisions.find(
          (revision) =>
            revision.status === 'DRAFT' || revision.status === 'CONFIRMED',
        );

        if (openRevision) {
          throw new BadRequestException(
            `${openRevision.invoiceNumber ?? `Revision ${openRevision.revisionNumber}`} already exists and is ${openRevision.status}. Complete that revision before creating another one.`,
          );
        }

        const highestRevisionNumber = existingRevisions.reduce(
          (highest, revision) => Math.max(highest, revision.revisionNumber),
          0,
        );

        const nextRevisionNumber = highestRevisionNumber + 1;

        /*
         * Copy from the latest SENT version in the family.
         *
         * This matters if the user opens the original
         * invoice after R1 was already sent. Creating R2
         * should inherit R1's latest changes, not revert
         * back to the original values.
         */
        const latestSentVersion = await tx.billingInvoice.findFirst({
          where: {
            status: 'SENT',

            OR: [
              {
                id: rootInvoiceId,
              },

              {
                revisionOfInvoiceId: rootInvoiceId,
              },
            ],
          },

          include: {
            lines: {
              orderBy: {
                createdAt: 'asc',
              },
            },

            manualLines: {
              orderBy: {
                createdAt: 'asc',
              },
            },

            extraCharges: {
              orderBy: {
                createdAt: 'asc',
              },
            },
          },

          orderBy: [
            {
              revisionNumber: 'desc',
            },

            {
              sentAt: 'desc',
            },
          ],
        });

        if (!latestSentVersion || !latestSentVersion.invoiceNumber) {
          throw new BadRequestException(
            'No SENT invoice version is available to revise',
          );
        }

        const revisionInvoiceNumber = `${rootInvoice.invoiceNumber}-R${nextRevisionNumber}`;

        /*
         * Create the revised invoice as DRAFT.
         *
         * It receives its revision invoice number NOW,
         * not during confirmation:
         *
         *   INV-20260003-R1
         *   INV-20260003-R2
         *
         * confirmInvoice() has been updated to preserve an
         * already-existing invoiceNumber.
         */
        const revision = await tx.billingInvoice.create({
          data: {
            invoiceNumber: revisionInvoiceNumber,

            invoiceKind: latestSentVersion.invoiceKind,

            clientCode: latestSentVersion.clientCode,

            activeKey: null,

            periodStart: latestSentVersion.periodStart,

            periodEnd: latestSentVersion.periodEnd,

            status: 'DRAFT',

            currency: latestSentVersion.currency,

            /*
             * Totals are recalculated after the copied
             * lines / extra charges are inserted.
             */
            subtotal: new Prisma.Decimal(0),

            adjustmentAmount: latestSentVersion.adjustmentAmount,

            total: new Prisma.Decimal(0),

            clientName: latestSentVersion.clientName,

            clientLegalName: latestSentVersion.clientLegalName,

            billingContactName: latestSentVersion.billingContactName,

            billingEmail: latestSentVersion.billingEmail,

            billingPhone: latestSentVersion.billingPhone,

            billingAddressLine1: latestSentVersion.billingAddressLine1,

            billingAddressLine2: latestSentVersion.billingAddressLine2,

            billingCity: latestSentVersion.billingCity,

            billingState: latestSentVersion.billingState,

            billingPostalCode: latestSentVersion.billingPostalCode,

            billingCountry: latestSentVersion.billingCountry,

            paymentTerms: latestSentVersion.paymentTerms,

            notes: latestSentVersion.notes,

            /*
             * Revision is a fresh editable invoice.
             * Confirmation/send/PDF/due-date metadata
             * intentionally starts empty.
             */
            confirmedAt: null,

            confirmedBy: null,

            sentAt: null,

            sentBy: null,

            dueDate: null,

            scheduledSendAt: null,

            scheduledToEmail: null,

            scheduledBy: null,

            scheduledAt: null,

            voidedAt: null,

            voidedBy: null,

            voidReason: null,

            pdfFilename: null,

            pdfStorageKey: null,

            pdfStorageBucket: null,

            pdfChecksum: null,

            pdfCreatedAt: null,

            revisionOfInvoiceId: rootInvoiceId,

            revisionNumber: nextRevisionNumber,

            createdBy: user.userId,

            updatedBy: user.userId,
          },
        });

        /*
         * Copy all testing lines exactly as they appeared
         * on the latest SENT version.
         *
         * CRITICAL:
         * activeChargeKey MUST be null.
         *
         * The original/SENT version remains the historical
         * owner of the billable source identity. A revision
         * is a correction of that invoice, not a second
         * billing occurrence.
         */
        if (latestSentVersion.lines.length > 0) {
          await tx.billingInvoiceLine.createMany({
            data: latestSentVersion.lines.map((line) => ({
              invoiceId: revision.id,

              sourceType: line.sourceType,

              sourceId: line.sourceId,

              chargeKey: line.chargeKey,

              activeChargeKey: null,

              formType: line.formType,

              formNumber: line.formNumber,

              reportNumber: line.reportNumber,

              clientCode: line.clientCode,

              client: line.client,

              resultSentToClientAt: line.resultSentToClientAt,

              billingReadyAt: line.billingReadyAt,

              testKey: line.testKey,

              testLabel: line.testLabel,

              itemKey: line.itemKey,

              itemLabel: line.itemLabel,

              activeCount: line.activeCount,

              priceBasis: line.priceBasis,

              quantity: line.quantity,

              unitPrice: line.unitPrice,

              amount: line.amount,

              pricingRuleId: line.pricingRuleId,

              pricingIssue: line.pricingIssue,

              manualOverride: line.manualOverride,

              manualOverrideReason: line.manualOverrideReason,

              manualOverrideBy: line.manualOverrideBy,

              manualOverrideAt: line.manualOverrideAt,

              sourceSnapshot:
                line.sourceSnapshot === null
                  ? Prisma.JsonNull
                  : (line.sourceSnapshot as Prisma.InputJsonValue),
            })),
          });
        }

        if (latestSentVersion.manualLines.length > 0) {
          await tx.billingManualInvoiceLine.createMany({
            data: latestSentVersion.manualLines.map((line) => ({
              invoiceId: revision.id,

              description: line.description,

              quantity: line.quantity,

              unitPrice: line.unitPrice,

              amount: line.amount,

              createdBy: user.userId,

              updatedBy: user.userId,
            })),
          });
        }

        if (latestSentVersion.extraCharges.length > 0) {
          await tx.billingInvoiceExtraCharge.createMany({
            data: latestSentVersion.extraCharges.map((charge) => ({
              invoiceId: revision.id,

              sourceType: charge.sourceType,

              sourceId: charge.sourceId,

              formNumber: charge.formNumber,

              reportNumber: charge.reportNumber,

              name: charge.name,

              amount: charge.amount,

              createdBy: user.userId,

              updatedBy: user.userId,
            })),
          });
        }

        const recalculated = await this.recalculateInvoiceTotals(
          tx,
          revision.id,
        );

        await tx.billingInvoice.update({
          where: {
            id: revision.id,
          },

          data: {
            updatedBy: user.userId,
          },
        });

        return {
          revisionId: revision.id,

          revisionInvoiceNumber: revision.invoiceNumber!,

          revisionNumber: revision.revisionNumber,

          rootInvoiceId: rootInvoice.id,

          rootInvoiceNumber: rootInvoice.invoiceNumber,

          copiedFromInvoiceId: latestSentVersion.id,

          copiedFromInvoiceNumber: latestSentVersion.invoiceNumber,

          clientCode: latestSentVersion.clientCode,

          lineCount: latestSentVersion.lines.length,

          extraChargeCount: latestSentVersion.extraCharges.length,

          subtotal: recalculated.subtotal,
        };
      });
    } catch (error: any) {
      /*
       * Database uniqueness is the final concurrency guard:
       *
       *   invoiceNumber UNIQUE
       *   (revisionOfInvoiceId, revisionNumber) UNIQUE
       *
       * If two admins click "Create Revision" at the exact
       * same moment, one succeeds and the other receives a
       * clean message instead of creating duplicate R1/R2.
       */
      if (error?.code === 'P2002') {
        throw new BadRequestException(
          'Another revision was created at the same time. Refresh the invoice and try again.',
        );
      }

      throw error;
    }

    await this.auditInvoice(user, {
      action: 'INVOICE_REVISION_CREATED',

      invoiceId: transactionResult.revisionId,

      clientCode: transactionResult.clientCode,

      details: `Created ${transactionResult.revisionInvoiceNumber} from ${transactionResult.copiedFromInvoiceNumber}`,

      changes: {
        originalInvoiceId: transactionResult.rootInvoiceId,

        originalInvoiceNumber: transactionResult.rootInvoiceNumber,

        copiedFromInvoiceId: transactionResult.copiedFromInvoiceId,

        copiedFromInvoiceNumber: transactionResult.copiedFromInvoiceNumber,

        revisionNumber: transactionResult.revisionNumber,

        revisionInvoiceNumber: transactionResult.revisionInvoiceNumber,

        copiedLineCount: transactionResult.lineCount,

        copiedExtraChargeCount: transactionResult.extraChargeCount,
      },
    });

    /*
     * Also put a trace on the SENT invoice that was copied.
     * This makes the old invoice's audit history clearly show
     * which revised document superseded it.
     */
    await this.auditInvoice(user, {
      action: 'INVOICE_REVISION_CREATED_FROM',

      invoiceId: transactionResult.copiedFromInvoiceId,

      clientCode: transactionResult.clientCode,

      details: `${transactionResult.copiedFromInvoiceNumber} revised as ${transactionResult.revisionInvoiceNumber}`,

      changes: {
        revisionInvoiceId: transactionResult.revisionId,

        revisionInvoiceNumber: transactionResult.revisionInvoiceNumber,

        revisionNumber: transactionResult.revisionNumber,
      },
    });

    return this.getInvoice(user, transactionResult.revisionId);
  }

  /* =======================================================
     VOID INVOICE
  ======================================================= */

  async voidInvoice(user: AuthUser, invoiceId: string, dto: VoidInvoiceDto) {
    this.assertManager(user);

    const reason = String(dto.reason ?? '').trim();

    if (reason.length < 3) {
      throw new BadRequestException('Void reason is required');
    }

    const now = new Date();

    const result = await this.prisma.$transaction(async (tx) => {
      const invoice = await tx.billingInvoice.findUnique({
        where: {
          id: invoiceId,
        },

        include: {
          lines: true,
        },
      });

      if (!invoice) {
        throw new NotFoundException('Invoice not found');
      }

      if (invoice.status === 'VOID') {
        throw new BadRequestException('Invoice is already VOID');
      }

      if (invoice.status !== 'CONFIRMED' && invoice.status !== 'SENT') {
        throw new BadRequestException(
          'Only CONFIRMED or SENT invoices can be voided',
        );
      }

      const previousStatus = invoice.status;

      const previousActiveKey = invoice.activeKey;

      /*
       * Keep historical chargeKey unchanged.
       * Release only activeChargeKey so a replacement
       * invoice may legitimately capture the source.
       */
      const released = await tx.billingInvoiceLine.updateMany({
        where: {
          invoiceId: invoice.id,
        },

        data: {
          activeChargeKey: null,
        },
      });

      const voided = await tx.billingInvoice.update({
        where: {
          id: invoice.id,
        },

        data: {
          status: 'VOID',

          activeKey: null,

          voidReason: reason,

          voidedAt: now,

          voidedBy: user.userId,

          updatedBy: user.userId,
        },
      });

      return {
        voided,

        previousStatus,

        previousActiveKey,

        releasedChargeCount: released.count,
      };
    });

    await this.auditInvoice(user, {
      action: 'INVOICE_VOIDED',

      invoiceId: result.voided.id,

      clientCode: result.voided.clientCode,

      details: `Voided invoice ${
        result.voided.invoiceNumber ?? result.voided.id
      } | reason: ${reason}`,

      changes: {
        previousStatus: result.previousStatus,

        newStatus: 'VOID',

        previousActiveKey: result.previousActiveKey,

        activeKey: null,

        releasedChargeCount: result.releasedChargeCount,

        reason,

        voidedAt: now.toISOString(),

        voidedBy: user.userId,
      },
    });

    return this.getInvoice(user, invoiceId);
  }

  /* =======================================================
     LIST INVOICES
  ======================================================= */

  async listInvoices(
    user: AuthUser,
    query: {
      month?: string;
      clientCode?: string;
      status?: BillingInvoiceStatus;
      page?: string | number;
      perPage?: string | number;
    },
  ) {
    this.assertReader(user);

    const page = Math.max(1, Number(query.page ?? 1) || 1);

    const perPage = Math.min(
      100,
      Math.max(1, Number(query.perPage ?? 25) || 25),
    );

    const where: Prisma.BillingInvoiceWhereInput = {};

    if (query.clientCode) {
      where.clientCode = String(query.clientCode).trim().toUpperCase();
    }

    if (query.status) {
      where.status = query.status;
    }

    if (query.month) {
      const range = getMonthRange(query.month, DEFAULT_BILLING_TIME_ZONE);

      where.periodStart = {
        gte: range.periodStart,

        lt: range.periodEnd,
      };
    }

    const [rows, total] = await this.prisma.$transaction([
      this.prisma.billingInvoice.findMany({
        where,

        orderBy: {
          createdAt: 'desc',
        },

        skip: (page - 1) * perPage,

        take: perPage,

        include: {
          _count: {
            select: {
              lines: true,
              manualLines: true,
              emails: true,
            },
          },
        },
      }),

      this.prisma.billingInvoice.count({
        where,
      }),
    ]);

    return {
      page,
      perPage,
      total,

      pages: Math.ceil(total / perPage),

      items: rows.map((row) => ({
        ...row,

        subtotal: row.subtotal.toFixed(2),

        adjustmentAmount: row.adjustmentAmount.toFixed(2),

        total: row.total.toFixed(2),
      })),
    };
  }

  /* =======================================================
     INVOICE DETAIL
  ======================================================= */

  async getInvoice(user: AuthUser, id: string) {
    this.assertReader(user);

    const invoice = await this.prisma.billingInvoice.findUnique({
      where: {
        id,
      },

      include: {
        lines: {
          orderBy: [
            {
              formNumber: 'asc',
            },
            {
              testKey: 'asc',
            },
            {
              itemKey: 'asc',
            },
          ],
        },

        emails: {
          orderBy: {
            createdAt: 'desc',
          },
        },

        manualLines: {
          orderBy: {
            createdAt: 'asc',
          },
        },

        extraCharges: {
          orderBy: [
            {
              formNumber: 'asc',
            },
            {
              createdAt: 'asc',
            },
          ],
        },
      },
    });

    if (!invoice) {
      throw new NotFoundException('Invoice not found');
    }

    /*
     * SAMPLE TYPE DISPLAY ENRICHMENT
     * -------------------------------------------------------
     * New billing candidates store sample type in sourceSnapshot.
     * Older invoice lines may predate that snapshot field.
     *
     * Resolve sample type from the live source report as a display
     * fallback so existing invoice drafts/history show Sample Type
     * immediately without a data migration.
     */
    const microSourceIds = Array.from(
      new Set(
        invoice.lines
          .filter((line) => line.sourceType === 'REPORT')
          .map((line) => line.sourceId),
      ),
    );

    const chemistrySourceIds = Array.from(
      new Set(
        invoice.lines
          .filter((line) => line.sourceType === 'CHEMISTRY_REPORT')
          .map((line) => line.sourceId),
      ),
    );

    const [microSources, chemistrySources] = await Promise.all([
      microSourceIds.length > 0
        ? this.prisma.report.findMany({
            where: {
              id: {
                in: microSourceIds,
              },
            },

            include: {
              microMix: true,
              microMixWater: true,
              sterility: true,
              ape: true,
            },
          })
        : Promise.resolve([] as any[]),

      chemistrySourceIds.length > 0
        ? this.prisma.chemistryReport.findMany({
            where: {
              id: {
                in: chemistrySourceIds,
              },
            },

            include: {
              chemistryMix: true,
              coa: true,
            },
          })
        : Promise.resolve([] as any[]),
    ]);

    const sampleTypeBySource = new Map<
      string,
      {
        sampleType?: string | null;
        sampleTypes?: unknown[];
      }
    >();

    for (const report of microSources) {
      const details =
        report.microMix ??
        report.microMixWater ??
        report.sterility ??
        report.ape ??
        null;

      sampleTypeBySource.set(`REPORT:${report.id}`, {
        sampleType: details?.sampleType ?? null,
      });
    }

    for (const report of chemistrySources) {
      const details = report.chemistryMix ?? report.coa ?? null;

      sampleTypeBySource.set(`CHEMISTRY_REPORT:${report.id}`, {
        sampleTypes: Array.isArray(details?.sampleTypes)
          ? details.sampleTypes
          : [],
      });
    }

    const revisionRootId = invoice.revisionOfInvoiceId ?? invoice.id;

    const revisionHistory = await this.prisma.billingInvoice.findMany({
      where: {
        OR: [
          {
            id: revisionRootId,
          },

          {
            revisionOfInvoiceId: revisionRootId,
          },
        ],
      },

      select: {
        id: true,
        invoiceNumber: true,
        status: true,
        revisionOfInvoiceId: true,
        revisionNumber: true,
        confirmedAt: true,
        sentAt: true,
        total: true,
        createdAt: true,
      },

      orderBy: [
        {
          revisionNumber: 'asc',
        },

        {
          createdAt: 'asc',
        },
      ],
    });

    /*
     * ADDITIONAL CHARGE HISTORY
     * -------------------------------------------------------
     * Reuse previously entered charge name + amount pairs so
     * staff do not need to type the same charge repeatedly for
     * every form. Keep the list bounded and deduplicate it in
     * application code so no schema change is required.
     */
    const recentExtraChargeHistory =
      await this.prisma.billingInvoiceExtraCharge.findMany({
        orderBy: {
          createdAt: 'desc',
        },

        take: 250,

        select: {
          name: true,
          amount: true,
          createdAt: true,
        },
      });

    const extraChargeSuggestionMap = new Map<
      string,
      {
        name: string;
        amount: string;
        usageCount: number;
        lastUsedAt: string;
      }
    >();

    for (const charge of recentExtraChargeHistory) {
      const name = String(charge.name ?? '').trim();
      const amount = charge.amount.toFixed(2);

      if (!name) {
        continue;
      }

      const key = `${name.toLowerCase()}::${amount}`;
      const existing = extraChargeSuggestionMap.get(key);

      if (existing) {
        existing.usageCount += 1;
        continue;
      }

      extraChargeSuggestionMap.set(key, {
        name,
        amount,
        usageCount: 1,
        lastUsedAt: charge.createdAt.toISOString(),
      });
    }

    const extraChargeSuggestions = Array.from(
      extraChargeSuggestionMap.values(),
    ).slice(0, 75);

    // Scope address suggestions to invoices belonging to this client only.
    const clientInvoices = await this.prisma.billingInvoice.findMany({
      where: { clientCode: invoice.clientCode },
      select: {
        billingEmail: true,
        emails: {
          where: { sentAt: { not: null } },
          orderBy: { createdAt: 'desc' },
          select: { toEmail: true, ccEmails: true },
        },
      },
      orderBy: { createdAt: 'desc' },
    });
    const usedEmailMap = new Map<string, string>();
    const addUsedEmail = (value: unknown) => {
      if (Array.isArray(value)) {
        value.forEach(addUsedEmail);
        return;
      }
      if (typeof value !== 'string') return;
      for (const part of value.split(/[;,\n]+/)) {
        const email = part.trim();
        if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
          const key = email.toLowerCase();
          if (!usedEmailMap.has(key)) usedEmailMap.set(key, email);
        }
      }
    };
    addUsedEmail(invoice.billingEmail);
    for (const previous of clientInvoices) {
      addUsedEmail(previous.billingEmail);
      for (const email of previous.emails) {
        addUsedEmail(email.toEmail);
        addUsedEmail(email.ccEmails);
      }
    }

    return {
      ...invoice,
      usedEmailSuggestions: Array.from(usedEmailMap.values()),

      subtotal: invoice.subtotal.toFixed(2),

      adjustmentAmount: invoice.adjustmentAmount.toFixed(2),

      total: invoice.total.toFixed(2),

      lines: invoice.lines.map((line) => {
        const sourceSampleType = sampleTypeBySource.get(
          `${line.sourceType}:${line.sourceId}`,
        );

        const currentSnapshot =
          line.sourceSnapshot &&
          typeof line.sourceSnapshot === 'object' &&
          !Array.isArray(line.sourceSnapshot)
            ? (line.sourceSnapshot as Record<string, any>)
            : {};

        return {
          ...line,

          sourceSnapshot: {
            ...currentSnapshot,

            ...(sourceSampleType ?? {}),
          },

          unitPrice: line.unitPrice ? line.unitPrice.toFixed(2) : null,

          amount: line.amount ? line.amount.toFixed(2) : null,
        };
      }),

      manualLines: invoice.manualLines.map((line) => ({
        ...line,

        unitPrice: line.unitPrice.toFixed(2),

        amount: line.amount.toFixed(2),
      })),

      extraCharges: invoice.extraCharges.map((charge) => ({
        ...charge,
        amount: charge.amount.toFixed(2),
      })),

      extraChargeSuggestions,

      revisionRootId,

      revisionHistory: revisionHistory.map((version) => ({
        ...version,

        total: version.total.toFixed(2),
      })),
    };
  }

  /* =======================================================
     SUMMARY
  ======================================================= */

  async getSummary(
    user: AuthUser,
    query: {
      month?: string;
      clientCode?: string;
    },
  ) {
    this.assertReader(user);

    const range = getMonthRange(query.month, DEFAULT_BILLING_TIME_ZONE);

    const clientCode = query.clientCode
      ? String(query.clientCode).trim().toUpperCase()
      : null;

    const where: Prisma.BillingInvoiceWhereInput = {
      periodStart: {
        gte: range.periodStart,

        lt: range.periodEnd,
      },

      ...(clientCode
        ? {
            clientCode,
          }
        : {}),
    };

    const [invoices, unbilled] = await Promise.all([
      this.prisma.billingInvoice.findMany({
        where,

        select: {
          status: true,
          total: true,
        },
      }),

      this.getUnbilled(user, {
        month: range.month,

        clientCode: clientCode ?? undefined,
      }),
    ]);

    const counts = {
      DRAFT: 0,
      CONFIRMED: 0,
      SENT: 0,
      VOID: 0,
    };

    const totals = {
      DRAFT: new Prisma.Decimal(0),

      CONFIRMED: new Prisma.Decimal(0),

      SENT: new Prisma.Decimal(0),

      VOID: new Prisma.Decimal(0),
    };

    for (const invoice of invoices) {
      counts[invoice.status] += 1;

      totals[invoice.status] = totals[invoice.status].plus(invoice.total);
    }

    return {
      month: range.month,

      timeZone: DEFAULT_BILLING_TIME_ZONE,

      unbilled: {
        count: unbilled.count,

        estimatedSubtotal: unbilled.estimatedSubtotal,
      },

      billingExceptions: unbilled.exceptionCount,

      invoices: {
        DRAFT: {
          count: counts.DRAFT,

          total: totals.DRAFT.toFixed(2),
        },

        CONFIRMED: {
          count: counts.CONFIRMED,

          total: totals.CONFIRMED.toFixed(2),
        },

        SENT: {
          count: counts.SENT,

          total: totals.SENT.toFixed(2),
        },

        VOID: {
          count: counts.VOID,

          total: totals.VOID.toFixed(2),
        },
      },
    };
  }
}
