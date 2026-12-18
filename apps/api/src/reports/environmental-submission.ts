import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { UserRole } from '@prisma/client';
const fields = [
  'sampleIdentification',
  'sampleType',
  'sampleSiteDescription',
] as const;
export const ENV_SUBMISSION_FIELDS = [
  'client',
  'dateSent',
  'samples',
  'comments',
];
const validId = /^[a-zA-Z0-9_-]{1,100}$/;
export function normalizeEnvironmentalSamples(value: unknown) {
  if (!Array.isArray(value) || value.length > 1000)
    throw new BadRequestException(
      'Samples must be an array of at most 1000 rows',
    );
  const ids = new Set<string>();
  return value.map((row) => {
    if (
      !row ||
      typeof row !== 'object' ||
      typeof row.id !== 'string' ||
      !validId.test(row.id) ||
      ids.has(row.id)
    )
      throw new BadRequestException('Each sample requires a unique stable ID');
    ids.add(row.id);
    const data: Record<string, string> = { id: row.id };
    for (const key of fields) {
      if (typeof row[key] !== 'string' || row[key].length > 4000)
        throw new BadRequestException(`Invalid ${key}`);
      data[key] = row[key];
    }
    if (
      Object.keys(row).some(
        (k) => k !== 'id' && !(fields as readonly string[]).includes(k),
      )
    )
      throw new BadRequestException('Unexpected sample field');
    return data;
  });
}
export function validateEnvironmentalSubmission(data: any) {
  const rows = normalizeEnvironmentalSamples(data.samples);
  if (
    !String(data.client ?? '').trim() ||
    !data.dateSent ||
    Number.isNaN(new Date(data.dateSent).getTime()) ||
    !rows.length ||
    rows.some((row) => fields.some((key) => !row[key].trim()))
  )
    throw new BadRequestException(
      'Complete client, date sent and all three fields for every sample before submitting.',
    );
}
export function assertEnvironmentalAccess(
  actor: { role: UserRole; clientCode?: string } | undefined,
  report: any,
) {
  if (report.formType !== 'ENVIRONMENTAL') return;
  if (
    !actor ||
    ![
      'CLIENT',
      'MICRO',
      'MC',
      'ADMIN',
      'SYSTEMADMIN',
      'QA',
      'FRONTDESK',
    ].includes(actor.role)
  )
    throw new ForbiddenException('Environmental report access denied');
  if (
    actor.role === 'CLIENT' &&
    (!actor.clientCode ||
      actor.clientCode.toUpperCase() !==
        String(report.clientCode ?? '').toUpperCase())
  )
    throw new ForbiddenException('Environmental report access denied');
}
export function environmentalFieldAllowed(role: UserRole, field: string) {
  if (role === 'ADMIN' || role === 'SYSTEMADMIN')
    return [...ENV_SUBMISSION_FIELDS, 'dateTested'].includes(field);
  if (role === 'CLIENT') return ENV_SUBMISSION_FIELDS.includes(field);
  if (role === 'MICRO' || role === 'MC') return field === 'dateTested';
  return false;
}
export function environmentalValue(data: any, key: string): unknown {
  if (key === 'samples') return data.samples;
  if (key.startsWith('samples:')) {
    const [, id, field] = key.split(':');
    const row = (Array.isArray(data.samples) ? data.samples : []).find(
      (r: any) => r.id === id,
    );
    return field ? row?.[field] : row;
  }
  return data[key];
}
export function environmentalCorrectionKey(data: any, key: string) {
  if (['client', 'dateSent', 'dateTested', 'comments', 'samples'].includes(key))
    return true;
  const [base, id, field, ...extra] = key.split(':');
  return (
    base === 'samples' &&
    !!id &&
    !extra.length &&
    (!field || (fields as readonly string[]).includes(field)) &&
    Array.isArray(data.samples) &&
    data.samples.some((r: any) => r.id === id)
  );
}
export function assertEnvironmentalPatch(
  role: UserRole,
  status: string,
  before: any,
  patch: any,
) {
  const corrections = Array.isArray(before.corrections)
    ? before.corrections.filter((c: any) => c.status === 'OPEN')
    : [];
  const correcting = [
    'UNDER_CHANGE_UPDATE',
    'UNDER_CORRECTION_UPDATE',
  ].includes(status);
  for (const [key, value] of Object.entries(patch)) {
    if (key === 'status') continue;
    if (!environmentalFieldAllowed(role, key))
      throw new ForbiddenException(`Cannot edit ${key}`);
    if (key === 'client' || key === 'comments') {
      if (typeof value !== 'string' || value.length > 10000)
        throw new BadRequestException(`Invalid ${key}`);
    }
    if (key === 'dateSent' || key === 'dateTested') {
      if (
        value !== null &&
        value !== '' &&
        (typeof value !== 'string' ||
          !/^\d{4}-\d{2}-\d{2}$/.test(value) ||
          Number.isNaN(Date.parse(value)) ||
          new Date(value).toISOString().slice(0, 10) !== value)
      )
        throw new BadRequestException(`Invalid ${key}`);
    }
    if (key === 'samples') {
      const next = normalizeEnvironmentalSamples(value);
      if (correcting) {
        const old = normalizeEnvironmentalSamples(before.samples ?? []);
        const requested = (k: string) =>
          corrections.some(
            (c: any) => k === c.fieldKey || k.startsWith(c.fieldKey + ':'),
          );
        if (!requested('samples')) {
          if (
            old.length !== next.length ||
            old.some((r, i) => r.id !== next[i].id)
          )
            throw new ForbiddenException(
              'Row insertion/deletion requires a correction for the entire sample table',
            );
          for (let i = 0; i < old.length; i++)
            for (const f of fields)
              if (
                old[i][f] !== next[i][f] &&
                !requested(`samples:${old[i].id}:${f}`)
              )
                throw new ForbiddenException(
                  'Only requested sample fields can be edited',
                );
        }
      }
      patch.samples = next;
    }
    if (
      correcting &&
      key !== 'samples' &&
      !corrections.some((c: any) => c.fieldKey === key)
    )
      throw new ForbiddenException('Only requested fields can be edited');
  }
}
