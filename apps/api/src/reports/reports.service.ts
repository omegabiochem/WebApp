import {
  Injectable,
  Logger,
  BadRequestException,
  ForbiddenException,
  NotFoundException,
  ConflictException,
  UnauthorizedException,
} from '@nestjs/common';
import {
  AttachmentKind,
  type IdentificationReport,
  ReportStatus,
  UserRole,
  Prisma,
  FormType,
  ReportType,
  $Enums,
  SystemSuitabilityChapter,
  SystemSuitabilityChapter as Chapter,
  SystemSuitabilityResult as Result,
} from '@prisma/client';


import { ReportsGateway } from './reports.gateway';
import { PrismaService } from 'prisma/prisma.service';
import { ESignService } from '../auth/esign.service';
import { getRequestContext } from '../common/request-context';
import { randomUUID } from 'node:crypto';
import * as crypto from 'crypto';
import * as fsp from 'fs/promises';
import * as path from 'path';
import { AttachmentsService } from 'src/attachments/attachments.service';
import { ReportNotificationsService } from 'src/notifications/report-notifications.service';
import {
  DashboardReportSyncService,
  syncSystemSuitabilityDashboard,
} from 'src/dashboards/dashboard-report-sync.service';
import { WorkflowReminderService } from 'src/notifications/workflow-reminder.service';
import { StorageService } from '../storage/storage.service';
import {
  validateAttachmentSignature,
  validateAttachmentSize,
  validateAttachmentType,
} from '../attachments/attachment-upload.policy';
import * as fs from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { assertEnvironmentalAccess, assertEnvironmentalPatch, environmentalCorrectionKey, environmentalFieldAllowed, environmentalValue, normalizeEnvironmentalSamples, validateEnvironmentalSubmission } from './environmental-submission';


// ----------------------------
// Which roles may edit which fields (unchanged)
// ----------------------------
const EDIT_MAP: Record<UserRole, string[]> = {
  SYSTEMADMIN: ['*'],
  ADMIN: ['*'],
  FRONTDESK: [
    'client',
    'dateSent',
    'typeOfTest',
    'sampleType',
    'formulaNo',
    'idNo',
    'description',
    'lotNo',
    'manufactureDate',
    'samplingDate',
  ],
  MICRO: [
    'testSopNo',
    'tbc_dilution',
    'tbc_gram',
    'tbc_result',
    'tmy_dilution',
    'tmy_gram',
    'tmy_result',
    'pathogens',
    'dateTested',
    'preliminaryResults',
    'preliminaryResultsDate',
    'dateCompleted',
    'comments',

    'ftm_turbidity',
    'ftm_observation',
    'ftm_result',
    'scdb_turbidity',
    'scdb_observation',
    'scdb_result',
  ],
  CHEMISTRY: [
    'testSopNo',
    'tbc_dilution',
    'tbc_gram',
    'tbc_result',
    'tmy_dilution',
    'tmy_gram',
    'tmy_result',
    'pathogens',
    'dateTested',
    'preliminaryResults',
    'preliminaryResultsDate',
    'comments',
  ],
  MC: [
    'testSopNo',
    'tbc_dilution',
    'tbc_gram',
    'tbc_result',
    'tmy_dilution',
    'tmy_gram',
    'tmy_result',
    'pathogens',
    'dateTested',
    'preliminaryResults',
    'preliminaryResultsDate',
    'dateCompleted',
    'comments',

    'ftm_turbidity',
    'ftm_observation',
    'ftm_result',
    'scdb_turbidity',
    'scdb_observation',
    'scdb_result',
  ],
  QA: [
    'testSopNo',
    'tbc_dilution',
    'tbc_gram',
    'tbc_result',
    'tmy_dilution',
    'tmy_gram',
    'tmy_result',
    'pathogens',
    'dateTested',
    'preliminaryResults',
    'preliminaryResultsDate',
    'comments',
  ],
  CLIENT: [
    'client',
    'dateSent',
    'typeOfTest',
    'sampleType',
    'formulaNo',
    'idNo',
    'description',
    'lotNo',
    'manufactureDate',
    'samplingDate',
    'tbc_spec',
    'tmy_spec',
    'pathogens',
    'organisms',
    'comments',
  ],
};

type Transition = {
  next: ReportStatus[];
  canSet: UserRole[];
  nextEditableBy: UserRole[];
  canEdit: UserRole[];
};

const STATUS_TRANSITIONS = {
  DRAFT: {
    canSet: ['CLIENT', 'SYSTEMADMIN'],
    next: ['UNDER_DRAFT_REVIEW', 'SUBMITTED_BY_CLIENT'],
    nextEditableBy: ['CLIENT', 'FRONTDESK', 'SYSTEMADMIN'],
    canEdit: ['CLIENT'],
  },
  UNDER_DRAFT_REVIEW: {
    canSet: ['CLIENT', 'SYSTEMADMIN'],
    next: ['DRAFT', 'SUBMITTED_BY_CLIENT'], // ✅
    nextEditableBy: ['CLIENT', 'FRONTDESK', 'SYSTEMADMIN'],
    canEdit: ['CLIENT'],
  },
  SUBMITTED_BY_CLIENT: {
    canSet: ['MICRO', 'MC', 'SYSTEMADMIN'],
    next: ['UNDER_PRELIMINARY_TESTING_REVIEW'],
    nextEditableBy: ['MICRO', 'MC', 'SYSTEMADMIN'],
    canEdit: [],
  },
  UNDER_CLIENT_PRELIMINARY_REVIEW: {
    canSet: ['CLIENT', 'SYSTEMADMIN'],
    next: ['CLIENT_NEEDS_PRELIMINARY_CORRECTION', 'PRELIMINARY_APPROVED'],
    nextEditableBy: ['CLIENT', 'SYSTEMADMIN'],
    canEdit: [],
  },
  CLIENT_NEEDS_PRELIMINARY_CORRECTION: {
    canSet: ['MICRO', 'MC', 'SYSTEMADMIN'],
    next: ['UNDER_PRELIMINARY_TESTING_REVIEW'],
    nextEditableBy: ['MICRO', 'MC', 'ADMIN', 'QA', 'SYSTEMADMIN'],
    canEdit: [],
  },
  UNDER_CLIENT_PRELIMINARY_CORRECTION: {
    canSet: ['CLIENT', 'SYSTEMADMIN'],
    next: ['UNDER_PRELIMINARY_TESTING_REVIEW'],
    nextEditableBy: ['MICRO', 'MC', 'ADMIN', 'QA', 'SYSTEMADMIN'],
    canEdit: ['CLIENT'],
  },
  UNDER_CLIENT_FINAL_CORRECTION: {
    canSet: ['CLIENT', 'SYSTEMADMIN'],
    next: ['UNDER_FINAL_TESTING_REVIEW'],
    nextEditableBy: ['MICRO', 'MC', 'ADMIN', 'QA', 'SYSTEMADMIN'],
    canEdit: ['CLIENT'],
  },
  UNDER_CLIENT_FINAL_REVIEW: {
    canSet: ['CLIENT', 'SYSTEMADMIN'],
    next: ['FINAL_APPROVED', 'CLIENT_NEEDS_FINAL_CORRECTION'],
    nextEditableBy: ['ADMIN', 'QA', 'SYSTEMADMIN'],
    canEdit: [],
  },
  PRELIMINARY_RESUBMISSION_BY_CLIENT: {
    canSet: ['MICRO', 'MC', 'SYSTEMADMIN'],
    next: ['UNDER_PRELIMINARY_TESTING_REVIEW'],
    nextEditableBy: ['ADMIN', 'QA', 'MICRO', 'MC', 'SYSTEMADMIN'],
    canEdit: [],
  },
  CLIENT_NEEDS_FINAL_CORRECTION: {
    canSet: ['ADMIN', 'QA', 'MICRO', 'MC', 'SYSTEMADMIN'],
    next: ['UNDER_FINAL_TESTING_REVIEW'],
    nextEditableBy: ['ADMIN', 'QA', 'SYSTEMADMIN'],
    canEdit: [],
  },
  FINAL_RESUBMISSION_BY_CLIENT: {
    canSet: ['CLIENT', 'SYSTEMADMIN'],
    next: ['UNDER_FINAL_TESTING_REVIEW'],
    nextEditableBy: ['ADMIN', 'QA', 'MICRO', 'MC', 'SYSTEMADMIN'],
    canEdit: [],
  },
  PRELIMINARY_APPROVED: {
    canSet: ['MICRO', 'MC', 'SYSTEMADMIN'],
    next: ['UNDER_FINAL_TESTING_REVIEW'],
    nextEditableBy: ['MICRO', 'MC', 'SYSTEMADMIN'],
    canEdit: [],
  },
  RECEIVED_BY_FRONTDESK: {
    canSet: ['FRONTDESK', 'SYSTEMADMIN'],
    next: ['UNDER_CLIENT_FINAL_REVIEW', 'FRONTDESK_ON_HOLD'],
    nextEditableBy: ['MICRO', 'MC', 'SYSTEMADMIN'],
    canEdit: [],
  },
  FRONTDESK_ON_HOLD: {
    canSet: ['FRONTDESK', 'SYSTEMADMIN'],
    next: ['RECEIVED_BY_FRONTDESK'],
    nextEditableBy: ['FRONTDESK', 'SYSTEMADMIN'],
    canEdit: [],
  },
  FRONTDESK_NEEDS_CORRECTION: {
    canSet: ['FRONTDESK', 'ADMIN', 'QA', 'SYSTEMADMIN'],
    next: ['SUBMITTED_BY_CLIENT'],
    nextEditableBy: ['CLIENT', 'SYSTEMADMIN'],
    canEdit: [],
  },
  UNDER_PRELIMINARY_TESTING_REVIEW: {
    canSet: ['MICRO', 'MC', 'SYSTEMADMIN'],
    next: [
      'PRELIMINARY_TESTING_ON_HOLD',
      'PRELIMINARY_TESTING_NEEDS_CORRECTION',
      'UNDER_QA_PRELIMINARY_REVIEW',
    ],
    nextEditableBy: ['MICRO', 'MC', 'SYSTEMADMIN'],
    canEdit: ['MICRO', 'MC', 'ADMIN', 'QA', 'SYSTEMADMIN'],
  },
  PRELIMINARY_TESTING_ON_HOLD: {
    canSet: ['MICRO', 'MC', 'SYSTEMADMIN'],
    next: ['UNDER_PRELIMINARY_TESTING_REVIEW'],
    nextEditableBy: ['MICRO', 'MC', 'ADMIN', 'QA', 'SYSTEMADMIN'],
    canEdit: [],
  },
  PRELIMINARY_TESTING_NEEDS_CORRECTION: {
    canSet: ['CLIENT', 'SYSTEMADMIN'],
    next: ['UNDER_CLIENT_PRELIMINARY_CORRECTION'],
    nextEditableBy: ['CLIENT'],
    canEdit: [],
  },
  UNDER_QA_PRELIMINARY_REVIEW: {
    canSet: ['QA', 'SYSTEMADMIN'],
    next: [
      'QA_NEEDS_PRELIMINARY_CORRECTION',
      'UNDER_CLIENT_PRELIMINARY_REVIEW',
    ],
    nextEditableBy: ['MICRO', 'MC', 'SYSTEMADMIN'],
    canEdit: ['QA', 'SYSTEMADMIN'],
  },
  QA_NEEDS_PRELIMINARY_CORRECTION: {
    canSet: ['QA', 'MICRO', 'MC', 'SYSTEMADMIN'],
    next: ['UNDER_PRELIMINARY_TESTING_REVIEW'],
    nextEditableBy: ['MICRO', 'MC', 'SYSTEMADMIN'],
    canEdit: [],
  },
  UNDER_PRELIMINARY_RESUBMISSION_TESTING_REVIEW: {
    canSet: ['MICRO', 'MC', 'SYSTEMADMIN'],
    next: ['UNDER_QA_PRELIMINARY_REVIEW'],
    nextEditableBy: ['CLIENT'],
    canEdit: ['MICRO', 'MC', 'ADMIN', 'QA', 'SYSTEMADMIN'],
  },
  PRELIMINARY_RESUBMISSION_BY_TESTING: {
    canSet: ['QA', 'SYSTEMADMIN'],
    next: ['UNDER_QA_PRELIMINARY_REVIEW'],
    nextEditableBy: ['QA', 'SYSTEMADMIN'],
    canEdit: [],
  },
  UNDER_FINAL_TESTING_REVIEW: {
    canSet: ['MICRO', 'MC', 'SYSTEMADMIN'],
    next: [
      'FINAL_TESTING_ON_HOLD',
      'FINAL_TESTING_NEEDS_CORRECTION',
      'UNDER_QA_FINAL_REVIEW',
    ],
    nextEditableBy: ['QA', 'ADMIN', 'SYSTEMADMIN'],
    canEdit: ['MICRO', 'MC'],
  },
  FINAL_TESTING_ON_HOLD: {
    canSet: ['MICRO', 'MC', 'SYSTEMADMIN'],
    next: ['FINAL_TESTING_NEEDS_CORRECTION', 'UNDER_FINAL_TESTING_REVIEW'],
    nextEditableBy: ['CLIENT', 'MICRO', 'MC', 'SYSTEMADMIN'],
    canEdit: [],
  },
  FINAL_TESTING_NEEDS_CORRECTION: {
    canSet: ['MICRO', 'MC', 'ADMIN', 'QA', 'SYSTEMADMIN'],
    next: ['UNDER_CLIENT_FINAL_CORRECTION'],
    nextEditableBy: ['CLIENT', 'SYSTEMADMIN'],
    canEdit: [],
  },
  UNDER_FINAL_RESUBMISSION_TESTING_REVIEW: {
    canSet: ['MICRO', 'MC', 'ADMIN', 'QA', 'SYSTEMADMIN'],
    next: ['UNDER_FINAL_RESUBMISSION_QA_REVIEW'],
    nextEditableBy: ['QA', 'SYSTEMADMIN'],
    canEdit: ['MICRO', 'MC', 'ADMIN', 'QA', 'SYSTEMADMIN'],
  },
  FINAL_RESUBMISSION_BY_TESTING: {
    canSet: ['MICRO', 'MC', 'ADMIN', 'QA', 'SYSTEMADMIN'],
    next: ['UNDER_QA_FINAL_REVIEW'],
    nextEditableBy: ['QA', 'SYSTEMADMIN'],
    canEdit: ['QA', 'SYSTEMADMIN'],
  },
  UNDER_QA_FINAL_REVIEW: {
    canSet: ['MICRO', 'MC', 'QA', 'SYSTEMADMIN'],
    next: ['QA_NEEDS_FINAL_CORRECTION', 'RECEIVED_BY_FRONTDESK'],
    nextEditableBy: ['QA', 'SYSTEMADMIN'],
    canEdit: ['QA', 'SYSTEMADMIN'],
  },
  QA_NEEDS_FINAL_CORRECTION: {
    canSet: ['QA', 'MICRO', 'MC', 'SYSTEMADMIN'],
    next: ['UNDER_FINAL_TESTING_REVIEW'],
    nextEditableBy: ['MICRO', 'MC', 'SYSTEMADMIN'],
    canEdit: [],
  },
  UNDER_FINAL_RESUBMISSION_QA_REVIEW: {
    canSet: ['QA', 'SYSTEMADMIN'],
    next: ['RECEIVED_BY_FRONTDESK'],
    nextEditableBy: ['CLIENT', 'SYSTEMADMIN'],
    canEdit: ['ADMIN', 'QA', 'SYSTEMADMIN'],
  },

  UNDER_ADMIN_REVIEW: {
    canSet: ['ADMIN', 'SYSTEMADMIN'],
    next: ['ADMIN_NEEDS_CORRECTION', 'ADMIN_REJECTED', 'RECEIVED_BY_FRONTDESK'],
    nextEditableBy: ['ADMIN', 'SYSTEMADMIN'],
    canEdit: ['ADMIN', 'SYSTEMADMIN'],
  },
  ADMIN_NEEDS_CORRECTION: {
    canSet: ['ADMIN', 'SYSTEMADMIN'],
    next: ['UNDER_QA_FINAL_REVIEW'],
    nextEditableBy: ['QA', 'SYSTEMADMIN'],
    canEdit: ['ADMIN', 'SYSTEMADMIN'],
  },
  ADMIN_REJECTED: {
    canSet: ['ADMIN', 'SYSTEMADMIN'],
    next: ['UNDER_QA_FINAL_REVIEW'],
    nextEditableBy: ['QA', 'SYSTEMADMIN'],
    canEdit: [],
  },
  UNDER_FINAL_RESUBMISSION_ADMIN_REVIEW: {
    canSet: ['ADMIN', 'SYSTEMADMIN'],
    next: ['RECEIVED_BY_FRONTDESK'],
    nextEditableBy: ['CLIENT', 'SYSTEMADMIN'],
    canEdit: ['ADMIN', 'SYSTEMADMIN'],
  },
  FINAL_APPROVED: {
    canSet: [],
    next: [],
    nextEditableBy: [],
    canEdit: [],
  },
  LOCKED: {
    canSet: ['CLIENT', 'ADMIN', 'SYSTEMADMIN'],
    next: [],
    nextEditableBy: [],
    canEdit: [],
  },
  VOID: {
    canSet: ['CLIENT', 'ADMIN', 'SYSTEMADMIN', 'QA'], // nobody can set FROM VOID (no transitions out)
    next: [],
    nextEditableBy: ['SYSTEMADMIN'],
    canEdit: [],
  },

  CHANGE_REQUESTED: {
    canSet: [
      'CLIENT',
      'FRONTDESK',
      'MICRO',
      'CHEMISTRY',
      'MC',
      'QA',
      'ADMIN',
      'SYSTEMADMIN',
    ],
    next: ['UNDER_CHANGE_UPDATE'],
    nextEditableBy: [
      'CLIENT',
      'FRONTDESK',
      'MICRO',
      'CHEMISTRY',
      'MC',
      'QA',
      'ADMIN',
      'SYSTEMADMIN',
    ],
    canEdit: [],
  },

  UNDER_CHANGE_UPDATE: {
    canSet: ['QA', 'ADMIN', 'SYSTEMADMIN'],
    next: [],
    nextEditableBy: [
      'CLIENT',
      'FRONTDESK',
      'MICRO',
      'CHEMISTRY',
      'MC',
      'QA',
      'ADMIN',
      'SYSTEMADMIN',
    ],
    canEdit: [
      'CLIENT',
      'FRONTDESK',
      'MICRO',
      'CHEMISTRY',
      'MC',
      'QA',
      'ADMIN',
      'SYSTEMADMIN',
    ],
  },

  CORRECTION_REQUESTED: {
    canSet: [
      'CLIENT',
      'FRONTDESK',
      'MICRO',
      'CHEMISTRY',
      'MC',
      'QA',
      'ADMIN',
      'SYSTEMADMIN',
    ],
    next: ['UNDER_CORRECTION_UPDATE'],
    nextEditableBy: [
      'CLIENT',
      'FRONTDESK',
      'MICRO',
      'CHEMISTRY',
      'MC',
      'QA',
      'ADMIN',
      'SYSTEMADMIN',
    ],
    canEdit: [],
  },

  UNDER_CORRECTION_UPDATE: {
    canSet: ['QA', 'ADMIN', 'SYSTEMADMIN'],
    next: [],
    nextEditableBy: [
      'CLIENT',
      'FRONTDESK',
      'MICRO',
      'CHEMISTRY',
      'MC',
      'QA',
      'ADMIN',
      'SYSTEMADMIN',
    ],
    canEdit: [
      'CLIENT',
      'FRONTDESK',
      'MICRO',
      'CHEMISTRY',
      'MC',
      'QA',
      'ADMIN',
      'SYSTEMADMIN',
    ],
  },
} as const satisfies Partial<Record<ReportStatus, Transition>>;

// 🔁 Keep this in sync with backend
const STERILITY_STATUS_TRANSITIONS = {
  DRAFT: {
    canSet: ['CLIENT', 'SYSTEMADMIN'],
    next: ['UNDER_DRAFT_REVIEW', 'SUBMITTED_BY_CLIENT'],
    nextEditableBy: ['CLIENT', 'FRONTDESK', 'SYSTEMADMIN'],
    canEdit: ['CLIENT'],
  },
  UNDER_DRAFT_REVIEW: {
    canSet: ['CLIENT', 'SYSTEMADMIN'],
    next: ['DRAFT', 'SUBMITTED_BY_CLIENT'], // ✅
    nextEditableBy: ['CLIENT', 'SYSTEMADMIN'],
    canEdit: ['CLIENT', 'SYSTEMADMIN'],
  },
  SUBMITTED_BY_CLIENT: {
    canSet: ['MICRO', 'MC', 'SYSTEMADMIN'],
    next: ['UNDER_TESTING_REVIEW'],
    nextEditableBy: ['MICRO', 'MC', 'SYSTEMADMIN'],
    canEdit: [],
  },
  UNDER_CLIENT_REVIEW: {
    canSet: ['CLIENT', 'SYSTEMADMIN'],
    next: ['CLIENT_NEEDS_CORRECTION', 'APPROVED'],
    nextEditableBy: ['ADMIN', 'QA', 'SYSTEMADMIN'],
    canEdit: [],
  },
  CLIENT_NEEDS_CORRECTION: {
    canSet: ['MICRO', 'MC', 'SYSTEMADMIN'],
    next: ['UNDER_TESTING_REVIEW'],
    nextEditableBy: ['MICRO', 'MC', 'ADMIN', 'QA', 'SYSTEMADMIN'],
    canEdit: [],
  },
  UNDER_CLIENT_CORRECTION: {
    canSet: ['CLIENT', 'SYSTEMADMIN'],
    next: ['UNDER_TESTING_REVIEW'],
    nextEditableBy: ['MICRO', 'MC', 'ADMIN', 'QA', 'SYSTEMADMIN'],
    canEdit: ['CLIENT', 'SYSTEMADMIN'],
  },

  RESUBMISSION_BY_CLIENT: {
    canSet: ['MICRO', 'MC', 'SYSTEMADMIN'],
    next: ['UNDER_TESTING_REVIEW'],
    nextEditableBy: ['ADMIN', 'QA', 'MICRO', 'MC'],
    canEdit: [],
  },
  RECEIVED_BY_FRONTDESK: {
    canSet: ['FRONTDESK', 'SYSTEMADMIN'],
    next: ['UNDER_CLIENT_REVIEW', 'FRONTDESK_ON_HOLD'],
    nextEditableBy: ['MICRO', 'MC', 'SYSTEMADMIN'],
    canEdit: [],
  },
  FRONTDESK_ON_HOLD: {
    canSet: ['FRONTDESK', 'SYSTEMADMIN'],
    next: ['RECEIVED_BY_FRONTDESK'],
    nextEditableBy: ['FRONTDESK', 'SYSTEMADMIN'],
    canEdit: [],
  },
  FRONTDESK_NEEDS_CORRECTION: {
    canSet: ['FRONTDESK', 'ADMIN', 'QA', 'SYSTEMADMIN'],
    next: ['SUBMITTED_BY_CLIENT'],
    nextEditableBy: ['CLIENT', 'SYSTEMADMIN'],
    canEdit: [],
  },
  UNDER_TESTING_REVIEW: {
    canSet: ['MICRO', 'MC', 'SYSTEMADMIN'],
    next: ['TESTING_ON_HOLD', 'TESTING_NEEDS_CORRECTION', 'UNDER_QA_REVIEW'],
    nextEditableBy: ['MICRO', 'MC', 'SYSTEMADMIN'],
    canEdit: ['MICRO', 'MC', 'ADMIN', 'QA', 'SYSTEMADMIN'],
  },
  TESTING_ON_HOLD: {
    canSet: ['MICRO', 'MC', 'SYSTEMADMIN'],
    next: ['UNDER_TESTING_REVIEW'],
    nextEditableBy: ['MICRO', 'MC', 'ADMIN', 'QA', 'SYSTEMADMIN'],
    canEdit: [],
  },
  TESTING_NEEDS_CORRECTION: {
    canSet: ['CLIENT', 'SYSTEMADMIN'],
    next: ['UNDER_CLIENT_CORRECTION'],
    nextEditableBy: ['CLIENT', 'SYSTEMADMIN'],
    canEdit: [],
  },
  UNDER_RESUBMISSION_TESTING_REVIEW: {
    canSet: ['MICRO', 'MC', 'SYSTEMADMIN'],
    next: ['UNDER_RESUBMISSION_QA_REVIEW', 'QA_NEEDS_CORRECTION'],
    nextEditableBy: ['MICRO', 'MC', 'SYSTEMADMIN'],
    canEdit: ['MICRO', 'MC', 'ADMIN', 'QA', 'SYSTEMADMIN'],
  },
  RESUBMISSION_BY_TESTING: {
    canSet: ['QA', 'SYSTEMADMIN'],
    next: ['UNDER_CLIENT_REVIEW'],
    nextEditableBy: ['QA', 'SYSTEMADMIN'],
    canEdit: [],
  },
  UNDER_QA_REVIEW: {
    canSet: ['QA', 'SYSTEMADMIN'],
    next: ['QA_NEEDS_CORRECTION', 'RECEIVED_BY_FRONTDESK'],
    nextEditableBy: ['QA', 'SYSTEMADMIN'],
    canEdit: ['QA', 'SYSTEMADMIN'],
  },
  QA_NEEDS_CORRECTION: {
    canSet: ['QA', 'SYSTEMADMIN', 'MC', 'MICRO'],
    next: ['UNDER_TESTING_REVIEW'],
    nextEditableBy: ['MICRO', 'MC', 'SYSTEMADMIN'],
    canEdit: [],
  },

  UNDER_ADMIN_REVIEW: {
    canSet: ['ADMIN', 'SYSTEMADMIN'],
    next: ['ADMIN_NEEDS_CORRECTION', 'ADMIN_REJECTED', 'RECEIVED_BY_FRONTDESK'],
    nextEditableBy: ['QA', 'ADMIN', 'SYSTEMADMIN'],
    canEdit: ['ADMIN', 'SYSTEMADMIN'],
  },
  ADMIN_NEEDS_CORRECTION: {
    canSet: ['ADMIN', 'SYSTEMADMIN'],
    next: ['UNDER_QA_REVIEW'],
    nextEditableBy: ['QA', 'SYSTEMADMIN'],
    canEdit: ['ADMIN', 'SYSTEMADMIN'],
  },
  ADMIN_REJECTED: {
    canSet: ['ADMIN', 'SYSTEMADMIN'],
    next: ['UNDER_QA_REVIEW'],
    nextEditableBy: ['QA', 'SYSTEMADMIN'],
    canEdit: [],
  },
  UNDER_RESUBMISSION_QA_REVIEW: {
    canSet: ['QA', 'SYSTEMADMIN'],
    next: ['RECEIVED_BY_FRONTDESK'],
    nextEditableBy: ['CLIENT', 'SYSTEMADMIN'],
    canEdit: ['QA', 'SYSTEMADMIN'],
  },
  UNDER_RESUBMISSION_ADMIN_REVIEW: {
    canSet: ['ADMIN', 'SYSTEMADMIN'],
    next: ['RECEIVED_BY_FRONTDESK'],
    nextEditableBy: ['CLIENT', 'SYSTEMADMIN'],
    canEdit: ['ADMIN', 'SYSTEMADMIN'],
  },
  APPROVED: {
    canSet: [],
    next: [],
    nextEditableBy: [],
    canEdit: [],
  },
  LOCKED: {
    canSet: ['CLIENT', 'ADMIN', 'SYSTEMADMIN'],
    next: [],
    nextEditableBy: [],
    canEdit: [],
  },
  VOID: {
    canSet: ['CLIENT', 'ADMIN', 'SYSTEMADMIN', 'QA'], // nobody can set FROM VOID (no transitions out)
    next: [],
    nextEditableBy: ['SYSTEMADMIN'],
    canEdit: [],
  },

  CHANGE_REQUESTED: {
    canSet: [
      'CLIENT',
      'FRONTDESK',
      'MICRO',
      'CHEMISTRY',
      'MC',
      'QA',
      'ADMIN',
      'SYSTEMADMIN',
    ],
    next: ['UNDER_CHANGE_UPDATE'],
    nextEditableBy: [
      'CLIENT',
      'FRONTDESK',
      'MICRO',
      'CHEMISTRY',
      'MC',
      'QA',
      'ADMIN',
      'SYSTEMADMIN',
    ],
    canEdit: [],
  },

  UNDER_CHANGE_UPDATE: {
    canSet: ['QA', 'ADMIN', 'SYSTEMADMIN'],
    next: [],
    nextEditableBy: [
      'CLIENT',
      'FRONTDESK',
      'MICRO',
      'CHEMISTRY',
      'MC',
      'QA',
      'ADMIN',
      'SYSTEMADMIN',
    ],
    canEdit: [
      'CLIENT',
      'FRONTDESK',
      'MICRO',
      'CHEMISTRY',
      'MC',
      'QA',
      'ADMIN',
      'SYSTEMADMIN',
    ],
  },

  CORRECTION_REQUESTED: {
    canSet: [
      'CLIENT',
      'FRONTDESK',
      'MICRO',
      'CHEMISTRY',
      'MC',
      'QA',
      'ADMIN',
      'SYSTEMADMIN',
    ],
    next: ['UNDER_CORRECTION_UPDATE'],
    nextEditableBy: [
      'CLIENT',
      'FRONTDESK',
      'MICRO',
      'CHEMISTRY',
      'MC',
      'QA',
      'ADMIN',
      'SYSTEMADMIN',
    ],
    canEdit: [],
  },

  UNDER_CORRECTION_UPDATE: {
    canSet: ['QA', 'ADMIN', 'SYSTEMADMIN'],
    next: [],
    nextEditableBy: [
      'CLIENT',
      'FRONTDESK',
      'MICRO',
      'CHEMISTRY',
      'MC',
      'QA',
      'ADMIN',
      'SYSTEMADMIN',
    ],
    canEdit: [
      'CLIENT',
      'FRONTDESK',
      'MICRO',
      'CHEMISTRY',
      'MC',
      'QA',
      'ADMIN',
      'SYSTEMADMIN',
    ],
  },
} as const satisfies Partial<Record<ReportStatus, Transition>>;

type ChangeStatusInput =
  | ReportStatus
  | { status: ReportStatus; reason?: string; eSignPassword?: string };

// ----------------------------
// Helper: Role → disallowed fields
// ----------------------------
function allowedForRole(role: UserRole, fields: string[]) {
  if (EDIT_MAP[role]?.includes('*')) return [];
  const disallowed = fields.filter((f) => !EDIT_MAP[role]?.includes(f));
  return disallowed;
}

function getDepartmentLetter(role: string): string {
  switch (role) {
    case 'MICRO':
      return 'OM';
    case 'CHEMISTRY':
      return 'BC';
    default:
      return '';
  }
}

// Critical fields that require reason
const CRITICAL_FIELDS = new Set<string>([
  'reviewedBy',
  'reviewedDate',
  'testedBy',
  'testedDate',
  'tbc_result',
  'tmy_result',
  'status',
]);

type CorrectionRecipientSide = 'CLIENT' | 'LAB' | 'BOTH';

type CorrectionItem = {
  id: string;
  fieldKey: string; // e.g. "dateSent", "tbc_result"
  message: string; // reason text
  status: 'OPEN' | 'RESOLVED';
  requestedByUserId: string;
  requestedByRole: UserRole;
  createdAt: Date;
  recipientSide?: CorrectionRecipientSide | null;
  oldValue?: any | null; // ✅ snapshot at time of request (string | number | array | object)
  resolvedAt?: string | null; // ✅ ISO
  resolvedByUserId?: string | null;
  resolvedByRole?: UserRole | null;
  resolutionNote?: string | null;
};

function _getCorrectionsArray(r: any): CorrectionItem[] {
  const raw = (r.corrections ?? []) as CorrectionItem[];
  return Array.isArray(raw) ? raw : [];
}

// Which details relation to use for a given formType
type MicroFormType = Extract<
  FormType,
  'MICRO_MIX' | 'MICRO_MIX_WATER' | 'STERILITY' | 'APE' | 'ENVIRONMENTAL'
>;

type LabReportType = Extract<
  ReportType,
  'APE_VALIDATION_REPORT' | 'APE_REPORT'
>;

const APE_CHILD_EDIT_FIELDS: Partial<Record<UserRole, readonly string[]>> = {
  SYSTEMADMIN: ['*'],
  ADMIN: ['*'],
  MICRO: [
    'testSopNo',
    'testReference',
    'dateTested',
    'dateCompleted',
    'validationSections',
    'apeReportSections',
    'result',
    'testedBy',
    'testedDate',
  ],
  MC: [
    'testSopNo',
    'testReference',
    'dateTested',
    'dateCompleted',
    'validationSections',
    'apeReportSections',
    'result',
    'testedBy',
    'testedDate',
  ],
};

function assertApeChildFieldPermissions(
  role: UserRole,
  patch: Record<string, any>,
) {
  const allowed = APE_CHILD_EDIT_FIELDS[role] ?? [];

  if (allowed.includes('*')) return;

  const denied = Object.keys(patch).filter((field) => !allowed.includes(field));

  if (denied.length > 0) {
    throw new ForbiddenException(
      `You cannot edit APE client/submission fields: ${denied.join(', ')}`,
    );
  }
}

const REPORT_DETAILS_RELATION: Record<
  LabReportType,
  'apeValidationReport' | 'apeReport'
> = {
  APE_VALIDATION_REPORT: 'apeValidationReport',
  APE_REPORT: 'apeReport',
};

const DETAILS_RELATION: Record<
  MicroFormType,
  'microMix' | 'microMixWater' | 'sterility' | 'ape' | 'environmental'
> = {
  MICRO_MIX: 'microMix',
  MICRO_MIX_WATER: 'microMixWater',
  STERILITY: 'sterility',
  ENVIRONMENTAL: 'environmental',
  APE: 'ape',
};

// Prisma delegate per details model
function detailsDelegate(prisma: PrismaService, t: FormType) {
  switch (t) {
    case 'MICRO_MIX':
      return prisma.microMixDetails;
    case 'MICRO_MIX_WATER':
      return prisma.microMixWaterDetails;
    case 'STERILITY':
      return prisma.sterilityDetails;
    case 'ENVIRONMENTAL':
      return prisma.environmentalDetails;
    case 'APE':
      return prisma.apeDetails;

    default:
      throw new BadRequestException(`Unsupported formType: ${t}`);
  }
}

// Base Report fields (the rest are treated as details fields)
const BASE_FIELDS = new Set([
  'formNumber',
  'reportNumber',
  'prefix',
  'status',
  'lockedAt',
  'createdBy',
  'updatedBy',
  'createdAt',
  'updatedAt',
  'formType',
  'reportType',
  'parentReportId',
]);

// Split a flat patch into base-vs-details
function splitPatch(patch: Record<string, any>) {
  const base: any = {};
  const details: any = {};
  for (const [k, v] of Object.entries(patch)) {
    (BASE_FIELDS.has(k) ? base : details)[k] = v;
  }
  return { base, details };
}

// Pick the one details object off an included Report
function pickDetails(r: any) {
  return (
    r.microMix ??
    r.microMixWater ??
    r.sterility ??
    r.environmental ??
    r.ape ??
    r.apeValidationReport ??
    r.apeReport ??
    null
  );
}

// Flatten for backwards-compat responses (base + active details on top)
function flattenReport(r: any) {
  const {
    microMix,
    microMixWater,
    sterility,
    environmental,
    ape,
    apeValidationReport,
    apeReport,
    ...base
  } = r;

  const dRaw = pickDetails(r) || {};

  const d = Object.fromEntries(
    Object.entries(dRaw).filter(([k]) => !BASE_FIELDS.has(k)),
  );

  return { ...base, ...d };
}

// Micro & Chem department code for reportNumber
function getDeptLetterForForm(formType: FormType) {
  if (formType === 'APE') return 'APE';

  if (
    formType.startsWith('MICRO') ||
    formType === 'STERILITY' ||
    formType === 'ENVIRONMENTAL'
  ) {
    return 'OM';
  }

  return 'BC';
}

function shouldAssignReportNumber(
  formType: FormType,
  nextStatus: ReportStatus,
) {
  if (
    formType === 'STERILITY' ||
    formType === 'APE' ||
    formType === 'ENVIRONMENTAL'
  ) {
    return nextStatus === 'UNDER_TESTING_REVIEW';
  }

  return nextStatus === 'UNDER_PRELIMINARY_TESTING_REVIEW';
}

/**
 * Billing milestone for MICRO / STERILITY / APE root reports.
 *
 * IMPORTANT:
 * - This records the FIRST time results reach the client.
 * - It never changes during corrections/resubmissions.
 * - APE child reports are NEVER billable.
 * - billingReadyAt means the SOURCE REPORT is ready for billing.
 *   ClientDetails.billingEnabled / billingStartAt are applied later
 *   when invoices are generated.
 */
function buildReportBillingMilestonePatch(args: {
  current: {
    formType: FormType;
    reportType?: ReportType | null;
    parentReportId?: string | null;
    reportNumber?: string | null;
    resultSentToClientAt?: Date | null;
    billingReadyAt?: Date | null;
  };

  nextStatus?: ReportStatus | null;

  // Use this when a report number is being assigned
  // in the same update.
  pendingReportNumber?: string | null;

  now?: Date;
}) {
  const { current, nextStatus, pendingReportNumber, now = new Date() } = args;

  const patch: {
    resultSentToClientAt?: Date;
    billingReadyAt?: Date;
  } = {};

  if (!nextStatus) {
    return patch;
  }

  /*
   * ---------------------------------------------------------
   * APE CHILD PROTECTION
   * ---------------------------------------------------------
   *
   * APE Validation Report and APE Report are separate Report rows.
   * They must never create billing milestones.
   */
  if (current.parentReportId || current.reportType) {
    return patch;
  }

  /*
   * ---------------------------------------------------------
   * RESULT-SENT MILESTONES
   * ---------------------------------------------------------
   */

  const isMicroFinalClientReview =
    (current.formType === 'MICRO_MIX' ||
      current.formType === 'MICRO_MIX_WATER') &&
    nextStatus === 'UNDER_CLIENT_FINAL_REVIEW';

  const isSterilityOrApeClientReview =
    (current.formType === 'STERILITY' || current.formType === 'APE') &&
    nextStatus === 'UNDER_CLIENT_REVIEW';

  const reachedClientResultMilestone =
    isMicroFinalClientReview || isSterilityOrApeClientReview;

  /*
   * Preserve the original timestamp forever.
   */
  let effectiveResultSentAt = current.resultSentToClientAt ?? null;

  if (reachedClientResultMilestone && !current.resultSentToClientAt) {
    patch.resultSentToClientAt = now;
    effectiveResultSentAt = now;
  }

  /*
   * A report becomes billing-ready when BOTH are true:
   *
   * 1. Client result milestone was reached.
   * 2. A report number exists.
   *
   * billingReadyAt is also permanent.
   */
  const effectiveReportNumber =
    pendingReportNumber ?? current.reportNumber ?? null;

  if (
    !current.billingReadyAt &&
    effectiveResultSentAt &&
    effectiveReportNumber
  ) {
    patch.billingReadyAt = now;
  }

  return patch;
}

type ReportDbClient = PrismaService | Prisma.TransactionClient;

function updateDetailsByType(
  tx: ReportDbClient,
  formType: FormType,
  reportId: string,
  data: Record<string, any>,
): Prisma.PrismaPromise<any> | null {
  if (!data || Object.keys(data).length === 0) return null;

  switch (formType) {
    case 'MICRO_MIX':
      return tx.microMixDetails.update({ where: { reportId }, data });
    case 'MICRO_MIX_WATER':
      return tx.microMixWaterDetails.update({ where: { reportId }, data });
    case 'STERILITY':
      return tx.sterilityDetails.update({ where: { reportId }, data });
    case 'ENVIRONMENTAL':
      return tx.environmentalDetails.update({ where: { reportId }, data });
    case 'APE':
      return tx.apeDetails.update({ where: { reportId }, data });
    default:
      throw new Error(`Unsupported formType: ${formType}`);
  }
}

function updateLabReportDetailsByType(
  tx: PrismaService,
  reportType: ReportType | null,
  reportId: string,
  data: Record<string, any>,
): Prisma.PrismaPromise<any> | null {
  if (!data || Object.keys(data).length === 0) return null;

  switch (reportType) {
    case 'APE_VALIDATION_REPORT':
      return tx.apeValidationReportDetails.update({
        where: { reportId },
        data,
      });

    case 'APE_REPORT':
      return tx.apeReportDetails.update({
        where: { reportId },
        data,
      });

    default:
      return null;
  }
}

function transitionsFor(formType: FormType) {
  return formType === 'STERILITY' ||
    formType === 'APE' ||
    formType === 'ENVIRONMENTAL'
    ? STERILITY_STATUS_TRANSITIONS
    : STATUS_TRANSITIONS;
}

// ----------------------------
// Reports Service
// ----------------------------
@Injectable()
export class ReportsService {
  private readonly logger = new Logger(ReportsService.name);

  constructor(
    private readonly reportsGateway: ReportsGateway,
    private readonly prisma: PrismaService,
    private readonly esign: ESignService,
    private readonly attachments: AttachmentsService,
    private readonly reportNotifications: ReportNotificationsService,
    private readonly dashboardSync: DashboardReportSyncService,
    private readonly workflowReminders: WorkflowReminderService,
    private readonly storage: StorageService,
  ) {}

  /**
   * Writes the root workflow snapshot to DashboardReport using the same
   * transaction as the Report and details updates. The upsert also repairs a
   * missing dashboard row instead of allowing the source and dashboard tables
   * to remain inconsistent.
   */
  private async syncDashboardRootInsideTransaction(
    tx: Prisma.TransactionClient,
    reportId: string,
  ) {
    const source = await tx.report.findUnique({
      where: { id: reportId },
      select: {
        formType: true,
        formNumber: true,
        reportNumber: true,
        prefix: true,
        clientCode: true,
        status: true,
        version: true,
        lockedAt: true,
        createdBy: true,
        updatedBy: true,
        ReportnumberAssignedAt: true,
        ReportnumberAssignedBy: true,
        workflowReturnStatus: true,
        workflowRequestKind: true,
        workflowRequestedByRole: true,
        workflowRequestedAt: true,
        createdAt: true,
        updatedAt: true,
      },
    });

    if (!source) {
      throw new NotFoundException(
        'Report not found during dashboard synchronization',
      );
    }

    const dashboardData = {
      formType: source.formType,
      formNumber: source.formNumber,
      reportNumber: source.reportNumber,
      prefix: source.prefix,
      clientCode: source.clientCode,
      status: String(source.status),
      detailStatus: String(source.status),
      version: source.version,
      sourceLockedAt: source.lockedAt,
      sourceCreatedBy: source.createdBy,
      sourceUpdatedBy: source.updatedBy,
      reportNumberAssignedAt: source.ReportnumberAssignedAt,
      reportNumberAssignedBy: source.ReportnumberAssignedBy,
      workflowReturnStatus: source.workflowReturnStatus
        ? String(source.workflowReturnStatus)
        : null,
      workflowRequestKind: source.workflowRequestKind,
      workflowRequestedByRole: source.workflowRequestedByRole,
      workflowRequestedAt: source.workflowRequestedAt,
      createdAt: source.createdAt,
      updatedAt: source.updatedAt,
    };

    await tx.dashboardReport.upsert({
      where: {
        sourceType_sourceId: {
          sourceType: 'MICRO_REPORT',
          sourceId: reportId,
        },
      },
      create: {
        sourceType: 'MICRO_REPORT',
        sourceId: reportId,
        ...dashboardData,
      },
      update: dashboardData,
    });
  }

  // 👇 add this inside the class
  private _getCorrectionsArray(r: any): CorrectionItem[] {
    const raw = r?.corrections;
    if (!raw) return [];
    if (!Array.isArray(raw)) return [];
    return raw as CorrectionItem[];
  }

  async findApeChildByParent(parentReportId: string, reportType: ReportType) {
    if (!parentReportId) {
      throw new BadRequestException('parentReportId is required');
    }

    if (reportType !== 'APE_VALIDATION_REPORT' && reportType !== 'APE_REPORT') {
      throw new BadRequestException(`Unsupported reportType: ${reportType}`);
    }

    const row = await this.prisma.report.findFirst({
      where: {
        parentReportId,
        reportType,
      },
      include: {
        microMix: true,
        microMixWater: true,
        sterility: true,
        environmental: true,
        ape: true,
        apeValidationReport: true,
        apeReport: true,
        attachments: true,
        statusHistory: true,
      },
      orderBy: {
        createdAt: 'desc',
      },
    });

    return row ? flattenReport(row) : null;
  }

  private async addCreatorName(report: any) {
    if (!report) return report;

    const createdBy = String(report.createdBy || '').trim();

    if (!createdBy) {
      return {
        ...report,
        createdByName: null,
      };
    }

    const creator = await this.prisma.user.findUnique({
      where: { id: createdBy },
      select: {
        name: true,
        userId: true,
        email: true,
      },
    });

    return {
      ...report,
      createdByName:
        creator?.name?.trim() ||
        creator?.userId?.trim() ||
        creator?.email?.trim() ||
        null,
    };
  }

  private async syncWorkflowReminderSafe(args: {
    reportId: string;
    formType: FormType;
    formNumber: string;
    clientCode?: string | null;
    newStatus: string;
    requestKind?: string | null;
    requestedByRole?: UserRole | null;
  }) {
    try {
      await this.workflowReminders.handleStatusChange({
        sourceType: 'REPORT',
        sourceId: args.reportId,

        formType: args.formType,
        formNumber: args.formNumber,

        clientCode: args.clientCode ?? null,

        newStatus: args.newStatus,

        requestKind: args.requestKind,
        requestedByRole: args.requestedByRole ?? null,
      });
    } catch (error: any) {
      this.logger.error(
        `Report ${args.reportId} reminder scheduling failed: ${error?.message ?? error}`,
        error?.stack,
      );
    }
  }

  async createLabReportDraft(
    user: { userId: string; role: UserRole; clientCode?: string },
    body: any,
  ) {
    if (!['MICRO', 'MC', 'ADMIN', 'SYSTEMADMIN'].includes(user.role)) {
      throw new ForbiddenException('Not allowed to create lab report');
    }

    const reportType: LabReportType = body?.reportType;

    if (!reportType) {
      throw new BadRequestException('reportType is required');
    }

    const relationKey = REPORT_DETAILS_RELATION[reportType];

    if (!relationKey) {
      throw new BadRequestException(`Unsupported reportType: ${reportType}`);
    }

    let parent: any = null;

    if (body.parentReportId) {
      parent = await this.prisma.report.findUnique({
        where: { id: body.parentReportId },
      });

      if (!parent) {
        throw new BadRequestException('Parent APE report not found');
      }
      this.assertLegacyReport(parent);
    }
    const clientCode =
      String(body.clientCode ?? '').trim() ||
      String(parent?.clientCode ?? '').trim() ||
      String(parent?.formNumber ?? '').split('-')[0] ||
      String(user.clientCode ?? '').trim();

    if (!clientCode) {
      throw new BadRequestException(
        'Client code is required to create lab report',
      );
    }

    function yyyy(d: Date = new Date()): string {
      return String(d.getFullYear());
    }

    function seqPad(num: number): string {
      const width = Math.max(4, String(num).length);
      return String(num).padStart(width, '0');
    }

    const seqKey = `${clientCode}:${reportType}`;

    const seq = await this.prisma.clientSequence.upsert({
      where: { clientCode: seqKey },
      update: { lastNumber: { increment: 1 } },
      create: { clientCode: seqKey, lastNumber: 1 },
    });

    const n = seqPad(seq.lastNumber);

    const formNumber =
      reportType === 'APE_VALIDATION_REPORT'
        ? `${clientCode}-APEVAL-${yyyy()}${n}`
        : `${clientCode}-APEREP-${yyyy()}${n}`;

    const prefix = 'APE';

    const {
      reportType: _rt,
      formType: _ft,
      clientCode: _cc,
      parentReportId: _parentReportId,
      status: _status,
      ...rest
    } = body;

    const created = await this.prisma.report.create({
      data: {
        clientCode,
        formType: FormType.APE,
        reportType,
        parentReportId: body.parentReportId ?? null,
        formNumber,
        prefix,
        status: 'DRAFT',
        createdBy: user.userId,
        updatedBy: user.userId,
        [relationKey]: {
          create: this._coerce({
            ...rest,
            footerRevNo: 'Rev-00',
            footerDateEffective: new Date('2026-07-10T12:00:00.000Z'),
          }),
        },
      },
      include: {
        microMix: true,
        microMixWater: true,
        sterility: true,
        environmental: true,
        ape: true,
        apeValidationReport: true,
        apeReport: true,
      },
    });

    await this.prisma.auditTrail.create({
      data: {
        action: 'LAB_REPORT_CREATED',
        entity: reportType,
        entityId: created.id,
        userId: user.userId,
        role: user.role,
        ipAddress: getRequestContext()?.ip ?? null,
        clientCode: created.clientCode ?? null,
        formNumber: created.formNumber,
        reportNumber: created.reportNumber ?? null,
        details: `Created ${reportType}`,
        changes: {
          reportType,
          parentReportId: body.parentReportId ?? null,
        },
      },
    });

    const flat = flattenReport(created);
    const response = await this.addCreatorName(flat);

    this.reportsGateway.notifyReportCreated(response);

    return response;
  }

  private async resolveCreateClientCode(
    user: {
      userId: string;
      role: UserRole;
      clientCode?: string;
    },
    body: any,
  ) {
    /*
     * Normal CLIENT creation.
     *
     * Never trust a client-supplied createForClientCode.
     */
    if (user.role === 'CLIENT') {
      const clientCode = String(user.clientCode ?? '')
        .trim()
        .toUpperCase();

      if (!clientCode) {
        throw new BadRequestException(
          'Your account is not assigned to a client code',
        );
      }

      return clientCode;
    }

    /*
     * Internal creation on behalf of a client.
     */
    if (user.role === 'ADMIN' || user.role === 'SYSTEMADMIN') {
      const clientCode = String(body?.createForClientCode ?? '')
        .trim()
        .toUpperCase();

      if (!clientCode) {
        throw new BadRequestException(
          'createForClientCode is required when creating a form for a client',
        );
      }

      const client = await this.prisma.clientDetails.findUnique({
        where: {
          clientCode,
        },
        select: {
          clientCode: true,
          name: true,
          active: true,
        },
      });

      if (!client) {
        throw new BadRequestException(`Client ${clientCode} does not exist`);
      }

      if (!client.active) {
        throw new BadRequestException(`Client ${clientCode} is inactive`);
      }

      return client.clientCode;
    }

    throw new ForbiddenException('Not allowed to create report');
  }

  async createDraft(
    user: { userId: string; role: UserRole; clientCode?: string },
    body: any,
  ) {
    // guard
    const reportType: ReportType | undefined = body?.reportType;

    if (
      reportType === ReportType.SYSTEM_SUITABILITY_REPORT ||
      body?.formType === FormType.SYSTEM_SUITABILITY
    )
      throw new BadRequestException(
        'Use the dedicated System Suitability endpoint',
      );
    if (body?.formType === 'ENVIRONMENTAL' && reportType)
      throw new BadRequestException(
        'Environmental submissions cannot specify a child report type',
      );
    if (reportType) {
      return this.createLabReportDraft(user, body);
    }

    // guard for normal submission forms
    if (!['ADMIN', 'SYSTEMADMIN', 'CLIENT'].includes(user.role)) {
      throw new ForbiddenException('Not allowed to create report');
    }

    const formType: FormType = body?.formType;
    if (!formType) throw new BadRequestException('formType is required');

    const relationKey = DETAILS_RELATION[formType as MicroFormType]; // e.g. "microMix"
    if (!relationKey)
      throw new BadRequestException(`Unsupported formType: ${formType}`);

    const clientCode = await this.resolveCreateClientCode(user, body);

    function yyyy(d: Date = new Date()): string {
      const yyyy = String(d.getFullYear());
      return yyyy; // e.g. "2410"
    }

    // Pads with a minimum of 4 digits, but grows as needed (10000 → width 5, etc.)
    function seqPad(num: number): string {
      const width = Math.max(4, String(num).length);
      return String(num).padStart(width, '0');
    }

    // per-client running number
    const seq = await this.prisma.clientSequence.upsert({
      where: { clientCode },
      update: { lastNumber: { increment: 1 } },
      create: { clientCode, lastNumber: 1 },
    });

    // const formNumber = `${clientCode}-${String(seq.lastNumber).padStart(4, '0')}`;
    // const n = String(seq.lastNumber).padStart(4, '0');
    const n = seqPad(seq.lastNumber);
    const formNumber = `${clientCode}-${yyyy()}${n}`;
    const prefix = getDeptLetterForForm(formType); // "M" for MICRO_*

    // remove non-details keys from body that would collide with Report fields
    const {
      formType: _ft,
      clientCode: _cc,
      createForClientCode: _createForClientCode,
      ...rest
    } = body;

    // const MICRO_FOOTER_REV_NO = 'Rev-02';
    // const MICRO_FOOTER_DATE_EFFECTIVE = new Date('2026-06-03T00:00:00.000Z');

    const FOOTER_BY_FORM_TYPE = {
      MICRO_MIX: {
        footerRevNo: 'Rev-02',
        footerDateEffective: new Date('2026-06-03T12:00:00.000Z'),
      },
      MICRO_MIX_WATER: {
        footerRevNo: 'Rev-01',
        footerDateEffective: new Date('2026-03-10T12:00:00.000Z'),
      },
      ENVIRONMENTAL: { footerRevNo: null, footerDateEffective: null },
      STERILITY: {
        footerRevNo: 'Rev-01',
        footerDateEffective: new Date('2026-03-10T12:00:00.000Z'),
      },
      APE: {
        footerRevNo: 'Rev-00',
        footerDateEffective: new Date('2026-07-10T12:00:00.000Z'),
      },
    } as const;

    if (formType === 'ENVIRONMENTAL') {
      for (const key of Object.keys(rest))
        if (!['client', 'dateSent', 'samples', 'comments'].includes(key))
          delete rest[key];
      rest.samples = normalizeEnvironmentalSamples(rest.samples ?? []);
    }
    const footerDefaults = FOOTER_BY_FORM_TYPE[formType as MicroFormType];

    const created = await this.prisma.report.create({
      data: {
        clientCode,
        formType,
        formNumber,
        prefix,
        status: 'DRAFT',
        createdBy: user.userId,
        updatedBy: user.userId,
        [relationKey]: {
          create: this._coerce({
            ...rest,
            footerRevNo: footerDefaults.footerRevNo,
            footerDateEffective: footerDefaults.footerDateEffective,
          }),
        },
      },
      include: {
        microMix: true,
        microMixWater: true,
        sterility: true,
        environmental: true,
        ape: true,
      },
    });

    await this.prisma.auditTrail.create({
      data: {
        action: 'FORM_NUMBER_ASSIGNED',
        entity: created.formType,
        entityId: created.id,
        userId: user.userId,
        role: user.role,
        ipAddress: getRequestContext()?.ip ?? null,
        clientCode: created.clientCode ?? null,
        formNumber: created.formNumber,
        reportNumber: created.reportNumber ?? null,
        formType: created.formType,
        details: `Assigned form number ${created.formNumber}`,
        changes: {
          formNumber: created.formNumber,
        },
      },
    });

    await this.dashboardSync.syncMicroReport(created.id);

    const flat = flattenReport(created);
    const response = await this.addCreatorName(flat);

    this.reportsGateway.notifyReportCreated(
      created.formType === 'ENVIRONMENTAL'
        ? { id: created.id, formType: created.formType }
        : response,
    );

    return response;
  }

  // async get(id: string) {
  //   const r = await this.prisma.report.findUnique({
  //     where: { id },
  //     include: {
  //       microMix: true,
  //       microMixWater: true,
  //       sterility: true,
  //       ape: true,
  //       apeValidationReport: true,
  //       apeReport: true,
  //       attachments: true,
  //       statusHistory: true,
  //     },
  //   });
  //   if (!r) throw new NotFoundException('Report not found');
  //   return flattenReport(r);
  // }

  async get(id: string, actor?: { role: UserRole; clientCode?: string }) {
    const r = await this.prisma.report.findUnique({
      where: { id },
      include: {
        microMix: true,
        microMixWater: true,
        sterility: true,
        environmental: true,
        ape: true,
        apeValidationReport: true,
        apeReport: true,
        attachments: true,
        statusHistory: true,
      },
    });

    if (!r) {
      throw new NotFoundException('Report not found');
    }
    this.assertLegacyReport(r);
    assertEnvironmentalAccess(actor, r);
    if (r.formType === 'ENVIRONMENTAL') {
      const attachments = r.attachments
        .filter(
          (a) =>
            !a.deletedAt &&
            (actor?.role === 'CLIENT'
              ? ['ALL', 'CLIENT_ONLY'].includes(a.visibility)
              : a.visibility !== 'CLIENT_ONLY'),
        )
        .map((a) => ({
          id: a.id,
          filename: a.filename,
          kind: a.kind,
          visibility: a.visibility,
          createdAt: a.createdAt,
        }));
      return this.addCreatorName({ ...flattenReport(r), attachments });
    }
    const flat = flattenReport(r);

    return this.addCreatorName(flat);
  }

  async updateLabReportDraft(
    user: { userId: string; role: UserRole; clientCode?: string },
    id: string,
    current: any,
    patchIn: any,
  ) {
    if (!['MICRO', 'MC', 'ADMIN', 'SYSTEMADMIN'].includes(user.role)) {
      throw new ForbiddenException('Not allowed to update lab report');
    }

    const {
      reason: _reasonFromBody,
      eSignPassword: _pwdFromBody,
      expectedVersion,
      ...patch
    } = { ...patchIn };

    assertApeChildFieldPermissions(user.role, patch);

    if (
      !['ADMIN', 'SYSTEMADMIN'].includes(user.role) &&
      typeof expectedVersion !== 'number'
    ) {
      throw new BadRequestException('expectedVersion is required');
    }

    const { base, details } = splitPatch(this._coerce(patch));

    const baseRes = await this.prisma.report.updateMany({
      where: {
        id,
        ...(typeof expectedVersion === 'number'
          ? { version: expectedVersion }
          : {}),
      },
      data: {
        ...base,
        updatedBy: user.userId,
        version: { increment: 1 },
      },
    });

    if (typeof expectedVersion === 'number' && baseRes.count === 0) {
      throw new ConflictException({
        code: 'CONFLICT',
        message:
          'This report was updated by someone else. Please reload and try again.',
        expectedVersion,
        currentVersion: current.version,
      });
    }

    await updateLabReportDetailsByType(
      this.prisma,
      current.reportType,
      id,
      details,
    );

    const updated = await this.prisma.report.findUnique({
      where: { id },
      include: {
        microMix: true,
        microMixWater: true,
        sterility: true,
        environmental: true,
        ape: true,
        apeValidationReport: true,
        apeReport: true,
      },
    });

    if (!updated) throw new NotFoundException('Report not found after update');

    const flat = flattenReport(updated);
    const response = await this.addCreatorName(flat);

    this.reportsGateway.notifyReportUpdate(response);

    return response;
  }

  async update(
    user: { userId: string; role: UserRole; clientCode?: string },
    id: string,
    patchIn: any,
  ) {
    const current = await this.prisma.report.findUnique({
      where: { id },
      include: {
        microMix: true,
        microMixWater: true,
        sterility: true,
        environmental: true,
        ape: true,
      },
    });
    if (!current) throw new NotFoundException('Report not found');
    this.assertLegacyReport(current);
    assertEnvironmentalAccess(user, current);
    if (
      patchIn?.formType === 'ENVIRONMENTAL' &&
      current.formType !== 'ENVIRONMENTAL'
    )
      throw new BadRequestException(
        'Cannot convert existing report to Environmental',
      );
    if (
      patchIn?.formType === FormType.SYSTEM_SUITABILITY ||
      patchIn?.reportType === ReportType.SYSTEM_SUITABILITY_REPORT
    )
      throw new BadRequestException(
        'Cannot change a legacy report to System Suitability',
      );

    if (current.reportType) {
      return this.updateLabReportDraft(user, id, current, patchIn);
    }

    // LOCK guard
    if (
      (current.status === 'LOCKED' || current.status === 'VOID') &&
      !['ADMIN', 'SYSTEMADMIN', 'QA'].includes(user.role)
    ) {
      throw new ForbiddenException('Report is locked/void');
    }

    const ctx = getRequestContext() || {};
    const {
      reason: _reasonFromBody,
      eSignPassword: _pwdFromBody,
      expectedVersion,
      workflowReturnStatus,
      previousStatus,
      ...patch
    } = { ...patchIn };

    if (
      !['ADMIN', 'SYSTEMADMIN'].includes(user.role) &&
      typeof expectedVersion !== 'number'
    ) {
      throw new BadRequestException('expectedVersion is required');
    }

    // ---------------------------------------------------------
    // FIELD / DRAFT PERMISSIONS
    // ---------------------------------------------------------

    const fieldKeys = Object.keys(patch).filter((f) => f !== 'status');
    if (current.formType === 'ENVIRONMENTAL') {
      const before = pickDetails(current);
      if (typeof expectedVersion !== 'number')
        throw new BadRequestException('expectedVersion is required');
      if (['LOCKED', 'VOID', 'APPROVED'].includes(current.status))
        throw new ForbiddenException('Environmental submission is read-only');
      assertEnvironmentalPatch(user.role, current.status, before, patch);
      if (
        patch.status &&
        ![
          'DRAFT',
          'UNDER_DRAFT_REVIEW',
          'SUBMITTED_BY_CLIENT',
          'UNDER_TESTING_REVIEW',
          'CHANGE_REQUESTED',
          'CORRECTION_REQUESTED',
          'UNDER_CHANGE_UPDATE',
          'UNDER_CORRECTION_UPDATE',
        ].includes(patch.status)
      )
        throw new BadRequestException(
          'Environmental report design is not yet enabled for release',
        );
      if (patch.status === 'SUBMITTED_BY_CLIENT')
        validateEnvironmentalSubmission({ ...before, ...patch });
      if (
        (patch.status === 'UNDER_CHANGE_UPDATE' &&
          current.status !== 'CHANGE_REQUESTED') ||
        (patch.status === 'UNDER_CORRECTION_UPDATE' &&
          current.status !== 'CORRECTION_REQUESTED')
      )
        throw new BadRequestException('No matching request to approve');
      if (['CHANGE_REQUESTED', 'CORRECTION_REQUESTED'].includes(patch.status)) {
        if (
          !['SUBMITTED_BY_CLIENT', 'UNDER_TESTING_REVIEW'].includes(
            current.status,
          ) ||
          !Array.isArray(before.corrections) ||
          !before.corrections.some((c: any) => c.status === 'OPEN')
        )
          throw new BadRequestException('Select correction fields first');
        if (
          (workflowReturnStatus && workflowReturnStatus !== current.status) ||
          (previousStatus && previousStatus !== current.status)
        )
          throw new BadRequestException('Invalid correction return status');
      }
    }

    const isDraftLike =
      current.status === 'DRAFT' || current.status === 'UNDER_DRAFT_REVIEW';

    const clientMayEditDraft = user.role === 'CLIENT' && isDraftLike;

    /*
     * ---------------------------------------------------------
     * INTERNAL "CREATE FOR CLIENT" DRAFT
     * ---------------------------------------------------------
     *
     * When ADMIN / SYSTEMADMIN creates the form, createDraft()
     * already writes a FORM_NUMBER_ASSIGNED audit record with
     * the real internal role.
     *
     * Use that audit record to identify an internally-created
     * client submission instead of relying only on createdBy.
     */
    let internallyCreatedClientDraft = false;

    if (isDraftLike && (user.role === 'ADMIN' || user.role === 'SYSTEMADMIN')) {
      const creationAudit = await this.prisma.auditTrail.findFirst({
        where: {
          entityId: current.id,
          action: 'FORM_NUMBER_ASSIGNED',
          role: {
            in: ['ADMIN', 'SYSTEMADMIN'],
          },
        },
        select: {
          id: true,
          userId: true,
          role: true,
        },
      });

      internallyCreatedClientDraft = !!creationAudit;
    }

    /*
     * ADMIN / SYSTEMADMIN may act with CLIENT submission
     * permissions only for a draft originally created internally.
     */
    const internalCreatorMayActAsClient =
      (user.role === 'ADMIN' || user.role === 'SYSTEMADMIN') &&
      isDraftLike &&
      internallyCreatedClientDraft;

    /*
     * Preserve your existing SYSTEMADMIN behavior.
     */
    const systemAdminMayEditDraft = user.role === 'SYSTEMADMIN' && isDraftLike;

    /*
     * Permission role is ONLY for the workflow permission check.
     *
     * Audit records still use the real authenticated role:
     * ADMIN / SYSTEMADMIN.
     */
    const permissionRole: UserRole = internalCreatorMayActAsClient
      ? 'CLIENT'
      : user.role;

    /*
     * Internal create-for-client drafts must only accept
     * CLIENT submission fields.
     */
    if (internalCreatorMayActAsClient) {
      const bad =
        current.formType === 'ENVIRONMENTAL'
          ? fieldKeys.filter((f) => !environmentalFieldAllowed('CLIENT', f))
          : allowedForRole('CLIENT', fieldKeys);

      if (bad.length) {
        throw new ForbiddenException(
          `You cannot edit client submission fields: ${bad.join(', ')}`,
        );
      }
    } else if (!clientMayEditDraft && !systemAdminMayEditDraft) {
      const bad =
        current.formType === 'ENVIRONMENTAL'
          ? fieldKeys.filter((f) => !environmentalFieldAllowed(user.role, f))
          : allowedForRole(user.role, fieldKeys);

      if (bad.length) {
        throw new ForbiddenException(`You cannot edit: ${bad.join(', ')}`);
      }
    }

    const transitions = transitionsFor(current.formType);

    if (fieldKeys.length > 0) {
      const transition = transitions[current.status];

      if (!transition) {
        throw new BadRequestException(
          `No transition config for status: ${current.status} (formType: ${current.formType})`,
        );
      }

      if (!transition.canEdit.includes(permissionRole)) {
        throw new ForbiddenException(
          `Role ${user.role} cannot edit report in status ${current.status}`,
        );
      }
    }

    // reason for critical fields
    const touchingCritical = Object.keys(patchIn).some((k) =>
      CRITICAL_FIELDS.has(k),
    );
    const reasonFromCtxOrBody =
      (ctx as any).reason ?? _reasonFromBody ?? patchIn?.reason;
    if (touchingCritical && !reasonFromCtxOrBody) {
      throw new BadRequestException(
        'Reason for change is required (21 CFR Part 11). Provide X-Change-Reason header or body.reason',
      );
    }

    // Split base-vs-details
    const { base, details } = splitPatch(this._coerce(patch));

    // If status is being set to SUBMITTED_BY_CLIENT, set dateSent if not already set on either current or patch
    if (patchIn.status === 'SUBMITTED_BY_CLIENT') {
      const currentDetails = pickDetails(current);

      if (!currentDetails?.dateSent && !details.dateSent) {
        details.dateSent = new Date();
      }
    }

    // handle status transitions (base.status)
    if (patchIn.status) {
      const transitions = transitionsFor(current.formType);
      const trans = transitions[current.status];

      if (!trans) {
        throw new BadRequestException(
          `No transition config for status: ${current.status} (formType: ${current.formType})`,
        );
      }

      const targetStatus = patchIn.status as ReportStatus;

      // 🔥 NEW: when request is created
      if (
        targetStatus === 'CHANGE_REQUESTED' ||
        targetStatus === 'CORRECTION_REQUESTED'
      ) {
        base.workflowReturnStatus =
          patchIn.workflowReturnStatus ??
          patchIn.previousStatus ??
          current.status; // 🔥 where to go back
        base.workflowRequestKind =
          targetStatus === 'CHANGE_REQUESTED' ? 'CHANGE' : 'CORRECTION';
        base.workflowRequestedByRole = user.role;
        base.workflowRequestedAt = new Date();
      }
      const isVoid = targetStatus === 'VOID';

      const CENTRAL_REQUEST_STATUSES: ReportStatus[] = [
        'CHANGE_REQUESTED',
        'CORRECTION_REQUESTED',
      ];

      const CENTRAL_UPDATE_STATUSES: ReportStatus[] = [
        'UNDER_CHANGE_UPDATE',
        'UNDER_CORRECTION_UPDATE',
      ];

      const isCentralRequestStatus =
        CENTRAL_REQUEST_STATUSES.includes(targetStatus);

      const isCentralUpdateStatus =
        CENTRAL_UPDATE_STATUSES.includes(targetStatus);

      const isCentralStatus = isCentralRequestStatus || isCentralUpdateStatus;

      if (isVoid) {
        if (current.status === 'VOID') {
          throw new BadRequestException('Report is already VOID');
        }

        const voidRule = transitions.VOID;
        const allowed: UserRole[] = (voidRule?.canSet as
          | UserRole[]
          | undefined) ?? ['ADMIN', 'SYSTEMADMIN', 'QA', 'CLIENT'];

        if (!allowed.includes(user.role)) {
          throw new ForbiddenException(`Role ${user.role} cannot VOID reports`);
        }
      } else if (isCentralStatus) {
        // ✅ use centralized rule itself, not current state's rule
        const centralRule = transitions[targetStatus];
        if (!centralRule) {
          throw new BadRequestException(
            `No transition config for centralized status: ${targetStatus}`,
          );
        }

        if (!centralRule.canSet.includes(user.role)) {
          throw new ForbiddenException(
            `Role ${user.role} cannot change status to ${targetStatus}`,
          );
        }
      } else {
        // ✅ normal workflow path
        if (!trans.canSet.includes(permissionRole)) {
          throw new ForbiddenException(
            `Role ${user.role} cannot change status from ${current.status}`,
          );
        }

        if (!trans.next.includes(targetStatus)) {
          throw new BadRequestException(
            `Invalid transition: ${current.status} → ${targetStatus}`,
          );
        }
      }

      base.status = targetStatus;
      details.status = targetStatus;

      const isReturningFromCentralizedUpdate =
        (current.status === 'UNDER_CHANGE_UPDATE' ||
          current.status === 'UNDER_CORRECTION_UPDATE') &&
        targetStatus === current.workflowReturnStatus;

      if (isReturningFromCentralizedUpdate) {
        base.workflowReturnStatus = null;
        base.workflowRequestKind = null;
        base.workflowRequestedByRole = null;
        base.workflowRequestedAt = null;
      }

      function yyyy(d: Date = new Date()): string {
        const yyyy = String(d.getFullYear());
        return yyyy; // e.g. "2410"
      }

      // Pads with a minimum of 4 digits, but grows as needed (10000 → width 5, etc.)
      function seqPad(num: number): string {
        const width = Math.max(4, String(num).length);
        return String(num).padStart(width, '0');
      }

      // Assign report number when lab work starts
      if (
        patchIn.status &&
        !current.reportNumber &&
        shouldAssignReportNumber(current.formType, patchIn.status)
      ) {
        const deptLetter = getDeptLetterForForm(current.formType); // OM for MICRO + STERILITY, BC for chemistry
        const seq = await this.prisma.labReportSequence.upsert({
          where: { department: deptLetter },
          update: { lastNumber: { increment: 1 } },
          create: { department: deptLetter, lastNumber: 1 },
        });

        const actor = await this.prisma.user.findUnique({
          where: { id: user.userId },
          select: {
            name: true,
            userId: true,
            email: true,
          },
        });
        const n = seqPad(seq.lastNumber);
        base.reportNumber = `${deptLetter}-${yyyy()}${n}`;
        base.ReportnumberAssignedAt = new Date();
        base.ReportnumberAssignedBy =
          actor?.name?.trim() ||
          actor?.userId?.trim() ||
          actor?.email?.trim() ||
          'Unknown';
      }

      // e-sign requirements
      if (
        patchIn.status === 'UNDER_CLIENT_FINAL_REVIEW' ||
        patchIn.status === 'LOCKED' ||
        patchIn.status === 'VOID'
      ) {
        const password =
          _pwdFromBody ||
          (patchIn as any)?.eSignPassword ||
          (ctx as any)?.eSignPassword ||
          null;
        if (!password)
          throw new BadRequestException(
            'Electronic signature (password) is required',
          );
        await this.esign.verifyPassword(user.userId, String(password));
      }

      if (patchIn.status === 'LOCKED') {
        base.lockedAt = new Date();
      }

      base.status = patchIn.status;
      details.status = patchIn.status;

      /*
       * ---------------------------------------------------------
       * BILLING MILESTONE
       * ---------------------------------------------------------
       *
       * Must happen AFTER potential report-number assignment so
       * base.reportNumber can participate in the readiness check.
       */
      Object.assign(
        base,
        buildReportBillingMilestonePatch({
          current,
          nextStatus: patchIn.status,

          pendingReportNumber:
            base.reportNumber ?? current.reportNumber ?? null,
        }),
      );
    }

    // Commit Report, active details, and the dashboard workflow snapshot together.
    const updated = await this.prisma.$transaction(async (tx) => {
      const baseRes = await tx.report.updateMany({
        where: {
          id,
          ...(typeof expectedVersion === 'number'
            ? { version: expectedVersion }
            : {}),
        },
        data: {
          ...base,
          updatedBy: user.userId,
          version: { increment: 1 },
        },
      });

      if (baseRes.count === 0) {
        if (typeof expectedVersion === 'number') {
          throw new ConflictException({
            code: 'CONFLICT',
            message:
              'This report was updated by someone else. Please reload and try again.',
            expectedVersion,
            currentVersion: current.version,
          });
        }

        throw new NotFoundException('Report not found');
      }

      if (Object.keys(details).length > 0) {
        await updateDetailsByType(tx, current.formType, id, details);
      }

      if (current.formType === 'ENVIRONMENTAL' && fieldKeys.length) {
        const old = pickDetails(current);
        await tx.auditTrail.create({
          data: {
            action: 'REPORT_UPDATED',
            entity: current.formType,
            entityId: id,
            userId: user.userId,
            role: user.role,
            ipAddress: (ctx as any).ip ?? null,
            clientCode: current.clientCode,
            formNumber: current.formNumber,
            reportNumber: current.reportNumber,
            formType: current.formType,
            details: String(
              reasonFromCtxOrBody || 'Saving Environmental submission',
            ),
            changes: JSON.parse(
              JSON.stringify(
                Object.fromEntries(
                  fieldKeys.map((k) => [
                    k,
                    { old: old?.[k] ?? null, new: details[k] ?? null },
                  ]),
                ),
              ),
            ),
          },
        });
      }
      await this.syncDashboardRootInsideTransaction(tx, id);

      const result = await tx.report.findUnique({
        where: { id },
        include: {
          microMix: true,
          microMixWater: true,
          sterility: true,
          environmental: true,
          ape: true,
        },
      });

      if (!result) {
        throw new NotFoundException('Report not found after update');
      }

      return result;
    });

    if (!current.reportNumber && updated.reportNumber) {
      await this.prisma.auditTrail.create({
        data: {
          action: 'REPORT_NUMBER_ASSIGNED',
          entity: current.formType,
          entityId: current.id,
          userId: user.userId,
          role: user.role,
          ipAddress: getRequestContext()?.ip ?? null,
          clientCode: current.clientCode ?? null,
          formNumber: current.formNumber,
          reportNumber: updated.reportNumber,
          formType: current.formType,
          details: `Assigned report number ${updated.reportNumber}`,
          changes: {
            formNumber: current.formNumber,
            reportNumber: updated.reportNumber,
          },
        },
      });
    }

    const prevStatus = String(current.status);

    if (patchIn.status && prevStatus !== String(patchIn.status)) {
      const ctx = getRequestContext() || {};
      const reason =
        (ctx as any)?.reason ?? _reasonFromBody ?? patchIn?.reason ?? null;

      await this.logStatusChange({
        reportId: current.id,
        clientCode: current.clientCode ?? null,
        formType: current.formType,
        formNumber: current.formNumber,
        reportNumber: updated.reportNumber ?? current.reportNumber ?? null,
        from: current.status,
        to: patchIn.status,
        reason,
        actorUserId: user.userId,
        actorRole: user.role,
      });
    }

    // Keep the dashboard copy aligned with the root report before returning.
    await this.dashboardSync.syncMicroReportAndVerify(id);

    if (patchIn.status) {
      this.reportsGateway.notifyStatusChange(id, patchIn.status);
    } else {
      this.reportsGateway.notifyReportUpdate(
        updated.formType === 'ENVIRONMENTAL'
          ? { id: updated.id, formType: updated.formType }
          : updated,
      );
    }

    if (patchIn.status && prevStatus !== String(patchIn.status)) {
      await this.syncWorkflowReminderSafe({
        reportId: updated.id,
        formType: updated.formType,
        formNumber: updated.formNumber,
        clientCode: updated.clientCode,

        newStatus: String(updated.status),

        requestKind: updated.workflowRequestKind,

        requestedByRole: updated.workflowRequestedByRole,
      });
    }

    if (patchIn.status && prevStatus !== String(patchIn.status)) {
      const slug =
        current.formType === 'MICRO_MIX'
          ? 'micro-mix'
          : current.formType === 'MICRO_MIX_WATER'
            ? 'micro-mix-water'
            : current.formType === 'STERILITY'
              ? 'sterility'
              : current.formType === 'ENVIRONMENTAL'
                ? 'environmental'
                : current.formType === 'APE'
                  ? 'ape'
                  : 'micro-mix';

      const clientCode = current.clientCode ?? null;
      const clientName = pickDetails(current)?.client ?? '-';

      try {
        await this.reportNotifications.onStatusChanged({
          formType: current.formType,
          reportId: current.id,
          formNumber: current.formNumber,
          clientName,
          clientCode,
          oldStatus: prevStatus,
          newStatus: String(patchIn.status),
          reportUrl: `${process.env.APP_URL}/reports/${slug}/${current.id}`,
          actorUserId: user.userId,
        });
      } catch (error: any) {
        this.logger.error(
          `Report ${id} status changed from ${prevStatus} to ${String(
            patchIn.status,
          )}, but notification delivery failed: ${error?.message ?? error}`,
          error?.stack,
        );
      }
    }

    const flat = flattenReport(updated);
    return this.addCreatorName(flat);
  }
  private async logStatusChange(args: {
    reportId: string;
    clientCode: string | null;
    formType: FormType;
    formNumber: string;
    reportNumber: string | null;
    from: ReportStatus;
    to: ReportStatus;
    reason: string | null;
    actorUserId: string;
    actorRole: UserRole;
  }) {
    const ctx = getRequestContext();

    // optional bypass
    if (ctx?.skipAudit) return;

    await this.prisma.$transaction([
      // Status history (your dedicated table)
      this.prisma.statusHistory.create({
        data: {
          reportId: args.reportId,
          from: args.from,
          to: args.to,
          reason: args.reason ?? null,
          userId: args.actorUserId,
          role: args.actorRole,
          ipAddress: ctx?.ip ?? null,
        },
      }),

      // Audit trail (what your Audit page reads)
      this.prisma.auditTrail.create({
        data: {
          action: 'STATUS_CHANGE',
          entity: args.formType, // OR "REPORT" if you want one entity name for all
          entityId: args.reportId,
          userId: args.actorUserId,
          role: args.actorRole,
          ipAddress: ctx?.ip ?? null,
          clientCode: args.clientCode ?? null,
          details: args.reason
            ? `Status changed: ${args.from} → ${args.to} | reason: ${args.reason}`
            : `Status changed: ${args.from} → ${args.to}`,
          changes: {
            from: args.from,
            to: args.to,
            reason: args.reason ?? null,
            formNumber: args.formNumber,
            reportNumber: args.reportNumber ?? null,
          },
          formNumber: args.formNumber,
          reportNumber: args.reportNumber ?? null,
          formType: args.formType,
        },
      }),
    ]);
  }

  private async logCorrectionAudit(args: {
    reportId: string;
    clientCode: string | null;
    formType: FormType;
    formNumber: string;
    reportNumber: string | null;
    actorUserId: string;
    actorRole: UserRole;
    action:
      | 'CORRECTION_CREATED'
      | 'CORRECTION_RESOLVED'
      | 'CORRECTION_RESOLVED_ALL';
    details: string;
    changes?: Record<string, any> | null;
  }) {
    const ctx = getRequestContext();
    if (ctx?.skipAudit) return;

    await this.prisma.auditTrail.create({
      data: {
        action: args.action,
        entity: args.formType,
        entityId: args.reportId,
        userId: args.actorUserId,
        role: args.actorRole,
        ipAddress: ctx?.ip ?? null,
        clientCode: args.clientCode ?? null,
        details: args.details,
        changes: args.changes ?? {},
        formNumber: args.formNumber,
        reportNumber: args.reportNumber ?? null,
        formType: args.formType,
      },
    });
  }

  // async updateStatus(
  //   user: { userId: string; role: UserRole; clientCode?: string },
  //   id: string,
  //   status: ReportStatus,
  // ) {
  //   return this.update(user, id, { status });
  // }

  async updateStatus(
    user: { userId: string; role: UserRole; clientCode?: string },
    id: string,
    body: {
      status: ReportStatus;
      reason?: string;
      eSignPassword?: string;
      expectedVersion?: number;
    },
  ) {
    return this.update(user, id, body);
  }

  async changeStatus(
    user: { userId: string; role: UserRole; clientCode?: string },
    id: string,
    input: ChangeStatusInput,
  ) {
    // IMPORTANT: use prisma findUnique so we have base + details
    const current = await this.prisma.report.findUnique({
      where: { id },
      include: {
        microMix: true,
        microMixWater: true,
        sterility: true,
        environmental: true,
        ape: true,
      },
    });
    if (!current) throw new NotFoundException('Report not found');
    this.assertLegacyReport(current);

    assertEnvironmentalAccess(user, current);
    if (current.formType === 'ENVIRONMENTAL')
      throw new BadRequestException(
        'Use the Environmental submission status action',
      );
    const prevStatus = current.status;

    if (!['ADMIN', 'SYSTEMADMIN', 'QA', 'MICRO', 'MC'].includes(user.role)) {
      throw new ForbiddenException(
        'Only ADMIN/SYSTEMADMIN/QA/MICRO/MC can Change Status this directly',
      );
    }

    const target: ReportStatus =
      typeof input === 'string' ? input : input.status;
    if (!target) throw new BadRequestException('Status is required');

    const ctx = getRequestContext() || {};

    const reason =
      typeof input === 'string'
        ? (ctx as any)?.reason
        : (input.reason ?? (ctx as any)?.reason);

    const eSignPassword =
      typeof input === 'string'
        ? (ctx as any)?.eSignPassword
        : (input.eSignPassword ?? (ctx as any)?.eSignPassword);

    if (!reason) {
      throw new BadRequestException(
        'Reason for change is required (21 CFR Part 11). Provide X-Change-Reason header or body.reason',
      );
    }

    // ✅ e-sign rules (keep your existing rule)
    const skipESign = target === 'UNDER_FINAL_TESTING_REVIEW';
    if (!skipESign) {
      if (!eSignPassword) {
        throw new BadRequestException(
          'Electronic Signature (password) is required for status changes',
        );
      }
      await this.esign.verifyPassword(user.userId, String(eSignPassword));
    }

    const transitions = transitionsFor(current.formType);
    const trans = transitions[prevStatus];

    if (!trans) {
      throw new BadRequestException(
        `No transition config for status: ${prevStatus} (formType: ${current.formType})`,
      );
    }

    const isVoid = target === 'VOID';
    const isCentralApprovalStatus =
      target === 'UNDER_CHANGE_UPDATE' || target === 'UNDER_CORRECTION_UPDATE';

    if (isCentralApprovalStatus) {
      const approvalRule = transitions[target];
      const approvalCanSet = approvalRule?.canSet as UserRole[] | undefined;

      if (!approvalCanSet?.includes(user.role)) {
        throw new ForbiddenException(
          `Only ADMIN, SYSTEMADMIN, or QA can approve ${target}`,
        );
      }
    }

    if (isVoid) {
      if (prevStatus === 'VOID') {
        throw new BadRequestException('Report is already VOID');
      }
      const voidRule = transitions.VOID;

      // ✅ force the array element type to be UserRole
      const allowed: UserRole[] = (voidRule?.canSet as
        | UserRole[]
        | undefined) ?? ['ADMIN', 'SYSTEMADMIN', 'QA', 'CLIENT'];

      if (!allowed.includes(user.role)) {
        throw new ForbiddenException(`Role ${user.role} cannot VOID reports`);
      }
    }

    const patch: any = { status: target };

    // Preserve the original requester and request type for approval routing.
    if (target === 'CHANGE_REQUESTED' || target === 'CORRECTION_REQUESTED') {
      patch.workflowReturnStatus = current.status;
      patch.workflowRequestKind =
        target === 'CHANGE_REQUESTED' ? 'CHANGE' : 'CORRECTION';
      patch.workflowRequestedByRole = user.role;
      patch.workflowRequestedAt = new Date();
    }

    // Clear centralized workflow metadata only when returning to the
    // original status after the requested update is completed.
    if (
      (current.status === 'UNDER_CHANGE_UPDATE' ||
        current.status === 'UNDER_CORRECTION_UPDATE') &&
      target === current.workflowReturnStatus
    ) {
      patch.workflowReturnStatus = null;
      patch.workflowRequestKind = null;
      patch.workflowRequestedByRole = null;
      patch.workflowRequestedAt = null;
    }

    // ✅ assign report number same behavior as update()
    function yyyy(d: Date = new Date()): string {
      return String(d.getFullYear());
    }
    function seqPad(num: number): string {
      const width = Math.max(4, String(num).length);
      return String(num).padStart(width, '0');
    }

    if (
      !current.reportNumber &&
      shouldAssignReportNumber(current.formType, target)
    ) {
      const deptLetter = getDeptLetterForForm(current.formType);
      const seq = await this.prisma.labReportSequence.upsert({
        where: { department: deptLetter },
        update: { lastNumber: { increment: 1 } },
        create: { department: deptLetter, lastNumber: 1 },
      });

      const actor = await this.prisma.user.findUnique({
        where: { id: user.userId },
        select: {
          name: true,
          userId: true,
          email: true,
        },
      });
      patch.reportNumber = `${deptLetter}-${yyyy()}${seqPad(seq.lastNumber)}`;
      patch.ReportnumberAssignedAt = new Date();
      patch.ReportnumberAssignedBy =
        actor?.name?.trim() ||
        actor?.userId?.trim() ||
        actor?.email?.trim() ||
        'Unknown';
    }

    // ✅ apply lock timestamp
    if (target === 'LOCKED') patch.lockedAt = new Date();

    const updated = await this.prisma.$transaction(async (tx) => {
      await tx.report.update({
        where: { id },
        data: {
          ...patch,
          updatedBy: user.userId,
          version: { increment: 1 },
        },
      });

      await updateDetailsByType(tx, current.formType, id, {
        status: target,
      });

      await this.syncDashboardRootInsideTransaction(tx, id);

      const result = await tx.report.findUnique({
        where: { id },
        include: {
          microMix: true,
          microMixWater: true,
          sterility: true,
          environmental: true,
          ape: true,
        },
      });

      if (!result) {
        throw new NotFoundException('Report not found after status update');
      }

      return result;
    });

    // ✅ NOW log status change (StatusHistory + AuditTrail)
    if (prevStatus !== target) {
      await this.logStatusChange({
        reportId: current.id,
        clientCode: current.clientCode ?? null,
        formType: current.formType,
        formNumber: current.formNumber,
        reportNumber: updated.reportNumber ?? current.reportNumber ?? null,
        from: prevStatus,
        to: target,
        reason: reason ?? null,
        actorUserId: user.userId,
        actorRole: user.role,
      });
    }

    await this.dashboardSync.syncMicroReportAndVerify(id);

    // ✅ notify websocket
    this.reportsGateway.notifyStatusChange(id, target);

    if (prevStatus !== target) {
      await this.syncWorkflowReminderSafe({
        reportId: updated.id,
        formType: updated.formType,
        formNumber: updated.formNumber,
        clientCode: updated.clientCode,

        newStatus: String(updated.status),

        requestKind: updated.workflowRequestKind,

        requestedByRole: updated.workflowRequestedByRole,
      });
    }

    if (prevStatus !== target) {
      const slug =
        current.formType === 'MICRO_MIX'
          ? 'micro-mix'
          : current.formType === 'MICRO_MIX_WATER'
            ? 'micro-mix-water'
            : current.formType === 'STERILITY'
              ? 'sterility'
              : current.formType === 'APE'
                ? 'ape'
                : 'micro-mix';

      const clientName = pickDetails(current)?.client ?? '-';

      try {
        await this.reportNotifications.onStatusChanged({
          formType: current.formType,
          reportId: current.id,
          formNumber: current.formNumber,
          clientName,
          clientCode: current.clientCode ?? null,
          oldStatus: String(prevStatus),
          newStatus: String(target),
          reportUrl: `${process.env.APP_URL}/reports/${slug}/${current.id}`,
          actorUserId: user.userId,
        });
      } catch (error: any) {
        this.logger.error(
          `Report ${id} status changed from ${String(
            prevStatus,
          )} to ${String(target)}, but notification delivery failed: ${
            error?.message ?? error
          }`,
          error?.stack,
        );
      }
    }

    const flat = flattenReport(updated);
    return this.addCreatorName(flat);
  }

  async findAll(actor?: { role: UserRole; clientCode?: string }) {
    const rows = await this.prisma.report.findMany({
      where: { formType: { not: FormType.SYSTEM_SUITABILITY } },
      orderBy: { createdAt: 'desc' },
      include: {
        microMix: true,
        microMixWater: true,
        sterility: true,
        environmental: true,
        ape: true,
      },
    });
    return rows
      .filter((r) => {
        if (r.formType !== 'ENVIRONMENTAL') return true;
        try {
          assertEnvironmentalAccess(actor, r);
          return true;
        } catch {
          return false;
        }
      })
      .map(flattenReport);
  }

  // ----------------------------
  // Coerce dates and JSON (unchanged)
  // ----------------------------
  private _coerce(obj: any) {
    const copy = { ...obj };
    const dateKeys = [
      'dateSent',
      'manufactureDate',
      'samplingDate',
      'dateTested',
      'preliminaryResultsDate',
      'dateCompleted',
      'testedDate',
      'reviewedDate',
    ];
    for (const k of dateKeys) {
      if (!(k in copy)) continue;

      if (copy[k] === '' || copy[k] === null) {
        copy[k] = null;
      } else if (typeof copy[k] === 'string') {
        const d = new Date(copy[k]);
        copy[k] = !isNaN(d.getTime()) ? d : null;
      }
    }
    if (copy.pathogens && typeof copy.pathogens !== 'object') {
      try {
        copy.pathogens = JSON.parse(copy.pathogens);
      } catch {}
    }
    return copy;
  }

  // POST /reports/:id/corrections
  async createCorrections(
    user: { userId: string; role: UserRole; clientCode?: string },
    id: string,
    body: {
      items: {
        fieldKey: string;
        message: string;
        oldValue?: any;
        recipientSide?: CorrectionRecipientSide | null;
      }[];
      targetStatus?: ReportStatus;
      reason?: string;
      expectedVersion?: number;
      previousStatus?: ReportStatus;
      workflowReturnStatus?: ReportStatus;
      recipientSide?: CorrectionRecipientSide | null;
    },
  ) {
    if (!body.items?.length) {
      throw new BadRequestException(
        'At least one correction item is required.',
      );
    }

    const report = await this.prisma.report.findUnique({
      where: { id },
      include: {
        microMix: true,
        microMixWater: true,
        sterility: true,
        environmental: true,
        ape: true,
      },
    });
    if (!report) throw new NotFoundException('Report not found');
    this.assertLegacyReport(report);

    const mayRequest = [
      'FRONTDESK',
      'MICRO',
      'CHEMISTRY',
      'MC',
      'QA',
      'ADMIN',
      'SYSTEMADMIN',
      'CLIENT',
    ] as const;
    if (!mayRequest.includes(user.role))
      throw new ForbiddenException('Not allowed');

    assertEnvironmentalAccess(user, report);
    const d = pickDetails(report);
    if (report.formType === 'ENVIRONMENTAL') {
      if (
        !['SUBMITTED_BY_CLIENT', 'UNDER_TESTING_REVIEW'].includes(
          report.status,
        ) ||
        !['CHANGE_REQUESTED', 'CORRECTION_REQUESTED'].includes(
          String(body.targetStatus),
        ) ||
        body.expectedVersion !== report.version ||
        (body.workflowReturnStatus ?? body.previousStatus ?? report.status) !==
          report.status
      )
        throw new BadRequestException(
          'Invalid or stale Environmental correction request',
        );
      if (
        ![
          'CLIENT',
          'MICRO',
          'MC',
          'ADMIN',
          'QA',
          'SYSTEMADMIN',
          'FRONTDESK',
        ].includes(user.role) ||
        body.items.some(
          (it) =>
            !environmentalCorrectionKey(d, it.fieldKey) ||
            !String(it.message ?? '').trim(),
        )
      )
        throw new BadRequestException('Invalid Environmental correction field');
      body.items = body.items.map((it) => ({
        ...it,
        oldValue: JSON.parse(
          JSON.stringify(environmentalValue(d, it.fieldKey) ?? null),
        ),
      }));
    }
    if (!d)
      throw new BadRequestException('Details row missing for this report');

    const nowIso = new Date().toISOString();
    const existing = this._getCorrectionsArray(d);

    const requestRecipientSide = body.recipientSide ?? null;

    const toAdd = body.items.map((it) => ({
      id: randomUUID(),
      fieldKey: it.fieldKey,
      message: it.message,
      status: 'OPEN' as const,
      requestedByUserId: user.userId,
      requestedByRole: user.role,
      createdAt: nowIso,
      oldValue: it.oldValue ?? null,

      recipientSide: it.recipientSide ?? requestRecipientSide,

      resolvedAt: null as string | null,
      resolvedByUserId: null as string | null,
      resolvedByRole: null as UserRole | null,
      resolutionNote: null as string | null,
    }));
    const nextCorrections = [...existing, ...toAdd];

    await updateDetailsByType(this.prisma, report.formType, id, {
      corrections: nextCorrections,
    });
    await this.logCorrectionAudit({
      reportId: report.id,
      clientCode: report.clientCode ?? null,
      formType: report.formType,
      formNumber: report.formNumber,
      reportNumber: report.reportNumber ?? null,
      actorUserId: user.userId,
      actorRole: user.role,
      action: 'CORRECTION_CREATED',
      details: `Created ${toAdd.length} correction item(s)`,
      changes: {
        targetStatus: body.targetStatus ?? null,
        reason: body.reason ?? null,
        items: toAdd.map((c) => ({
          id: c.id,
          fieldKey: c.fieldKey,
          message: c.message,
          oldValue: c.oldValue ?? null,
          recipientSide: c.recipientSide ?? null,
          requestedByRole: c.requestedByRole,
          createdAt: c.createdAt,
        })),
      },
    });

    if (body.targetStatus) {
      await this.update(user, id, {
        status: body.targetStatus,
        reason: body.reason || 'Corrections requested',
        expectedVersion: body.expectedVersion,
        workflowReturnStatus: body.workflowReturnStatus ?? body.previousStatus,
      });
    }

    return nextCorrections;
  }

  async listCorrections(
    id: string,
    actor?: { role: UserRole; clientCode?: string },
  ) {
    const report = await this.prisma.report.findUnique({
      where: { id },
      include: {
        microMix: true,
        microMixWater: true,
        sterility: true,
        environmental: true,
        ape: true,
      },
    });
    if (!report) throw new NotFoundException('Report not found');
    this.assertLegacyReport(report);
    assertEnvironmentalAccess(actor, report);
    const d = pickDetails(report);
    return this._getCorrectionsArray(d);
  }

  async resolveCorrection(
    user: { userId: string; role: UserRole; clientCode?: string },
    id: string,
    cid: string,
    body: { resolutionNote?: string },
  ) {
    const report = await this.prisma.report.findUnique({
      where: { id },
      include: {
        microMix: true,
        microMixWater: true,
        sterility: true,
        environmental: true,
        ape: true,
      },
    });
    if (!report) throw new NotFoundException('Report not found');
    this.assertLegacyReport(report);

    const d = pickDetails(report) || { corrections: [] };
    const arr = this._getCorrectionsArray(d);
    const idx = arr.findIndex((c) => c.id === cid);
    if (idx < 0) throw new NotFoundException('Correction not found');
    assertEnvironmentalAccess(user, report);
    if (report.formType === 'ENVIRONMENTAL') {
      const correction = arr[idx];
      if (
        !['UNDER_CHANGE_UPDATE', 'UNDER_CORRECTION_UPDATE'].includes(
          report.status,
        ) ||
        correction.status !== 'OPEN'
      )
        throw new ForbiddenException(
          'Correction has not been approved or is already resolved',
        );
      if (
        !environmentalFieldAllowed(user.role, correction.fieldKey.split(':')[0])
      )
        throw new ForbiddenException('Cannot resolve this field');
      if (
        user.role !== 'SYSTEMADMIN' &&
        JSON.stringify(environmentalValue(d, correction.fieldKey) ?? null) ===
          JSON.stringify(correction.oldValue ?? null)
      )
        throw new BadRequestException(
          'Save the corrected value before resolving',
        );
      if (
        user.role === 'SYSTEMADMIN' &&
        !String(body.resolutionNote ?? '').trim()
      )
        throw new BadRequestException('Resolution reason required');
    }

    const allowedResolvers: UserRole[] = [
      'CLIENT',
      'MICRO',
      'FRONTDESK',
      'MC',
      'ADMIN',
      'QA',
      'SYSTEMADMIN',
    ];
    if (!allowedResolvers.includes(user.role)) {
      throw new ForbiddenException('Not allowed to resolve');
    }

    arr[idx] = {
      ...arr[idx],
      status: 'RESOLVED',
      resolvedAt: new Date().toISOString(),
      resolvedByUserId: user.userId,
      resolvedByRole: user.role,
      resolutionNote: body?.resolutionNote ?? null,
    };

    await updateDetailsByType(this.prisma, report.formType, id, {
      corrections: arr,
    });

    const resolvedItem = arr[idx];

    await this.logCorrectionAudit({
      reportId: report.id,
      clientCode: report.clientCode ?? null,
      formType: report.formType,
      formNumber: report.formNumber,
      reportNumber: report.reportNumber ?? null,
      actorUserId: user.userId,
      actorRole: user.role,
      action: 'CORRECTION_RESOLVED',
      details: `Resolved correction for field ${resolvedItem.fieldKey}`,
      changes: {
        correctionId: resolvedItem.id,
        fieldKey: resolvedItem.fieldKey,
        message: resolvedItem.message,
        oldValue: resolvedItem.oldValue ?? null,
        resolvedAt: resolvedItem.resolvedAt ?? null,
        resolvedByUserId: resolvedItem.resolvedByUserId ?? null,
        resolvedByRole: resolvedItem.resolvedByRole ?? null,
        resolutionNote: resolvedItem.resolutionNote ?? null,
      },
    });

    const allResolved = arr.every((c) => c.status === 'RESOLVED');

    if (
      allResolved &&
      report.workflowReturnStatus &&
      (report.status === 'UNDER_CHANGE_UPDATE' ||
        report.status === 'UNDER_CORRECTION_UPDATE' ||
        report.status === 'CHANGE_REQUESTED' ||
        report.status === 'CORRECTION_REQUESTED')
    ) {
      await this.prisma.$transaction(async (tx) => {
        await tx.report.update({
          where: { id },
          data: {
            status: report.workflowReturnStatus ?? undefined,
            workflowReturnStatus: null,
            workflowRequestKind: null,
            workflowRequestedByRole: null,
            workflowRequestedAt: null,
            updatedBy: user.userId,
            version: { increment: 1 },
          },
        });

        await updateDetailsByType(tx, report.formType, id, {
          status: report.workflowReturnStatus!,
        });

        await this.syncDashboardRootInsideTransaction(tx, id);
      });
      try {
        await this.workflowReminders.resolveForSource('REPORT', report.id);
      } catch (error: any) {
        this.logger.error(
          `Report ${report.id} reminder cancellation failed after correction resolution: ${
            error?.message ?? error
          }`,
          error?.stack,
        );
      }

      await this.dashboardSync.syncMicroReportAndVerify(id);

      await this.logCorrectionAudit({
        reportId: report.id,
        clientCode: report.clientCode ?? null,
        formType: report.formType,
        formNumber: report.formNumber,
        reportNumber: report.reportNumber ?? null,
        actorUserId: user.userId,
        actorRole: user.role,
        action: 'CORRECTION_RESOLVED_ALL',
        details: 'All correction items resolved',
        changes: {
          returnedFromStatus: report.status,
          returnedToStatus: report.workflowReturnStatus,
          totalCorrections: arr.length,
        },
      });

      await this.logStatusChange({
        reportId: report.id,
        clientCode: report.clientCode ?? null,
        formType: report.formType,
        formNumber: report.formNumber,
        reportNumber: report.reportNumber ?? null,
        from: report.status,
        to: report.workflowReturnStatus,
        reason: 'Returned to original status after all corrections resolved',
        actorUserId: user.userId,
        actorRole: user.role,
      });

      this.reportsGateway.notifyStatusChange(id, report.workflowReturnStatus);
    } else {
      this.reportsGateway.notifyReportUpdate({ id });
    }

    return { ok: true };
  }

  private async findReportOrThrow(user: any, id: string) {
    // add org/tenant scoping here if you have it on MicroMixReport
    const report = await this.prisma.report.findUnique({
      where: { id },
    });
    if (!report) throw new NotFoundException('Report not found');
    this.assertLegacyReport(report);
    assertEnvironmentalAccess(user, report);
    return report;
  }

  async addAttachment(
    user: any,
    id: string,
    file: Express.Multer.File,
    body: {
      pages?: string;
      checksum?: string;
      source?: string;
      createdBy?: string;
      kind?: string;
      meta?: Record<string, any>;
    },
  ) {
    await this.findReportOrThrow(user, id);
    const attachment = await this.attachments.create({
      reportId: id,
      file,
      kind: (body.kind as any) ?? 'OTHER',
      source: body.source ?? 'upload',
      pages: body.pages ? Number(body.pages) : undefined,
      providedChecksum: body.checksum,
      createdBy: body.createdBy ?? user?.userId ?? 'web',
      meta: typeof body.meta === 'string' ? JSON.parse(body.meta) : body.meta,
    });

    // Notify all connected dashboards after successful upload.
    this.reportsGateway.notifyReportUpdate({ id });

    return attachment;
  }

  // reports.service.ts
  async listAttachments(id: string, actor?: any) {
    const report = await this.findReportOrThrow(actor, id);
    if (report.formType === 'ENVIRONMENTAL')
      return this.prisma.attachment.findMany({
        where: {
          reportId: id,
          deletedAt: null,
          visibility: {
            in:
              actor.role === 'CLIENT'
                ? ['ALL', 'CLIENT_ONLY']
                : ['ALL', 'LAB_ONLY'],
          },
        },
        select: {
          id: true,
          filename: true,
          kind: true,
          visibility: true,
          createdAt: true,
        },
      });
    return this.attachments.listForReport(id);
  }

  private assertLegacyReport(report: {
    formType: FormType;
    reportType?: ReportType | null;
  }) {
    if (
      report.formType === FormType.SYSTEM_SUITABILITY ||
      report.reportType === ReportType.SYSTEM_SUITABILITY_REPORT
    ) {
      throw new NotFoundException(
        'Use the dedicated System Suitability endpoint',
      );
    }
  }

  private suitabilityActor(
    user: { userId: string; role: UserRole; clientCode?: string },
    ip?: string,
  ): Actor {
    if (!user?.userId || !user?.role)
      throw new UnauthorizedException('Missing authenticated user');
    return { id: user.userId, role: user.role, ipAddress: ip };
  }

  private get suitability() {
    return new SystemSuitabilityService(this.prisma);
  }

  suitabilitySources(
    user: { userId: string; role: UserRole; clientCode?: string },
    q: unknown,
    page: unknown,
    ip?: string,
  ) {
    return this.suitability.sources(this.suitabilityActor(user, ip), q, page);
  }
  suitabilitySource(
    user: { userId: string; role: UserRole; clientCode?: string },
    id: string,
    ip?: string,
  ) {
    return this.suitability.source(this.suitabilityActor(user, ip), id);
  }
  suitabilityList(
    user: { userId: string; role: UserRole; clientCode?: string },
    q: unknown,
    page: unknown,
    ip?: string,
  ) {
    return this.suitability.list(this.suitabilityActor(user, ip), q, page);
  }
  suitabilityGet(
    user: { userId: string; role: UserRole; clientCode?: string },
    id: string,
    ip?: string,
  ) {
    return this.suitability.get(this.suitabilityActor(user, ip), id);
  }
  async suitabilityAttachments(
    user: { userId: string; role: UserRole; clientCode?: string },
    id: string,
    ip?: string,
  ) {
    // Reuse the same authenticated, active lab-role check as the SYS report read.
    await this.suitability.get(this.suitabilityActor(user, ip), id);
    return this.prisma.attachment.findMany({
      where: {
        reportId: id,
        deletedAt: null,
        ...(user.role === UserRole.SYSTEMADMIN
          ? {}
          : { visibility: { in: ['ALL', 'LAB_ONLY'] } }),
      },
      select: { id: true, filename: true, kind: true, createdAt: true },
      orderBy: { createdAt: 'desc' },
    });
  }

  async suitabilityAttachmentFile(
    user: { userId: string; role: UserRole; clientCode?: string },
    id: string,
    attachmentId: string,
    ip?: string,
  ) {
    await this.suitability.get(this.suitabilityActor(user, ip), id);
    return this.attachments.streamSystemSuitability(id, attachmentId, user);
  }

  suitabilityCreate(
    user: { userId: string; role: UserRole; clientCode?: string },
    body: unknown,
    ip?: string,
  ) {
    return this.suitability.create(this.suitabilityActor(user, ip), body);
  }
  suitabilityCreateBatch(
    user: { userId: string; role: UserRole; clientCode?: string },
    body: unknown,
    ip?: string,
  ) {
    return this.suitability.createBatch(this.suitabilityActor(user, ip), body);
  }
  suitabilityUpdate(
    user: { userId: string; role: UserRole; clientCode?: string },
    id: string,
    body: unknown,
    ip?: string,
  ) {
    return this.suitability.update(this.suitabilityActor(user, ip), id, body);
  }
  suitabilitySign(
    user: { userId: string; role: UserRole; clientCode?: string },
    id: string,
    body: unknown,
    ip?: string,
  ) {
    return this.clientLabRelease.sign(user, 'SYS', id, body, ip);
  }
  // Client release endpoints: existing ReportsModule, isolated from lab-only reads.
  private get clientLabRelease() {
    return new ClientLabReleaseOperations(
      this.prisma,
      this.storage,
      this.esign,
    );
  }

  clientLabReleaseState(user: ClientReleaseActor, kind: string, id: string) {
    return this.clientLabRelease.state(user, kind, id);
  }
  clientLabReleasePublish(
    user: ClientReleaseActor,
    kind: string,
    id: string,
    body: any,
    ip?: string,
  ) {
    return this.clientLabRelease.release(user, kind, id, body, ip);
  }
  clientLabReleaseRevoke(
    user: ClientReleaseActor,
    kind: string,
    id: string,
    body: any,
    ip?: string,
  ) {
    return this.clientLabRelease.revoke(user, kind, id, body, ip);
  }
  clientLabReleaseRead(user: ClientReleaseActor, kind: string, id: string) {
    return this.clientLabRelease.read(user, kind, id);
  }
  clientLabReleaseFile(
    user: ClientReleaseActor,
    kind: string,
    id: string,
    attId: string,
  ) {
    return this.clientLabRelease.file(user, kind, id, attId);
  }

  // Identification Report: same module, isolated from legacy and SYS workflows.
  private get identification() {
    return new IdentificationReportOperations(this.prisma, this.storage);
  }

  identificationSources(user: IdentificationActor, q: unknown, page: unknown) {
    return this.identification.sources(user, q, page);
  }

  identificationList(user: IdentificationActor, q: unknown, page: unknown) {
    return this.identification.list(user, q, page);
  }

  identificationGet(user: IdentificationActor, id: string) {
    return this.identification.get(user, id);
  }

  identificationCreate(user: IdentificationActor, body: unknown, ip?: string) {
    return this.identification.create(user, body, ip);
  }

  identificationUpdate(
    user: IdentificationActor,
    id: string,
    body: unknown,
    ip?: string,
  ) {
    return this.identification.update(user, id, body, ip);
  }

  identificationSign(
    user: IdentificationActor,
    id: string,
    body: unknown,
    ip?: string,
  ) {
    return this.clientLabRelease.sign(user, 'ID', id, body, ip);
  }

  identificationAttachments(user: IdentificationActor, id: string) {
    return this.identification.attachments(user, id);
  }

  identificationAttachmentFile(
    user: IdentificationActor,
    id: string,
    attId: string,
  ) {
    return this.identification.attachmentFile(user, id, attId);
  }

  identificationUpload(
    user: IdentificationActor,
    id: string,
    file: Express.Multer.File,
    expectedVersion: unknown,
    ip?: string,
  ) {
    return this.identification.upload(user, id, file, expectedVersion, ip);
  }
}

// Dedicated System Suitability implementation (isolated from legacy workflows).
type Actor = { id: string; role: UserRole; ipAddress?: string };
const READ_ROLES: readonly UserRole[] = [
  UserRole.SYSTEMADMIN,
  UserRole.ADMIN,
  UserRole.MICRO,
  UserRole.MC,
  UserRole.QA,
];
const WRITE_ROLES: readonly UserRole[] = [
  UserRole.SYSTEMADMIN,
  UserRole.ADMIN,
  UserRole.MICRO,
  UserRole.MC,
];
type SuitabilityTemplate = {
  testReference: string;
  sop: string;
  organisms: readonly (readonly [string, string])[];
};

type SuitabilityOrganismRow = {
  key: string;
  microorganism: string;
  sampleDilution: string;
  inoculumLevel: string;
  positiveControl: string;
  negativeControl: string;
  result: string;
};

const TEMPLATES: Readonly<Record<Chapter, SuitabilityTemplate>> = {
  [Chapter.USP_60]: {
    testReference: 'USP <60>',
    sop: 'OM 42',
    organisms: [
      ['B_CEP', 'Burkholderia cepacia'],
      ['B_MULT', 'Burkholderia multivorans'],
      ['P_AER', 'Pseudomonas aeruginosa'],
      ['S_AUR', 'Staphylococcus aureus'],
    ],
  },
  [Chapter.USP_61]: {
    testReference: 'USP <61> / <62>',
    sop: 'OM 22E',
    organisms: [
      ['S_AUR', 'Staphylococcus aureus'],
      ['P_AER', 'Pseudomonas aeruginosa'],
      ['B_SUB', 'Bacillus subtilis'],
      ['A_NIG', 'Aspergillus niger'],
      ['C_ALB', 'Candida albicans'],
    ],
  },
  [Chapter.USP_62]: {
    testReference: 'USP <61> / <62>',
    sop: 'OM 22E',
    organisms: [
      ['E_COLI', 'Escherichia coli'],
      ['S_AUR', 'Staphylococcus aureus'],
      ['P_AER', 'Pseudomonas aeruginosa'],
      ['SALM', 'Salmonella typhimurium'],
    ],
  },
} as const;

namespace V {
  export function object(v: unknown): Record<string, unknown> {
    if (!v || typeof v !== 'object' || Array.isArray(v))
      throw new BadRequestException('Expected an object');
    return v as Record<string, unknown>;
  }
  export function str(v: unknown, label: string, max = 120): string {
    if (typeof v !== 'string' || v.length > max)
      throw new BadRequestException(`Invalid ${label}`);
    return v.trim();
  }
  export function id(v: unknown, label: string) {
    const s = str(v, label, 128);
    if (!s) throw new BadRequestException(`${label} required`);
    return s;
  }
  export function chapter(v: unknown): Chapter {
    if (typeof v !== 'string' || !Object.values(Chapter).includes(v as Chapter))
      throw new BadRequestException('Invalid USP chapter');
    return v as Chapter;
  }
  export function date(v: unknown, label: string): Date | null {
    if (v === null || v === '') return null;
    if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v))
      throw new BadRequestException(`Invalid ${label}`);
    const d = new Date(`${v}T00:00:00.000Z`);
    if (!Number.isFinite(d.getTime()) || d.toISOString().slice(0, 10) !== v)
      throw new BadRequestException(`Invalid ${label}`);
    return d;
  }
  export function expectedVersion(v: unknown) {
    if (typeof v !== 'number' || !Number.isSafeInteger(v) || v < 1)
      throw new BadRequestException('Expected version required');
    return v;
  }
  export function requestId(v: unknown) {
    const s = id(v, 'requestId');
    if (
      !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
        s,
      )
    )
      throw new BadRequestException('Invalid request ID');
    return s;
  }
  export function paging(q: unknown, page: unknown) {
    const search = q === undefined ? '' : str(q, 'search query', 200);
    const p = page === undefined ? 1 : Number(page);
    if (!Number.isInteger(p) || p < 1 || p > 10000)
      throw new BadRequestException('Invalid page');
    return { search, skip: (p - 1) * 25, take: 26 };
  }
  export function fields(body: Record<string, unknown>, c: Chapter) {
    const template = TEMPLATES[c];
    const testSopNo = str(body.testSopNo, 'SOP number');
    if (!testSopNo) throw new BadRequestException('SOP number required');
    const testReference = str(body.testReference, 'test reference');
    if (!testReference)
      throw new BadRequestException('Test reference required');
    const dateTested = date(body.dateTested, 'date tested');
    const dateCompleted = date(body.dateCompleted, 'date completed');
    if (dateTested && dateCompleted && dateCompleted < dateTested)
      throw new BadRequestException(
        'Date completed cannot precede date tested',
      );
    const result = body.result === null ? null : body.result;
    if (result !== null && result !== Result.PASS && result !== Result.FAIL)
      throw new BadRequestException('Invalid overall result');
    if (
      !Array.isArray(body.organisms) ||
      body.organisms.length !== template.organisms.length
    )
      throw new BadRequestException('Invalid organism rows');
    const supplied = new Map<string, Record<string, unknown>>();
    for (const raw of body.organisms) {
      const r = object(raw);
      const key = id(r.key, 'organism key');
      if (supplied.has(key))
        throw new BadRequestException('Duplicate organism row');
      supplied.set(key, r);
    }
    const organisms = template.organisms.map<SuitabilityOrganismRow>(
      ([key, microorganism]) => {
        const r = supplied.get(key);
        if (!r) throw new BadRequestException(`Missing organism ${key}`);
        const sampleDilution = str(r.sampleDilution, 'sample dilution');
        const inoculumLevel = str(r.inoculumLevel, 'inoculum level');
        if (
          r.microorganism !== microorganism ||
          sampleDilution !== '1:10' ||
          !['≤100 CFU', '≤100CFU'].includes(inoculumLevel)
        )
          throw new BadRequestException(
            'Fixed microorganism, dilution or inoculum mismatch',
          );
        const positiveControl = str(r.positiveControl, 'positive control');
        const negativeControl = str(r.negativeControl, 'negative control');
        const result = str(r.result, 'organism result');
        if (!['', '(+)', '(-)', 'N/A'].includes(negativeControl))
          throw new BadRequestException('Invalid negative control');
        if (c !== Chapter.USP_61) {
          if (
            !['', '(+)', '(-)', 'Inhibitory (-)', 'N/A'].includes(
              positiveControl,
            )
          )
            throw new BadRequestException('Invalid positive control');
          if (!['', 'GROWTH', 'NO GROWTH', 'N/A'].includes(result))
            throw new BadRequestException('Invalid qualitative result');
        } else if (
          positiveControl &&
          !/^\d+$/.test(positiveControl) &&
          positiveControl !== 'N/A'
        )
          throw new BadRequestException(
            'USP 61 positive control must be a nonnegative whole count or N/A',
          );
        return {
          key,
          microorganism,
          sampleDilution: '1:10',
          inoculumLevel: '≤100 CFU',
          positiveControl,
          negativeControl,
          result,
        };
      },
    );
    return {
      testSopNo,
      testReference,
      dateTested,
      dateCompleted,
      result,
      organisms,
      comments: str(body.comments, 'comments', 5000),
    };
  }
}
const sourceDetails = {
  select: { client: true, description: true, lotNo: true },
} as const;
const SOURCE_INCLUDE = {
  microMix: sourceDetails,
  microMixWater: sourceDetails,
  sterility: sourceDetails,
  ape: sourceDetails,
  apeValidationReport: sourceDetails,
  apeReport: sourceDetails,
} satisfies Prisma.ReportInclude;
const ELIGIBLE: Prisma.ReportWhereInput = {
  formType: {
    in: [
      FormType.MICRO_MIX,
      FormType.MICRO_MIX_WATER,
      FormType.STERILITY,
      FormType.APE,
    ],
  },
  status: {
    notIn: [
      ReportStatus.DRAFT,
      ReportStatus.UNDER_DRAFT_REVIEW,
      ReportStatus.VOID,
    ],
  },
  OR: [
    { reportType: null },
    {
      reportType: {
        in: [ReportType.APE_VALIDATION_REPORT, ReportType.APE_REPORT],
      },
    },
  ],
};
const OWN: Prisma.ReportWhereInput = {
  formType: FormType.SYSTEM_SUITABILITY,
  reportType: ReportType.SYSTEM_SUITABILITY_REPORT,
};
const OWN_INCLUDE = { systemSuitability: true } satisfies Prisma.ReportInclude;
type SourceRow = Prisma.ReportGetPayload<{ include: typeof SOURCE_INCLUDE }>;
type OwnRow = Prisma.ReportGetPayload<{ include: typeof OWN_INCLUDE }>;
function sourceDto(r: SourceRow) {
  const d =
    r.reportType === ReportType.APE_VALIDATION_REPORT
      ? r.apeValidationReport
      : r.reportType === ReportType.APE_REPORT
        ? r.apeReport
        : r.formType === FormType.MICRO_MIX
          ? r.microMix
          : r.formType === FormType.MICRO_MIX_WATER
            ? r.microMixWater
            : r.formType === FormType.STERILITY
              ? r.sterility
              : r.ape;
  return {
    id: r.id,
    formNumber: r.formNumber,
    reportNumber: r.reportNumber,
    formType: r.formType,
    reportType: r.reportType,
    status: r.status,
    clientCode: r.clientCode,
    client: d?.client ?? null,
    description: d?.description ?? null,
    lotNo: d?.lotNo ?? null,
  };
}
function ownDto(r: OwnRow) {
  const d = r.systemSuitability;
  if (!d) throw new NotFoundException('System Suitability details not found');
  return {
    id: r.id,
    formNumber: r.formNumber,
    reportNumber: d.sysLoginNumber ?? r.reportNumber,
    parentReportId: d.sourceReportId,
    sourceFormNumber: d.sourceFormNumber,
    sourceReportNumber: d.sourceReportNumber,
    chapter: d.chapter,
    client: d.client,
    clientCode: r.clientCode,
    description: d.description,
    lotNo: d.lotNo,
    testReference: d.testReference,
    testSopNo: d.testSopNo,
    dateTested: d.dateTested,
    dateCompleted: d.dateCompleted,
    result: d.result,
    organisms: d.organisms,
    comments: d.comments,
    corrections: labCorrections(d.corrections),
    status: r.status,
    version: r.version,
    lockedAt: r.lockedAt,
    testedBy: d.testedBy,
    testedDate: d.testedDate,
    reviewedBy: d.reviewedBy,
    reviewedDate: d.reviewedDate,
  };
}
function searchWhere(q: string): Prisma.ReportWhereInput {
  if (!q) return {};
  const s = { contains: q, mode: 'insensitive' as const };
  const detail = { OR: [{ client: s }, { description: s }, { lotNo: s }] };
  return {
    OR: [
      { formNumber: s },
      { reportNumber: s },
      { clientCode: s },
      { microMix: { is: detail } },
      { microMixWater: { is: detail } },
      { sterility: { is: detail } },
      { ape: { is: detail } },
      { apeValidationReport: { is: detail } },
      { apeReport: { is: detail } },
    ],
  };
}
function yearNY() {
  return Number(
    new Intl.DateTimeFormat('en-US', {
      year: 'numeric',
      timeZone: 'America/New_York',
    }).format(new Date()),
  );
}
class SystemSuitabilityService {
  constructor(private readonly prisma: PrismaService) {}
  private async authorize(actor: Actor, write = false) {
    if (!(write ? WRITE_ROLES : READ_ROLES).includes(actor.role))
      throw new ForbiddenException('Access denied');
    const user = await this.prisma.user.findUnique({
      where: { id: actor.id },
      select: { active: true, role: true },
    });
    if (!user?.active)
      throw new UnauthorizedException('Inactive or unknown actor');
    // Fail closed. If your common-account strategy authorizes actingAs roles, replace
    // this comparison with your existing server-side membership/effective-role validator.
    if (user.role !== actor.role)
      throw new ForbiddenException('Actor role does not match active user');
  }
  private async findSource(db: Prisma.TransactionClient, id: string) {
    const r = await db.report.findFirst({
      where: { AND: [ELIGIBLE, { id }] },
      include: SOURCE_INCLUDE,
    });
    if (!r) throw new NotFoundException('Eligible source report not found');
    const dto = sourceDto(r);
    return dto;
  }
  async sources(actor: Actor, q: unknown, page: unknown) {
    await this.authorize(actor);
    const { search, skip, take } = V.paging(q, page);
    const rows = await this.prisma.report.findMany({
      where: { AND: [ELIGIBLE, searchWhere(search)] },
      include: SOURCE_INCLUDE,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      skip,
      take,
    });
    return {
      items: rows.slice(0, 25).map(sourceDto),
      hasMore: rows.length > 25,
    };
  }
  async source(actor: Actor, id: string) {
    await this.authorize(actor);
    return this.findSource(this.prisma, V.id(id, 'source report ID'));
  }
  async list(actor: Actor, q: unknown, page: unknown) {
    await this.authorize(actor);
    const { search, skip, take } = V.paging(q, page);
    const s = { contains: search, mode: 'insensitive' as const };
    const searchClause: Prisma.ReportWhereInput = search
      ? {
          OR: [
            { formNumber: s },
            { reportNumber: s },
            { clientCode: s },
            {
              systemSuitability: {
                is: {
                  OR: [
                    { client: s },
                    { description: s },
                    { lotNo: s },
                    { sourceFormNumber: s },
                    { sourceReportNumber: s },
                    { sysLoginNumber: s },
                  ],
                },
              },
            },
          ],
        }
      : {};
    const rows = await this.prisma.report.findMany({
      where: {
        AND: [OWN, searchClause, { systemSuitability: { isNot: null } }],
      },
      include: OWN_INCLUDE,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      skip,
      take,
    });
    return { items: rows.slice(0, 25).map(ownDto), hasMore: rows.length > 25 };
  }
  async get(actor: Actor, id: string) {
    await this.authorize(actor);
    const r = await this.prisma.report.findFirst({
      where: { AND: [OWN, { id: V.id(id, 'report ID') }] },
      include: OWN_INCLUDE,
    });
    if (!r) throw new NotFoundException('Report not found');
    return ownDto(r);
  }
  private async findRequest(
    db: Prisma.TransactionClient,
    requestId: string,
    actor: Actor,
    sourceReportId: string,
    chapter: SystemSuitabilityChapter,
  ) {
    const d = await db.systemSuitabilityReportDetails.findUnique({
      where: { requestId },
      include: { report: { include: OWN_INCLUDE } },
    });
    if (!d) return null;
    if (
      d.report.createdBy !== actor.id ||
      d.sourceReportId !== sourceReportId ||
      d.chapter !== chapter
    )
      throw new ConflictException('Request ID already used');
    return ownDto(d.report);
  }
  private async lockSource(
    tx: Prisma.TransactionClient,
    sourceReportId: string,
  ) {
    // Serialize single and batch creation for the same source.
    const lockedSource = await tx.$queryRaw<{ id: string }[]>`
      SELECT "id" FROM "Report" WHERE "id" = ${sourceReportId} FOR UPDATE
    `;
    if (!lockedSource.length)
      throw new NotFoundException('Source report not found');
  }

  // Caller must hold the source row lock, in the same transaction.
  private async createLocked(
    tx: Prisma.TransactionClient,
    actor: Actor,
    sourceReportId: string,
    chapter: Chapter,
    requestId: string,
    data: ReturnType<typeof V.fields>,
  ): Promise<ReturnType<typeof ownDto>> {
    const replay = await this.findRequest(
      tx,
      requestId,
      actor,
      sourceReportId,
      chapter,
    );
    if (replay) return replay;
    const source = await this.findSource(tx, sourceReportId);
    let group = await tx.systemSuitabilityLogin.findUnique({
      where: { sourceReportId },
    });
    if (!group) {
      // Preserve issued historical numbers. Never silently renumber signed or draft records.
      const previous = await tx.systemSuitabilityReportDetails.findMany({
        where: { sourceReportId },
        select: {
          sysLoginNumber: true,
          report: { select: { reportNumber: true } },
        },
      });
      let login: string;
      if (previous.length) {
        const numbers = new Set(
          previous.map((p) => p.sysLoginNumber ?? p.report.reportNumber),
        );
        const original = [...numbers][0];
        if (numbers.size !== 1 || !original || !/^SYS-\d{8}$/.test(original)) {
          throw new ConflictException(
            'This source has conflicting historical SYS numbers. QA must reconcile them before creating another report.',
          );
        }
        login = original;
      } else {
        const year = yearNY();
        const [seq] = await tx.$queryRaw<{ lastNumber: number }[]>`
      INSERT INTO "SystemSuitabilitySequence" ("year","lastNumber") VALUES (${year},1)
      ON CONFLICT ("year") DO UPDATE SET "lastNumber"="SystemSuitabilitySequence"."lastNumber"+1 RETURNING "lastNumber"
    `;
        if (!seq || seq.lastNumber > 9999)
          throw new ConflictException(
            'System Suitability yearly sequence exhausted',
          );
        login = `SYS-${year}${String(seq.lastNumber).padStart(4, '0')}`;
        // Protect against a stale sequence in databases migrated from the previous implementation.
        const collision = await tx.report.findFirst({
          where: { OR: [{ formNumber: login }, { reportNumber: login }] },
          select: { id: true },
        });
        if (collision)
          throw new ConflictException(
            'SYS sequence overlaps an existing login. Reconcile the sequence before retrying.',
          );
      }
      group = await tx.systemSuitabilityLogin.create({
        data: { sourceReportId, loginNumber: login },
      });
    }
    const allocated = await tx.systemSuitabilityLogin.update({
      where: { sourceReportId },
      data: { lastReportIndex: { increment: 1 } },
    });
    const login = allocated.loginNumber;
    // Report.formNumber and Report.reportNumber remain globally unique for legacy code.
    // The public API and printed sheets display the shared SYS login instead.
    const internalNumber = `${login}-${chapter.slice(4)}-${String(allocated.lastReportIndex).padStart(4, '0')}`;
    const r = await tx.report.create({
      data: {
        formNumber: internalNumber,
        reportNumber: internalNumber,
        prefix: 'SYS',
        formType: FormType.SYSTEM_SUITABILITY,
        reportType: ReportType.SYSTEM_SUITABILITY_REPORT,
        parentReportId: source.id,
        status: ReportStatus.UNDER_TESTING_REVIEW,
        clientCode: source.clientCode,
        createdBy: actor.id,
        updatedBy: actor.id,
        ReportnumberAssignedAt: new Date(),
        ReportnumberAssignedBy: actor.id,
        systemSuitability: {
          create: {
            sourceReport: { connect: { id: source.id } },
            loginGroup: { connect: { loginNumber: login } },
            requestId,
            chapter,
            client: source.client,
            description: source.description,
            lotNo: source.lotNo,
            sourceFormNumber: source.formNumber,
            sourceReportNumber: source.reportNumber,
            ...data,
          },
        },
      },
      include: OWN_INCLUDE,
    });
    await tx.auditTrail.create({
      data: {
        action: 'CREATE',
        details: `Created System Suitability ${login} (${chapter}, ${internalNumber}) from ${source.formNumber}`,
        entity: 'Report',
        entityId: r.id,
        userId: actor.id,
        role: actor.role,
        ipAddress: actor.ipAddress,
        clientCode: r.clientCode,
        formNumber: r.formNumber,
        reportNumber: login,
        formType: r.formType,
        changes: {
          sourceReportId: source.id,
          chapter,
          sysLoginNumber: login,
          after: JSON.parse(JSON.stringify(ownDto(r))),
        },
      },
    });
    await syncSystemSuitabilityDashboard(tx, r);
    return ownDto(r);
  }

  async create(actor: Actor, raw: unknown) {
    await this.authorize(actor, true);
    const body = V.object(raw);
    const sourceReportId = V.id(body.sourceReportId, 'source report ID');
    const chapter = V.chapter(body.chapter);
    const requestId = V.requestId(body.requestId);
    const data = V.fields(body, chapter);
    const existing = await this.findRequest(
      this.prisma,
      requestId,
      actor,
      sourceReportId,
      chapter,
    );
    if (existing) return existing;
    try {
      return await this.prisma.$transaction(
        async (tx) => {
          await this.lockSource(tx, sourceReportId);
          return this.createLocked(
            tx,
            actor,
            sourceReportId,
            chapter,
            requestId,
            data,
          );
        },
        { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted },
      );
    } catch (e) {
      if (
        e instanceof Prisma.PrismaClientKnownRequestError &&
        e.code === 'P2002'
      ) {
        const replay = await this.findRequest(
          this.prisma,
          requestId,
          actor,
          sourceReportId,
          chapter,
        );
        if (replay) return replay;
        throw new ConflictException(
          'Login number collision. Check yearly sequence before retrying.',
        );
      }
      throw e;
    }
  }

  async createBatch(actor: Actor, raw: unknown) {
    await this.authorize(actor, true);
    const body = V.object(raw);
    const sourceReportId = V.id(body.sourceReportId, 'source report ID');
    if (
      !Array.isArray(body.reports) ||
      body.reports.length < 1 ||
      body.reports.length > 3
    )
      throw new BadRequestException('Select one to three USP chapters');
    const chapters = new Set<Chapter>();
    const requests = new Set<string>();
    const entries = (body.reports as unknown[]).map((rawEntry) => {
      const entry = V.object(rawEntry);
      const chapter = V.chapter(entry.chapter);
      const requestId = V.requestId(entry.requestId);
      if (chapters.has(chapter) || requests.has(requestId))
        throw new BadRequestException(
          'Duplicate chapter or request ID in batch',
        );
      chapters.add(chapter);
      requests.add(requestId);
      const template = TEMPLATES[chapter];
      // The server creates blank drafts. No client data or test observations are accepted here.
      const data = V.fields(
        {
          testSopNo: template.sop,
          testReference: template.testReference,
          dateTested: null,
          dateCompleted: null,
          result: null,
          comments: '',
          organisms: template.organisms.map(([key, microorganism]) => ({
            key,
            microorganism,
            sampleDilution: '1:10',
            inoculumLevel: '≤100 CFU',
            positiveControl: '',
            negativeControl: '',
            result: '',
          })),
        },
        chapter,
      );
      return { chapter, requestId, data };
    });
    try {
      const items = await this.prisma.$transaction(
        async (tx) => {
          await this.lockSource(tx, sourceReportId);
          const results: ReturnType<typeof ownDto>[] = [];
          for (const entry of entries) {
            results.push(
              await this.createLocked(
                tx,
                actor,
                sourceReportId,
                entry.chapter,
                entry.requestId,
                entry.data,
              ),
            );
          }
          return results;
        },
        {
          isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted,
          timeout: 20000,
        },
      );
      return { items };
    } catch (e) {
      if (
        e instanceof Prisma.PrismaClientKnownRequestError &&
        e.code === 'P2002'
      ) {
        const replays = await Promise.all(
          entries.map(({ requestId, chapter }) =>
            this.findRequest(
              this.prisma,
              requestId,
              actor,
              sourceReportId,
              chapter,
            ),
          ),
        );
        const items = replays.filter(
          (r): r is ReturnType<typeof ownDto> => r !== null,
        );
        if (items.length === entries.length) return { items };
        throw new ConflictException(
          'Batch not completed. Retry the same selection or check existing reports.',
        );
      }
      throw e;
    }
  }
  async update(actor: Actor, reportId: string, raw: unknown) {
    await this.authorize(actor, true);
    const id = V.id(reportId, 'report ID');
    const body = V.object(raw);
    const version = V.expectedVersion(body.expectedVersion);
    return this.prisma.$transaction(async (tx) => {
      const before = await tx.report.findFirst({
        where: { AND: [OWN, { id }] },
        include: OWN_INCLUDE,
      });
      if (!before?.systemSuitability)
        throw new NotFoundException('Report not found');
      if (
        (before.status !== ReportStatus.DRAFT &&
          before.status !== ReportStatus.UNDER_TESTING_REVIEW) ||
        before.lockedAt ||
        before.systemSuitability.testedBy ||
        before.systemSuitability.reviewedBy
      )
        throw new ConflictException('Only unlocked draft reports are editable');
      const data = V.fields(body, before.systemSuitability.chapter);
      const result = await tx.report.updateMany({
        where: {
          AND: [OWN, { id, version, status: before.status, lockedAt: null }],
        },
        data: { version: { increment: 1 }, updatedBy: actor.id },
      });
      if (result.count !== 1)
        throw new ConflictException('Report changed. Reload before saving.');
      await tx.systemSuitabilityReportDetails.update({
        where: { reportId: id },
        data,
      });
      const after = await tx.report.findUniqueOrThrow({
        where: { id },
        include: OWN_INCLUDE,
      });
      await tx.auditTrail.create({
        data: {
          action: 'UPDATE',
          details: `Updated System Suitability draft ${ownDto(after).reportNumber}`,
          entity: 'Report',
          entityId: id,
          userId: actor.id,
          role: actor.role,
          ipAddress: actor.ipAddress,
          clientCode: after.clientCode,
          formNumber: after.formNumber,
          reportNumber: ownDto(after).reportNumber,
          formType: after.formType,
          changes: {
            before: JSON.parse(JSON.stringify(ownDto(before))),
            after: JSON.parse(JSON.stringify(ownDto(after))),
          },
        },
      });
      await syncSystemSuitabilityDashboard(tx, after);
      return ownDto(after);
    });
  }
}

// Dedicated Identification implementation (same service file, no new provider).
type IdentificationActor = { userId: string; role: UserRole };
const ID_TESTERS: readonly UserRole[] = [
  UserRole.MICRO,
  UserRole.MC,
  UserRole.ADMIN,
  UserRole.SYSTEMADMIN,
];
const ID_REVIEWERS: readonly UserRole[] = [
  UserRole.QA,
  UserRole.ADMIN,
  UserRole.SYSTEMADMIN,
];
const ID_SOURCE_DETAIL = {
  select: {
    client: true,
    description: true,
    lotNo: true,
    formulaNo: true,
    dateSent: true,
  },
} as const;
const ID_WATER_DETAIL = {
  select: { client: true, description: true, lotNo: true, dateSent: true },
} as const;
const ID_SOURCE_INCLUDE = {
  microMix: ID_SOURCE_DETAIL,
  microMixWater: ID_WATER_DETAIL,
  sterility: ID_SOURCE_DETAIL,
  ape: ID_SOURCE_DETAIL,
  apeValidationReport: ID_SOURCE_DETAIL,
  apeReport: ID_SOURCE_DETAIL,
} satisfies Prisma.ReportInclude;
const ID_ELIGIBLE: Prisma.ReportWhereInput = {
  formType: {
    in: [
      FormType.MICRO_MIX,
      FormType.MICRO_MIX_WATER,
      FormType.STERILITY,
      FormType.APE,
    ],
  },
  status: {
    notIn: [
      ReportStatus.DRAFT,
      ReportStatus.UNDER_DRAFT_REVIEW,
      ReportStatus.VOID,
    ],
  },
  OR: [
    {
      reportType: null,
      formType: FormType.MICRO_MIX,
      microMix: { isNot: null },
    },
    {
      reportType: null,
      formType: FormType.MICRO_MIX_WATER,
      microMixWater: { isNot: null },
    },
    {
      reportType: null,
      formType: FormType.STERILITY,
      sterility: { isNot: null },
    },
    { reportType: null, formType: FormType.APE, ape: { isNot: null } },
    {
      reportType: ReportType.APE_VALIDATION_REPORT,
      formType: FormType.APE,
      apeValidationReport: { isNot: null },
    },
    {
      reportType: ReportType.APE_REPORT,
      formType: FormType.APE,
      apeReport: { isNot: null },
    },
  ],
};
type IdentificationSourceRow = Prisma.ReportGetPayload<{
  include: typeof ID_SOURCE_INCLUDE;
}>;
function identificationSourceDto(r: IdentificationSourceRow) {
  const d =
    r.reportType === ReportType.APE_VALIDATION_REPORT
      ? r.apeValidationReport
      : r.reportType === ReportType.APE_REPORT
        ? r.apeReport
        : r.formType === FormType.MICRO_MIX
          ? r.microMix
          : r.formType === FormType.MICRO_MIX_WATER
            ? r.microMixWater
            : r.formType === FormType.STERILITY
              ? r.sterility
              : r.ape;
  if (!d) throw new NotFoundException('Source report details are missing');
  return {
    id: r.id,
    formType: r.formType,
    reportType: r.reportType,
    formNumber: r.formNumber,
    reportNumber: r.reportNumber,
    clientCode: r.clientCode,
    ...d,
    formulaNo:
      'formulaNo' in d && typeof d.formulaNo === 'string' ? d.formulaNo : null,
  };
}
function idObject(v: unknown): Record<string, unknown> {
  if (!v || typeof v !== 'object' || Array.isArray(v))
    throw new BadRequestException('Expected an object');
  return v as Record<string, unknown>;
}
function idString(v: unknown, field: string, max = 250) {
  if (typeof v !== 'string' || v.length > max)
    throw new BadRequestException(`Invalid ${field}`);
  return v.trim();
}
function identificationId(v: unknown) {
  const s = idString(v, 'ID', 100);
  if (!/^[a-zA-Z0-9_-]+$/.test(s)) throw new BadRequestException('Invalid ID');
  return s;
}
function idDate(v: unknown, key: string) {
  if (v === null || v === '') return null;
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v))
    throw new BadRequestException(`Invalid ${key}`);
  const d = new Date(`${v}T00:00:00.000Z`);
  if (!Number.isFinite(+d) || d.toISOString().slice(0, 10) !== v)
    throw new BadRequestException(`Invalid ${key}`);
  return d;
}
function idVersion(v: unknown) {
  if (typeof v !== 'number' || !Number.isSafeInteger(v) || v < 1)
    throw new BadRequestException('Invalid expectedVersion');
  return v;
}
const ID_TEXT_FIELDS = [
  'testReference',
  'idKitLotNo',
  'orderNo',
  'idKit',
  'gramStain',
  'result',
  'confidenceLevel',
  'comments',
] as const;
function idFields(b: Record<string, unknown>) {
  const t = Object.fromEntries(
    ID_TEXT_FIELDS.map((k) => [
      k,
      idString(b[k], k, k === 'comments' ? 4000 : k === 'result' ? 1000 : 250),
    ]),
  ) as Record<(typeof ID_TEXT_FIELDS)[number], string>;
  const dateTested = idDate(b.dateTested, 'dateTested');
  const dateCompleted = idDate(b.dateCompleted, 'dateCompleted');
  const idKitExpiryDate = idDate(b.idKitExpiryDate, 'idKitExpiryDate');
  if (dateTested && dateCompleted && dateCompleted < dateTested)
    throw new BadRequestException('Completion cannot precede testing');
  return { ...t, dateTested, dateCompleted, idKitExpiryDate };
}
function idPaging(q: unknown, page: unknown) {
  const search = typeof q === 'string' ? q.trim().slice(0, 150) : '';
  const n = Number(page ?? 1);
  const p = Number.isSafeInteger(n) && n > 0 ? Math.min(n, 10000) : 1;
  return { search, skip: (p - 1) * 25, take: 26 };
}
function identificationDto(r: IdentificationReport) {
  const { requestId: _requestId, ...rest } = r;
  return rest;
}
function identificationJson(v: unknown): Prisma.InputJsonValue {
  return JSON.parse(JSON.stringify(v)) as Prisma.InputJsonValue;
}

class IdentificationReportOperations {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
  ) {}
  private async auth(
    actor: IdentificationActor,
    allowed: readonly UserRole[] = [...ID_TESTERS, ...ID_REVIEWERS],
    db: Prisma.TransactionClient = this.prisma,
  ) {
    if (!actor?.userId || !actor.role)
      throw new UnauthorizedException('Authentication required');
    if (!allowed.includes(actor.role))
      throw new ForbiddenException('Laboratory access required');
    const user = await db.user.findUnique({
      where: { id: actor.userId },
      select: {
        active: true,
        role: true,
        name: true,
        userId: true,
        email: true,
      },
    });
    if (!user?.active || user.role !== actor.role)
      throw new ForbiddenException('Active role does not match user');
    return user;
  }
  private async audit(
    tx: Prisma.TransactionClient,
    actor: IdentificationActor,
    ip: string | undefined,
    action: string,
    before: IdentificationReport | null,
    after: IdentificationReport,
    reason: string,
  ) {
    await tx.auditTrail.create({
      data: {
        action,
        details: reason,
        entity: 'IdentificationReport',
        entityId: after.id,
        userId: actor.userId,
        role: actor.role,
        ipAddress: ip,
        clientCode: null,
        reportNumber: after.reportNumber,
        changes: identificationJson({ before, after }),
      },
    });
  }
  async sources(actor: IdentificationActor, q: unknown, page: unknown) {
    await this.auth(actor, ID_TESTERS);
    const { search, skip, take } = idPaging(q, page);
    const s = { contains: search, mode: 'insensitive' as const };
    const d = {
      OR: [{ client: s }, { description: s }, { lotNo: s }, { formulaNo: s }],
    };
    const where: Prisma.ReportWhereInput = search
      ? {
          OR: [
            { formNumber: s },
            { reportNumber: s },
            { clientCode: s },
            { microMix: { is: d } },
            {
              microMixWater: {
                is: { OR: [{ client: s }, { description: s }, { lotNo: s }] },
              },
            },
            { sterility: { is: d } },
            { ape: { is: d } },
            { apeValidationReport: { is: d } },
            { apeReport: { is: d } },
          ],
        }
      : {};
    const rows = await this.prisma.report.findMany({
      where: { AND: [ID_ELIGIBLE, where] },
      include: ID_SOURCE_INCLUDE,
      skip,
      take,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    });
    return {
      items: rows.slice(0, 25).map(identificationSourceDto),
      hasMore: rows.length > 25,
    };
  }
  async list(actor: IdentificationActor, q: unknown, page: unknown) {
    await this.auth(actor);
    const { search, skip, take } = idPaging(q, page);
    const s = { contains: search, mode: 'insensitive' as const };
    const rows = await this.prisma.identificationReport.findMany({
      where: search
        ? {
            OR: [
              { reportNumber: s },
              { sourceReportNumber: s },
              { sourceFormNumber: s },
              { client: s },
              { description: s },
              { lotNo: s },
              { formulaNo: s },
            ],
          }
        : {},
      skip,
      take,
      orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
    });
    return {
      items: rows.slice(0, 25).map(identificationDto),
      hasMore: rows.length > 25,
    };
  }
  async get(actor: IdentificationActor, id: string) {
    await this.auth(actor);
    const r = await this.prisma.identificationReport.findUnique({
      where: { id: identificationId(id) },
    });
    if (!r) throw new NotFoundException('ID report not found');
    return identificationDto(r);
  }
  async create(actor: IdentificationActor, body: unknown, ip?: string) {
    await this.auth(actor, ID_TESTERS);
    const b = idObject(body);
    const sourceReportId = identificationId(b.sourceReportId);
    const requestId = identificationId(b.requestId);
    return this.prisma.$transaction(async (tx) => {
      await this.auth(actor, ID_TESTERS, tx);
      await tx.$queryRaw`SELECT "id" FROM "Report" WHERE "id" = ${sourceReportId} FOR UPDATE`;
      const replay = await tx.identificationReport.findUnique({
        where: { requestId },
      });
      if (replay) {
        if (
          replay.sourceReportId !== sourceReportId ||
          replay.createdBy !== actor.userId
        )
          throw new ConflictException('Request ID already used');
        return identificationDto(replay);
      }
      const source = await tx.report.findFirst({
        where: { AND: [ID_ELIGIBLE, { id: sourceReportId }] },
        include: ID_SOURCE_INCLUDE,
      });
      if (!source) throw new NotFoundException('Eligible source not found');
      const d = identificationSourceDto(source);
      const year = Number(
        new Intl.DateTimeFormat('en-US', {
          year: 'numeric',
          timeZone: 'America/New_York',
        }).format(new Date()),
      );
      const [seq] = await tx.$queryRaw<
        { lastNumber: number }[]
      >`INSERT INTO "IdentificationReportSequence" ("year","lastNumber") VALUES (${year},1) ON CONFLICT ("year") DO UPDATE SET "lastNumber"="IdentificationReportSequence"."lastNumber"+1 RETURNING "lastNumber"`;
      if (!seq || seq.lastNumber > 9999)
        throw new ConflictException('ID yearly sequence exhausted');
      const reportNumber = `ID-${year}${String(seq.lastNumber).padStart(4, '0')}`;
      const r = await tx.identificationReport.create({
        data: {
          reportNumber,
          requestId,
          sourceReportId,
          sourceFormNumber: d.formNumber,
          sourceReportNumber: d.reportNumber,
          clientCode: d.clientCode,
          client: d.client,
          description: d.description,
          lotNo: d.lotNo,
          formulaNo: d.formulaNo,
          dateSent: d.dateSent,
          createdBy: actor.userId,
          updatedBy: actor.userId,
        },
      });
      await this.audit(
        tx,
        actor,
        ip,
        'IDENTIFICATION_CREATED',
        null,
        r,
        'Created from selected source report',
      );
      return identificationDto(r);
    });
  }
  async update(
    actor: IdentificationActor,
    id: string,
    body: unknown,
    ip?: string,
  ) {
    await this.auth(actor, ID_TESTERS);
    id = identificationId(id);
    const b = idObject(body);
    const version = idVersion(b.expectedVersion);
    const data = idFields(b);
    const reason = idString(b.reason, 'reason', 500);
    if (!reason) throw new BadRequestException('Change reason required');
    return this.prisma.$transaction(async (tx) => {
      await this.auth(actor, ID_TESTERS, tx);
      const before = await tx.identificationReport.findUnique({
        where: { id },
      });
      if (!before) throw new NotFoundException('ID report not found');
      const changed = await tx.identificationReport.updateMany({
        where: {
          id,
          version,
          status: ReportStatus.UNDER_TESTING_REVIEW,
          lockedAt: null,
          testedByUserId: null,
          reviewedByUserId: null,
        },
        data: { ...data, version: { increment: 1 }, updatedBy: actor.userId },
      });
      if (changed.count !== 1)
        throw new ConflictException(
          'Report changed or locked. Reload before editing',
        );
      const after = await tx.identificationReport.findUniqueOrThrow({
        where: { id },
      });
      await this.audit(
        tx,
        actor,
        ip,
        'IDENTIFICATION_UPDATED',
        before,
        after,
        reason,
      );
      return identificationDto(after);
    });
  }

  async attachments(actor: IdentificationActor, id: string) {
    await this.get(actor, id);
    return this.prisma.identificationAttachment.findMany({
      where: { reportId: id },
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        filename: true,
        reportVersion: true,
        createdAt: true,
      },
    });
  }
  async attachmentFile(actor: IdentificationActor, id: string, attId: string) {
    await this.get(actor, id);
    const a = await this.prisma.identificationAttachment.findFirst({
      where: { id: identificationId(attId), reportId: id },
    });
    if (!a) throw new NotFoundException('Attachment not found');
    await this.storage.stat(a.storageKey);
    const stream = await this.storage.createReadStream(a.storageKey);
    const ext = path.extname(a.filename).toLowerCase();
    return {
      stream,
      filename: a.filename,
      mime:
        ext === '.pdf'
          ? 'application/pdf'
          : ext === '.png'
            ? 'image/png'
            : 'image/jpeg',
    };
  }
  async upload(
    actor: IdentificationActor,
    id: string,
    file: Express.Multer.File,
    expectedVersion: unknown,
    ip?: string,
  ) {
    await this.auth(actor, ID_TESTERS);
    id = identificationId(id);
    const version = idVersion(Number(expectedVersion));
    const initial = await this.prisma.identificationReport.findUnique({
      where: { id },
    });
    if (
      !initial ||
      initial.version !== version ||
      initial.lockedAt ||
      initial.status !== ReportStatus.UNDER_TESTING_REVIEW
    )
      throw new ConflictException('Report changed or unavailable; reload');
    if (!file?.buffer) throw new BadRequestException('File required');
    validateAttachmentType(file);
    validateAttachmentSize(file);
    const dir = await fs.mkdtemp(path.join(tmpdir(), 'omega-id-'));
    const local = path.join(dir, 'upload');
    let storageKey: string | undefined;
    let committed = false;
    try {
      await fs.writeFile(local, file.buffer);
      await validateAttachmentSignature(local, file.originalname);
      const checksum = createHash('sha256').update(file.buffer).digest('hex');
      storageKey = await this.storage.put({
        filePath: local,
        filename: file.originalname,
        subdir: `identification-reports/${id}`,
      });
      const a = await this.prisma.$transaction(async (tx) => {
        await this.auth(actor, ID_TESTERS, tx);
        await tx.$queryRaw`SELECT "id" FROM "IdentificationReport" WHERE "id" = ${id} FOR UPDATE`;
        const r = await tx.identificationReport.findUnique({ where: { id } });
        if (
          !r ||
          r.version !== version ||
          r.lockedAt ||
          r.status !== ReportStatus.UNDER_TESTING_REVIEW
        )
          throw new ConflictException('Report changed or unavailable; reload');
        const a = await tx.identificationAttachment.create({
          data: {
            reportId: id,
            reportVersion: version,
            filename: file.originalname,
            storageKey: storageKey!,
            checksum,
            createdBy: actor.userId,
          },
        });
        await tx.auditTrail.create({
          data: {
            action: 'IDENTIFICATION_ATTACHMENT_UPLOADED',
            entity: 'IdentificationReport',
            entityId: id,
            details:
              'Physical signed copy or supporting evidence uploaded (not verified)',
            userId: actor.userId,
            role: actor.role,
            ipAddress: ip,
            reportNumber: r.reportNumber,
            changes: {
              attachmentId: a.id,
              filename: a.filename,
              checksum,
              reportVersion: version,
            },
          },
        });
        return {
          id: a.id,
          filename: a.filename,
          reportVersion: a.reportVersion,
          createdAt: a.createdAt,
        };
      });
      committed = true;
      return a;
    } catch (e: any) {
      if (e?.code === 'P2002')
        throw new ConflictException(
          'Duplicate attachment for this report version',
        );
      throw e;
    } finally {
      if (storageKey && !committed)
        await this.storage.delete(storageKey).catch(() => {});
      await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
    }
  }
}

// Client release operations (kept in the existing reports service file).
type ClientReleaseKind = 'SYS' | 'ID';

type LabCorrection = {
  id: string;
  requestId: string;
  fieldKey: string;
  message: string;
  kind: 'CORRECTION' | 'CHANGE';
  status: 'OPEN' | 'RESOLVED';
  requestedByRole: UserRole;
  requestedByUserId: string;
  createdAt: string;
  requestVersion: number;
  previousStatus: ReportStatus;
  acceptedVersion?: number;
  resolutionNote?: string;
  resolvedByUserId?: string;
  resolvedAt?: string;
};
function labCorrections(value: unknown): LabCorrection[] {
  return Array.isArray(value)
    ? value.filter(
        (v): v is LabCorrection =>
          !!v &&
          typeof v === 'object' &&
          typeof v.id === 'string' &&
          typeof v.fieldKey === 'string' &&
          ['OPEN', 'RESOLVED'].includes(v.status),
      )
    : [];
}
function labHasOpenCorrections(value: unknown) {
  return labCorrections(value).some((c) => c.status === 'OPEN');
}
const LAB_PENDING_STATUSES = ['CORRECTION_REQUESTED', 'CHANGE_REQUESTED'];
const LAB_REQUEST_STATUSES = [
  'UNDER_TESTING_REVIEW',
  'UNDER_QA_REVIEW',
  'UNDER_QA_FINAL_REVIEW',
  'UNDER_ADMIN_REVIEW',
  'UNDER_CLIENT_REVIEW',
  'APPROVED',
  'FINAL_APPROVED',
];
const LAB_ID_FIELDS = [
  ['dateTested', 'Date tested'],
  ['dateCompleted', 'Date completed'],
  ['testReference', 'Test reference'],
  ['idKitLotNo', 'ID kit lot #'],
  ['idKitExpiryDate', 'ID kit expiry date'],
  ['orderNo', 'Order #'],
  ['idKit', 'ID kit'],
  ['gramStain', 'Gram stain'],
  ['result', 'Result'],
  ['confidenceLevel', 'Confidence level'],
  ['comments', 'Comments'],
] as const;
function labCorrectionFields(kind: ClientReleaseKind, data: object) {
  if (kind === 'ID')
    return LAB_ID_FIELDS.map(([key, label]) => ({ key, label }));
  const fields = [
    ['dateTested', 'Date tested'],
    ['dateCompleted', 'Date completed'],
    ['testReference', 'Test reference'],
    ['testSopNo', 'SOP #'],
    ['result', 'Overall result'],
    ['comments', 'Comments'],
  ].map(([key, label]) => ({ key, label }));
  const organisms = (data as { organisms?: unknown }).organisms;
  if (Array.isArray(organisms))
    for (const row of organisms) {
      if (
        !row ||
        typeof row.key !== 'string' ||
        typeof row.microorganism !== 'string'
      )
        continue;
      for (const [key, label] of [
        ['positiveControl', 'positive control'],
        ['negativeControl', 'negative control'],
        ['result', 'result'],
      ])
        fields.push({
          key: `organisms:${row.key}:${key}`,
          label: `${row.microorganism} — ${label}`,
        });
    }
  return fields;
}
function labClientCorrections(value: unknown) {
  return labCorrections(value).map(
    ({
      id,
      fieldKey,
      message,
      kind,
      status,
      requestedByRole,
      createdAt,
      resolutionNote,
    }) => ({
      id,
      fieldKey,
      message,
      kind,
      status,
      requestedByRole,
      createdAt,
      resolutionNote,
    }),
  );
}

type ClientReleaseActor = {
  userId: string;
  role: UserRole;
  clientCode?: string;
};
type ClientReleaseDb = Prisma.TransactionClient;
const CLIENT_RELEASE_REVIEW_ROLES = [
  UserRole.QA,
  UserRole.ADMIN,
  UserRole.SYSTEMADMIN,
] as UserRole[];
const CLIENT_RELEASE_ADMIN_ROLES: readonly UserRole[] = [
  UserRole.ADMIN,
  UserRole.SYSTEMADMIN,
];
const CLIENT_RELEASE_APPROVED_STATUSES = [
  'UNDER_CLIENT_REVIEW',
  'APPROVED',
  'FINAL_APPROVED',
  'LOCKED',
  'VOID',
  ...LAB_PENDING_STATUSES,
];
const CLIENT_RELEASE_TEST_ROLES: readonly UserRole[] = [
  UserRole.MICRO,
  UserRole.MC,
  UserRole.ADMIN,
  UserRole.SYSTEMADMIN,
];
const CLIENT_RELEASE_SOURCE_TYPES = [
  'MICRO_MIX',
  'MICRO_MIX_WATER',
  'STERILITY',
  'APE',
];
function clientReleaseKindOf(value: string): ClientReleaseKind {
  if (value !== 'SYS' && value !== 'ID')
    throw new NotFoundException('Unknown report family');
  return value;
}
async function clientReleaseIdentity(
  db: ClientReleaseDb,
  actor: ClientReleaseActor,
  reviewer = false,
) {
  if (!actor?.userId) throw new ForbiddenException('Authentication required');
  const u = await db.user.findUnique({
    where: { id: actor.userId },
    select: { active: true, role: true, clientCode: true },
  });
  if (!u?.active || u.role !== actor.role)
    throw new ForbiddenException('Active role required');
  if (
    reviewer
      ? !CLIENT_RELEASE_REVIEW_ROLES.includes(u.role)
      : u.role !== UserRole.CLIENT ||
        !u.clientCode ||
        u.clientCode !== actor.clientCode
  )
    throw new ForbiddenException('Access denied');
  return u;
}
async function loadClientReleaseReport(
  db: ClientReleaseDb,
  kind: ClientReleaseKind,
  id: string,
) {
  if (kind === 'SYS') {
    const r = await db.report.findFirst({
      where: {
        id,
        formType: 'SYSTEM_SUITABILITY',
        reportType: 'SYSTEM_SUITABILITY_REPORT',
      },
      include: { systemSuitability: true },
    });
    const d = r?.systemSuitability;
    if (!r || !d) throw new NotFoundException('Report not found');
    return {
      kind,
      id,
      clientCode: r.clientCode,
      sourceId: d.sourceReportId,
      version: r.version,
      status: r.status,
      lockedAt: r.lockedAt,
      createdAt: r.createdAt,
      updatedAt: r.updatedAt,
      approved:
        CLIENT_RELEASE_APPROVED_STATUSES.includes(r.status) &&
        !!r.lockedAt &&
        !!d.testedBy &&
        !!d.testedDate &&
        !!d.reviewedBy &&
        !!d.reviewedDate &&
        !!d.testedByUserId &&
        !!d.reviewedByUserId &&
        d.testedByUserId !== d.reviewedByUserId,
      testedByUserId: d.testedByUserId,
      reviewedByUserId: d.reviewedByUserId,
      testedSigned: !!(d.testedBy && d.testedDate && d.testedByUserId),
      reviewedSigned: !!(d.reviewedBy && d.reviewedDate && d.reviewedByUserId),
      complete:
        !!d.dateTested &&
        !!d.dateCompleted &&
        d.dateCompleted >= d.dateTested &&
        !!d.testReference.trim() &&
        !!d.testSopNo.trim() &&
        !!d.result &&
        Array.isArray(d.organisms) &&
        d.organisms.length === (d.chapter === 'USP_61' ? 5 : 4) &&
        d.organisms.every(
          (row: any) =>
            !!row?.positiveControl?.trim() &&
            !!row?.negativeControl?.trim() &&
            !!row?.result?.trim(),
        ),
      corrections: labCorrections(d.corrections),
      data: {
        id,
        formNumber: r.formNumber,
        reportNumber: d.sysLoginNumber ?? r.reportNumber,
        parentReportId: d.sourceReportId,
        sourceFormNumber: d.sourceFormNumber,
        sourceReportNumber: d.sourceReportNumber,
        chapter: d.chapter,
        client: d.client,
        description: d.description,
        lotNo: d.lotNo,
        testReference: d.testReference,
        testSopNo: d.testSopNo,
        dateTested: d.dateTested,
        dateCompleted: d.dateCompleted,
        result: d.result,
        organisms: d.organisms,
        comments: d.comments,
        status: r.status,
        version: r.version,
        lockedAt: r.lockedAt,
        testedBy: d.testedBy,
        testedDate: d.testedDate,
        reviewedBy: d.reviewedBy,
        reviewedDate: d.reviewedDate,
      },
    };
  }
  const r = await db.identificationReport.findUnique({ where: { id } });
  if (!r) throw new NotFoundException('Report not found');
  const {
    reportNumber,
    sourceReportId,
    sourceFormNumber,
    sourceReportNumber,
    client,
    description,
    lotNo,
    formulaNo,
    dateTested,
    dateCompleted,
    testReference,
    idKitLotNo,
    idKitExpiryDate,
    orderNo,
    idKit,
    gramStain,
    result,
    confidenceLevel,
    comments,
    status,
    version,
    lockedAt,
  } = r;
  return {
    kind,
    id,
    clientCode: r.clientCode,
    sourceId: sourceReportId,
    version,
    status,
    lockedAt,
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
    approved: CLIENT_RELEASE_APPROVED_STATUSES.includes(status) && !!lockedAt,
    testedByUserId: r.testedByUserId,
    reviewedByUserId: r.reviewedByUserId,
    testedSigned: !!(r.testedBy && r.testedDate && r.testedByUserId),
    reviewedSigned: !!(r.reviewedBy && r.reviewedDate && r.reviewedByUserId),
    corrections: labCorrections(r.corrections),
    complete:
      !!dateTested &&
      !!dateCompleted &&
      dateCompleted >= dateTested &&
      !!idKitExpiryDate &&
      [
        testReference,
        idKitLotNo,
        orderNo,
        idKit,
        gramStain,
        result,
        confidenceLevel,
      ].every((v) => !!v?.trim()),
    data: {
      id,
      reportNumber,
      sourceReportId,
      sourceFormNumber,
      sourceReportNumber,
      client,
      description,
      lotNo,
      formulaNo,
      dateTested,
      dateCompleted,
      testReference,
      idKitLotNo,
      idKitExpiryDate,
      orderNo,
      idKit,
      gramStain,
      result,
      confidenceLevel,
      comments,
      status,
      version,
      lockedAt,
      testedBy: r.testedBy,
      testedDate: r.testedDate,
      reviewedBy: r.reviewedBy,
      reviewedDate: r.reviewedDate,
    },
  };
}
// Check current source ownership; APE children resolve to their original submission.
async function clientReleaseSourceForm(
  db: ClientReleaseDb,
  sourceId: string,
  clientCode: string,
) {
  const include = {
    microMix: true,
    microMixWater: true,
    sterility: true,
    environmental: true,
    ape: true,
  } as const;
  let r = await db.report.findFirst({
    where: { id: sourceId, clientCode },
    include,
  });
  if (
    !r ||
    !CLIENT_RELEASE_SOURCE_TYPES.includes(r.formType) ||
    r.status === 'VOID'
  )
    throw new NotFoundException('Source form unavailable');
  if (
    r.reportType === 'APE_VALIDATION_REPORT' ||
    r.reportType === 'APE_REPORT'
  ) {
    if (r.formType !== 'APE' || !r.parentReportId)
      throw new NotFoundException('Source form unavailable');
    r = await db.report.findFirst({
      where: {
        id: r.parentReportId,
        clientCode,
        formType: 'APE',
        reportType: null,
      },
      include,
    });
  }
  if (!r || r.reportType || r.status === 'VOID')
    throw new NotFoundException('Source form unavailable');
  const d = r.microMix ?? r.microMixWater ?? r.sterility ?? r.ape;
  if (!d) throw new NotFoundException('Source form unavailable');
  // Only submission fields are returned, never internal results, comments, signatures or audit data.
  const keys = [
    'client',
    'dateSent',
    'typeOfTest',
    'sampleType',
    'formulaNo',
    'description',
    'lotNo',
    'manufactureDate',
    'samplingDate',
    'idNo',
    'volumeTested',
    'tbc_spec',
    'tmy_spec',
  ];
  const raw = d as unknown as Record<string, unknown>;
  const fields = Object.fromEntries(
    keys.filter((k) => k in raw).map((k) => [k, raw[k]]),
  );
  // Keep submission test selections/specifications without leaking results.
  if (Array.isArray(raw.pathogens))
    fields.pathogens = raw.pathogens
      .filter((x) => x && typeof x === 'object' && !Array.isArray(x))
      .map((x) => {
        const p = x as Record<string, unknown>;
        return {
          key: p.key,
          label: p.label,
          checked: p.checked,
          grams: p.grams,
          spec: p.spec,
          result: '',
        };
      });
  return {
    ...fields,
    dateSent: d.dateSent,
    id: r.id,
    formType: r.formType,
    formNumber: r.formNumber,
    reportNumber: r.reportNumber,
    clientCode: r.clientCode,
    status: 'SUBMITTED_BY_CLIENT',
    reportType: null,
    version: r.version,
  };
}
async function clientReleaseSignedEvidence(
  db: ClientReleaseDb,
  id: string,
  version: number,
  attId: string | null,
) {
  if (!attId) return null;
  return db.identificationAttachment.findFirst({
    where: { id: attId, reportId: id, reportVersion: version },
  });
}
async function authorizeClientRelease(
  db: ClientReleaseDb,
  kind: ClientReleaseKind,
  id: string,
  clientCode: string,
) {
  const release = await db.clientLabReportRelease.findUnique({
    where: { kind_reportId: { kind, reportId: id } },
  });
  if (!release || release.clientCode !== clientCode)
    throw new NotFoundException('Released report not found');
  const r = await loadClientReleaseReport(db, kind, id);
  if (
    r.clientCode !== clientCode ||
    r.version !== release.reportVersion ||
    !r.approved
  )
    throw new NotFoundException('Released report not found');
  const source = await clientReleaseSourceForm(db, r.sourceId, clientCode);
  const evidence =
    kind === 'ID'
      ? await clientReleaseSignedEvidence(
          db,
          id,
          r.version,
          release.signedAttachmentId,
        )
      : null;
  if (
    kind === 'ID' &&
    !evidence &&
    !(
      r.testedSigned &&
      r.reviewedSigned &&
      r.testedByUserId !== r.reviewedByUserId
    )
  )
    throw new NotFoundException('Released report not found');
  if (kind === 'ID' && release.signedAttachmentId && !evidence)
    throw new NotFoundException('Released report not found');
  return { r, release, source, evidence };
}
// Only client-specific, explicitly released current versions participate in client paging.
export async function releasedDashboardRows(
  db: ClientReleaseDb,
  clientCode: string,
) {
  const releases = await db.clientLabReportRelease.findMany({
    where: { clientCode },
  });
  const rows = await Promise.all(
    releases.map(async (release) => {
      try {
        const { r, source } = await authorizeClientRelease(
          db,
          clientReleaseKindOf(release.kind),
          release.reportId,
          clientCode,
        );
        const d = r.data;
        return {
          id: `${r.kind}:${r.id}`,
          sourceId: r.id,
          sourceType: 'CLIENT_LAB_RELEASE',
          formType: r.kind === 'SYS' ? 'SYSTEM_SUITABILITY' : 'ID_REPORT',
          formNumber: d.sourceFormNumber,
          reportNumber: d.reportNumber,
          clientCode,
          client: d.client,
          description: d.description,
          lotNo: d.lotNo,
          formulaNo: 'formulaNo' in d ? d.formulaNo : null,
          dateSent: source.dateSent ? new Date(String(source.dateSent)) : null,
          createdAt: r.createdAt,
          updatedAt: r.updatedAt,
          status: r.status === 'FINAL_APPROVED' ? 'APPROVED' : r.status,
          version: r.version,
          typeOfTest:
            r.kind === 'SYS' && 'chapter' in d
              ? String(d.chapter).replace('_', ' ')
              : 'Identification',
          sourceLockedAt: r.lockedAt,
          searchableText: [
            d.sourceFormNumber,
            d.sourceReportNumber,
            d.reportNumber,
            d.client,
            d.description,
            d.lotNo,
            'formulaNo' in d ? d.formulaNo : null,
            r.kind,
            r.status,
            r.status.replace(/_/g, ' '),
          ]
            .filter(Boolean)
            .join(' ')
            .toLowerCase(),
        };
      } catch (e) {
        if (e instanceof NotFoundException) return null;
        throw e;
      }
    }),
  );
  return rows.filter((r): r is NonNullable<typeof r> => r !== null);
}
class ClientLabReleaseOperations {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly esign: ESignService,
  ) {}

  // Signature and approval are intentionally separate. Never accept names/dates from the browser.
  async sign(
    actor: ClientReleaseActor,
    kind: ClientReleaseKind,
    id: string,
    raw: unknown,
    ip?: string,
  ) {
    const body = idObject(raw);
    const version = idVersion(body.expectedVersion);
    const action = body.action;
    if (action !== 'TESTED' && action !== 'REVIEWED')
      throw new BadRequestException('Invalid signature action');
    const testing = action === 'TESTED';
    const roles = testing
      ? CLIENT_RELEASE_TEST_ROLES
      : CLIENT_RELEASE_ADMIN_ROLES;
    const reason = idString(body.reason, 'signature reason', 500);
    const password = body.eSignPassword;
    if (
      !reason ||
      body.confirmed !== true ||
      typeof password !== 'string' ||
      !password ||
      password.length > 1024
    )
      throw new BadRequestException(
        'Signature confirmation, reason and password required',
      );
    await this.labIdentity(this.prisma, actor, roles);
    await this.esign.verifyPassword(actor.userId, password);
    return this.prisma.$transaction(async (tx) => {
      if (kind === 'SYS')
        await tx.$queryRaw`SELECT "id" FROM "Report" WHERE "id"=${id} FOR UPDATE`;
      else
        await tx.$queryRaw`SELECT "id" FROM "IdentificationReport" WHERE "id"=${id} FOR UPDATE`;
      await this.labIdentity(tx, actor, roles);
      const r = await loadClientReleaseReport(tx, kind, id);
      const allowed = testing
        ? ['DRAFT', 'UNDER_TESTING_REVIEW']
        : ['UNDER_ADMIN_REVIEW'];
      if (
        r.version !== version ||
        !allowed.includes(r.status) ||
        r.lockedAt ||
        labHasOpenCorrections(r.corrections) ||
        r.reviewedSigned ||
        r.data.reviewedBy ||
        (testing ? !!r.data.testedBy : !r.testedSigned)
      )
        throw new ConflictException(
          'Report changed or is not eligible for signing',
        );
      if (!r.complete)
        throw new BadRequestException(
          'Complete all mandatory fields before signing',
        );
      if (!testing && r.testedByUserId === actor.userId)
        throw new ForbiddenException('Tester cannot review their own report');
      if (kind === 'SYS') {
        const d = await tx.systemSuitabilityReportDetails.findUniqueOrThrow({
          where: { reportId: id },
        });
        V.fields(
          {
            ...d,
            dateTested: d.dateTested?.toISOString().slice(0, 10) ?? null,
            dateCompleted: d.dateCompleted?.toISOString().slice(0, 10) ?? null,
          },
          d.chapter,
        );
      }
      const signer = await tx.user.findUniqueOrThrow({
        where: { id: actor.userId },
        select: {
          name: true,
          userId: true,
          email: true,
          active: true,
          role: true,
        },
      });
      if (!signer.active || signer.role !== actor.role)
        throw new ForbiddenException('Signer is no longer authorized');
      const name = signer.name?.trim() || signer.userId?.trim() || signer.email;
      const now = new Date();
      const signature = testing
        ? { testedBy: name, testedDate: now, testedByUserId: actor.userId }
        : {
            reviewedBy: name,
            reviewedDate: now,
            reviewedByUserId: actor.userId,
          };
      let result;
      if (kind === 'SYS') {
        await tx.systemSuitabilityReportDetails.update({
          where: { reportId: id },
          data: signature,
        });
        const after = await tx.report.update({
          where: { id },
          data: { version: { increment: 1 }, updatedBy: actor.userId },
          include: OWN_INCLUDE,
        });
        await syncSystemSuitabilityDashboard(tx, after);
        result = ownDto(after);
      } else {
        const after = await tx.identificationReport.update({
          where: { id },
          data: {
            ...signature,
            version: { increment: 1 },
            updatedBy: actor.userId,
          },
        });
        result = identificationDto(after);
      }
      await tx.auditTrail.create({
        data: {
          action:
            kind === 'SYS'
              ? 'SYSTEM_SUITABILITY_SIGNED'
              : 'IDENTIFICATION_SIGNED',
          entity: kind === 'SYS' ? 'Report' : 'IdentificationReport',
          entityId: id,
          userId: actor.userId,
          role: actor.role,
          ipAddress: ip,
          reportNumber: r.data.reportNumber,
          details: reason,
          changes: identificationJson({
            kind,
            action,
            signerName: name,
            signedAt: now.toISOString(),
            status: r.status,
            priorVersion: version,
            signedVersion: version + 1,
            before: r.data,
            after: signature,
          }),
        },
      });
      return result;
    });
  }

  private async labIdentity(
    db: ClientReleaseDb,
    actor: ClientReleaseActor,
    roles: readonly UserRole[],
  ) {
    if (!actor?.userId || !roles.includes(actor.role))
      throw new ForbiddenException('Laboratory role required');
    const user = await db.user.findUnique({
      where: { id: actor.userId },
      select: { active: true, role: true },
    });
    if (!user?.active || user.role !== actor.role)
      throw new ForbiddenException('Active role required');
  }

  async state(actor: ClientReleaseActor, rawKind: string, id: string) {
    await this.labIdentity(this.prisma, actor, [
      ...CLIENT_RELEASE_TEST_ROLES,
      ...CLIENT_RELEASE_REVIEW_ROLES,
    ]);
    const kind = clientReleaseKindOf(rawKind);
    const r = await loadClientReleaseReport(this.prisma, kind, id);
    const release = await this.prisma.clientLabReportRelease.findUnique({
      where: { kind_reportId: { kind, reportId: id } },
    });
    const evidence =
      kind === 'ID'
        ? await this.prisma.identificationAttachment.findMany({
            where: { reportId: id, reportVersion: r.version },
            select: {
              id: true,
              filename: true,
              reportVersion: true,
              createdAt: true,
            },
          })
        : [];
    let released = false;
    if (release && r.clientCode) {
      try {
        await authorizeClientRelease(this.prisma, kind, id, r.clientCode);
        released = true;
      } catch (e) {
        if (!(e instanceof NotFoundException)) throw e;
      }
    }
    const reviewer = CLIENT_RELEASE_REVIEW_ROLES.includes(actor.role);
    const tester = CLIENT_RELEASE_TEST_ROLES.includes(actor.role);
    const canSubmit =
      tester &&
      r.testedSigned &&
      !r.reviewedSigned &&
      !labHasOpenCorrections(r.corrections) &&
      r.complete &&
      !r.lockedAt &&
      ['DRAFT', 'UNDER_TESTING_REVIEW'].includes(r.status);
    const adminReviewer = CLIENT_RELEASE_ADMIN_ROLES.includes(actor.role);
    const canSubmitAdmin =
      reviewer &&
      r.testedSigned &&
      !labHasOpenCorrections(r.corrections) &&
      r.complete &&
      !r.lockedAt &&
      ['UNDER_QA_REVIEW', 'UNDER_QA_FINAL_REVIEW'].includes(r.status);
    const canReview =
      adminReviewer &&
      r.testedSigned &&
      r.reviewedSigned &&
      r.testedByUserId !== r.reviewedByUserId &&
      !labHasOpenCorrections(r.corrections) &&
      r.complete &&
      !r.lockedAt &&
      r.status === 'UNDER_ADMIN_REVIEW';
    const legacyPublish =
      adminReviewer &&
      !released &&
      ['APPROVED', 'FINAL_APPROVED', 'LOCKED'].includes(r.status) &&
      r.approved &&
      r.testedSigned &&
      r.reviewedSigned &&
      r.testedByUserId !== r.reviewedByUserId;
    return {
      reportNumber: r.data.reportNumber,
      corrections: r.corrections,
      requestFields: labCorrectionFields(kind, r.data),
      canRequest:
        LAB_REQUEST_STATUSES.includes(r.status) &&
        !labHasOpenCorrections(r.corrections),
      canAccept:
        reviewer &&
        LAB_PENDING_STATUSES.includes(r.status) &&
        labHasOpenCorrections(r.corrections),
      canResolve:
        tester &&
        r.status === 'UNDER_TESTING_REVIEW' &&
        !r.lockedAt &&
        r.corrections.some(
          (c) =>
            c.status === 'OPEN' &&
            c.acceptedVersion !== undefined &&
            r.version > c.acceptedVersion,
        ),
      released,
      hasRelease: !!release,
      version: r.version,
      status: r.status,
      canSubmit,
      canSubmitAdmin,
      canReturn:
        kind === 'ID' &&
        reviewer &&
        r.status === 'UNDER_QA_REVIEW' &&
        !r.lockedAt,
      eligible: canReview || legacyPublish,
      canLock:
        reviewer &&
        released &&
        ['APPROVED', 'FINAL_APPROVED'].includes(r.status),
      canVoid: reviewer && r.status !== 'VOID',
      evidence,
      signedAttachmentId: release?.signedAttachmentId ?? null,
    };
  }

  async release(
    actor: ClientReleaseActor,
    rawKind: string,
    id: string,
    body: {
      action?: string;
      expectedVersion?: number;
      expectedStatus?: string;
      reason?: string;
      signedAttachmentId?: string;
      verified?: boolean;
      fieldKeys?: string[];
      fieldMessages?: Record<string, string>;
      correctionId?: string;
      eSignPassword?: string;
      confirmed?: boolean;
    },
    ip?: string,
  ) {
    const kind = clientReleaseKindOf(rawKind);
    const action = body?.action;
    if (
      ![
        'SUBMIT_QA',
        'SUBMIT_ADMIN',
        'RETURN_TESTING',
        'REVIEW',
        'APPROVE',
        'LOCK',
        'VOID',
        'RAISE_CORRECTION',
        'REQUEST_CHANGE',
        'ACCEPT_REQUEST',
        'REJECT_REQUEST',
        'RESOLVE_CORRECTION',
      ].includes(action || '') ||
      !Number.isSafeInteger(body?.expectedVersion) ||
      typeof body.expectedStatus !== 'string' ||
      typeof body.reason !== 'string' ||
      !body.reason.trim() ||
      body.reason.length > 500
    )
      throw new BadRequestException(
        'Action, current status, version and reason required',
      );
    return this.prisma.$transaction(async (tx) => {
      const requesting =
        action === 'RAISE_CORRECTION' || action === 'REQUEST_CHANGE';
      if (
        action === 'APPROVE' ||
        (requesting && actor.role === UserRole.CLIENT)
      )
        await clientReleaseIdentity(tx, actor);
      else
        await this.labIdentity(
          tx,
          actor,
          requesting
            ? [...CLIENT_RELEASE_TEST_ROLES, ...CLIENT_RELEASE_REVIEW_ROLES]
            : ['SUBMIT_QA', 'RESOLVE_CORRECTION'].includes(action || '')
              ? CLIENT_RELEASE_TEST_ROLES
              : action === 'REVIEW'
                ? CLIENT_RELEASE_ADMIN_ROLES
                : CLIENT_RELEASE_REVIEW_ROLES,
        );
      if (kind === 'SYS')
        await tx.$queryRaw`SELECT "id" FROM "Report" WHERE "id"=${id} FOR UPDATE`;
      else
        await tx.$queryRaw`SELECT "id" FROM "IdentificationReport" WHERE "id"=${id} FOR UPDATE`;
      const r = await loadClientReleaseReport(tx, kind, id);
      if (
        r.version !== body.expectedVersion ||
        r.status !== body.expectedStatus
      )
        throw new ConflictException(
          'Report changed. Reload before continuing.',
        );
      let to: ReportStatus = r.status;
      let signedAttachmentId: string | null = null;
      // In-flight reports signed under the previous QA-signing workflow must be
      // signed again by Admin. Preserve the prior signature in the audit trail.
      const resetPriorReview =
        action === 'SUBMIT_ADMIN' &&
        !!(r.data.reviewedBy || r.data.reviewedDate || r.reviewedByUserId);
      const clearedReview = {
        reviewedBy: null,
        reviewedByUserId: null,
        reviewedDate: null,
      };
      const now = new Date();
      if (
        requesting ||
        action === 'ACCEPT_REQUEST' ||
        action === 'REJECT_REQUEST' ||
        action === 'RESOLVE_CORRECTION'
      ) {
        const corrections = [...r.corrections];
        const beforeCorrections = [...corrections];
        let next = r.status;
        let bump = false;
        if (requesting) {
          if (
            !LAB_REQUEST_STATUSES.includes(r.status) ||
            labHasOpenCorrections(corrections)
          )
            throw new ConflictException(
              'Report already has an open request or is not eligible',
            );
          if (actor.role === UserRole.CLIENT) {
            if (
              !['UNDER_CLIENT_REVIEW', 'APPROVED', 'FINAL_APPROVED'].includes(
                r.status,
              ) ||
              !actor.clientCode
            )
              throw new ForbiddenException('Client review required');
            await authorizeClientRelease(tx, kind, id, actor.clientCode);
          }
          const allowed = new Set(
            labCorrectionFields(kind, r.data).map((f) => f.key),
          );
          const keys = body.fieldKeys;
          if (
            !Array.isArray(keys) ||
            !keys.length ||
            keys.length > 30 ||
            keys.some((k) => typeof k !== 'string' || !allowed.has(k))
          )
            throw new BadRequestException('Select valid report fields');
          const messages = body.fieldMessages;
          if (
            messages !== undefined &&
            (!messages ||
              typeof messages !== 'object' ||
              Array.isArray(messages) ||
              Object.keys(messages).some((k) => !keys.includes(k)) ||
              keys.some(
                (k) =>
                  !Object.prototype.hasOwnProperty.call(messages, k) ||
                  typeof messages[k] !== 'string' ||
                  !messages[k].trim() ||
                  messages[k].length > 500,
              ))
          )
            throw new BadRequestException(
              'Each selected field requires a valid correction message',
            );
          const requestId = randomUUID();
          for (const fieldKey of new Set(keys))
            corrections.push({
              id: randomUUID(),
              requestId,
              fieldKey,
              message: messages
                ? messages[fieldKey].trim()
                : body.reason!.trim(),
              kind: action === 'RAISE_CORRECTION' ? 'CORRECTION' : 'CHANGE',
              status: 'OPEN',
              requestedByRole: actor.role,
              requestedByUserId: actor.userId,
              createdAt: now.toISOString(),
              requestVersion: r.version,
              previousStatus: r.status,
            });
          next =
            action === 'RAISE_CORRECTION'
              ? ReportStatus.CORRECTION_REQUESTED
              : ReportStatus.CHANGE_REQUESTED;
        } else if (action === 'ACCEPT_REQUEST') {
          if (
            !LAB_PENDING_STATUSES.includes(r.status) ||
            !labHasOpenCorrections(corrections)
          )
            throw new ConflictException('No pending request');
          for (let i = 0; i < corrections.length; i++)
            if (corrections[i].status === 'OPEN')
              corrections[i] = {
                ...corrections[i],
                acceptedVersion: r.version + 1,
              };
          next = ReportStatus.UNDER_TESTING_REVIEW;
          bump = true;
        } else if (action === 'REJECT_REQUEST') {
          const pending = corrections.filter((c) => c.status === 'OPEN');
          if (
            !LAB_PENDING_STATUSES.includes(r.status) ||
            !pending.length ||
            !LAB_REQUEST_STATUSES.includes(pending[0].previousStatus) ||
            pending.some((c) => c.previousStatus !== pending[0].previousStatus)
          )
            throw new ConflictException('No valid pending request');
          next = pending[0].previousStatus;
          for (let i = 0; i < corrections.length; i++)
            if (corrections[i].status === 'OPEN')
              corrections[i] = {
                ...corrections[i],
                status: 'RESOLVED',
                resolutionNote: 'Request declined: ' + body.reason!.trim(),
                resolvedByUserId: actor.userId,
                resolvedAt: now.toISOString(),
              };
        } else {
          if (r.status !== ReportStatus.UNDER_TESTING_REVIEW || r.lockedAt)
            throw new ConflictException('Report must be returned to testing');
          const index = corrections.findIndex(
            (c) => c.id === body.correctionId && c.status === 'OPEN',
          );
          const item = corrections[index];
          if (
            !item ||
            item.acceptedVersion === undefined ||
            r.version <= item.acceptedVersion
          )
            throw new ConflictException(
              'Save the corrected report before resolving this item',
            );
          corrections[index] = {
            ...item,
            status: 'RESOLVED',
            resolutionNote: body.reason!.trim(),
            resolvedByUserId: actor.userId,
            resolvedAt: now.toISOString(),
          };
        }
        const log = identificationJson(corrections);
        const update = {
          status: next,
          updatedBy: actor.userId,
          ...(bump ? { version: { increment: 1 }, lockedAt: null } : {}),
        };
        if (kind === 'SYS') {
          await tx.systemSuitabilityReportDetails.update({
            where: { reportId: id },
            data: {
              corrections: log,
              ...(bump
                ? {
                    testedBy: null,
                    testedByUserId: null,
                    testedDate: null,
                    reviewedBy: null,
                    reviewedByUserId: null,
                    reviewedDate: null,
                  }
                : {}),
            },
          });
          const after = await tx.report.update({
            where: { id },
            data: update,
            include: OWN_INCLUDE,
          });
          if (bump)
            await tx.attachment.updateMany({
              where: {
                reportId: id,
                visibility: { in: ['ALL', 'CLIENT_ONLY'] },
              },
              data: { visibility: 'LAB_ONLY' },
            });
          if (next !== r.status)
            await tx.statusHistory.create({
              data: {
                reportId: id,
                from: r.status,
                to: next,
                reason: body.reason!.trim(),
                userId: actor.userId,
                role: actor.role,
                ipAddress: ip,
              },
            });
          await syncSystemSuitabilityDashboard(tx, after);
        } else
          await tx.identificationReport.update({
            where: { id },
            data: {
              ...update,
              corrections: log,
              ...(bump
                ? {
                    testedBy: null,
                    testedByUserId: null,
                    testedDate: null,
                    reviewedBy: null,
                    reviewedByUserId: null,
                    reviewedDate: null,
                  }
                : {}),
            },
          });
        await tx.auditTrail.create({
          data: {
            action: 'LAB_REPORT_' + action,
            entity: kind === 'SYS' ? 'Report' : 'IdentificationReport',
            entityId: id,
            userId: actor.userId,
            role: actor.role,
            ipAddress: ip,
            details: body.reason!.trim(),
            reportNumber: r.data.reportNumber,
            changes: identificationJson({
              kind,
              from: r.status,
              to: next,
              reportVersion: r.version,
              before: beforeCorrections,
              after: corrections,
              signaturesInvalidated: bump,
              priorReport: bump ? r.data : undefined,
              clientAttachmentsHidden: bump && kind === 'SYS',
            }),
          },
        });
        return { status: next, version: r.version + (bump ? 1 : 0) };
      }
      if (
        ['SUBMIT_QA', 'SUBMIT_ADMIN', 'REVIEW', 'APPROVE', 'LOCK'].includes(
          action || '',
        ) &&
        labHasOpenCorrections(r.corrections)
      )
        throw new ConflictException('Resolve all requested corrections first');
      if (
        action === 'SUBMIT_QA' ||
        action === 'SUBMIT_ADMIN' ||
        action === 'REVIEW'
      ) {
        // A separate verified authorization moves the signed report to the next stage.
        const password = body.eSignPassword;
        if (
          body.confirmed !== true ||
          typeof password !== 'string' ||
          !password ||
          password.length > 1024
        )
          throw new BadRequestException(
            'Electronic approval confirmation and password required',
          );
        await this.esign.verifyPassword(actor.userId, password);
        if (!r.complete || !r.testedSigned)
          throw new ConflictException(
            'Tested By signature and completed fields required',
          );
        if (action === 'SUBMIT_QA') {
          if (
            !['DRAFT', 'UNDER_TESTING_REVIEW'].includes(r.status) ||
            r.lockedAt ||
            r.reviewedSigned
          )
            throw new ConflictException(
              'Report is not awaiting testing approval',
            );
          to = ReportStatus.UNDER_QA_REVIEW;
        } else if (action === 'SUBMIT_ADMIN') {
          if (
            !['UNDER_QA_REVIEW', 'UNDER_QA_FINAL_REVIEW'].includes(r.status) ||
            r.lockedAt
          )
            throw new ConflictException('Report is not awaiting QA approval');
          to = ReportStatus.UNDER_ADMIN_REVIEW;
        } else {
          const legacy =
            ['APPROVED', 'FINAL_APPROVED', 'LOCKED'].includes(r.status) &&
            r.approved;
          if (
            !r.clientCode ||
            !r.reviewedSigned ||
            r.testedByUserId === r.reviewedByUserId ||
            !(legacy || (r.status === 'UNDER_ADMIN_REVIEW' && !r.lockedAt))
          )
            throw new ConflictException(
              'Reviewed By signature and Admin approval required',
            );
          await clientReleaseSourceForm(tx, r.sourceId, r.clientCode);
          if (!legacy) to = ReportStatus.UNDER_CLIENT_REVIEW;
          if (legacy) {
            const existing = await tx.clientLabReportRelease.findUnique({
              where: { kind_reportId: { kind, reportId: id } },
            });
            if (existing && existing.reportVersion === r.version)
              throw new ConflictException('Already released');
          }
          const data = {
            clientCode: r.clientCode,
            reportVersion: r.version,
            signedAttachmentId: null,
            releasedBy: actor.userId,
            releasedAt: now,
          };
          await tx.clientLabReportRelease.upsert({
            where: { kind_reportId: { kind, reportId: id } },
            create: { kind, reportId: id, ...data },
            update: data,
          });
        }
      } else if (action === 'RETURN_TESTING') {
        if (kind !== 'ID' || r.status !== 'UNDER_QA_REVIEW' || r.lockedAt)
          throw new ConflictException(
            'Only an ID report awaiting QA can be returned to testing',
          );
        to = ReportStatus.UNDER_TESTING_REVIEW;
      } else if (action === 'APPROVE') {
        if (r.status !== 'UNDER_CLIENT_REVIEW' || !actor.clientCode)
          throw new ConflictException('Report is not awaiting client approval');
        await authorizeClientRelease(tx, kind, id, actor.clientCode);
        to = ReportStatus.APPROVED;
      } else if (action === 'LOCK') {
        if (!r.clientCode || !['APPROVED', 'FINAL_APPROVED'].includes(r.status))
          throw new ConflictException(
            'Only client-approved reports can be locked',
          );
        await authorizeClientRelease(tx, kind, id, r.clientCode);
        to = ReportStatus.LOCKED;
      } else if (action === 'VOID') {
        if (r.status === 'VOID') throw new ConflictException('Already void');
        to = ReportStatus.VOID;
      }
      if (to !== r.status) {
        const data = {
          status: to,
          updatedBy: actor.userId,
          ...(['UNDER_CLIENT_REVIEW', 'APPROVED', 'LOCKED', 'VOID'].includes(to)
            ? { lockedAt: r.lockedAt ?? now }
            : {}),
        };
        // Only invalidating a previous signature changes the content version here.
        if (resetPriorReview && kind === 'SYS') {
          await tx.systemSuitabilityReportDetails.update({
            where: { reportId: id },
            data: clearedReview,
          });
        }
        if (kind === 'SYS') {
          const after = await tx.report.update({
            where: { id },
            data: {
              ...data,
              ...(resetPriorReview ? { version: { increment: 1 } } : {}),
            },
            include: OWN_INCLUDE,
          });
          await tx.statusHistory.create({
            data: {
              reportId: id,
              from: r.status,
              to,
              reason: body.reason!.trim(),
              userId: actor.userId,
              role: actor.role,
              ipAddress: ip,
            },
          });
          await syncSystemSuitabilityDashboard(tx, after);
        } else
          await tx.identificationReport.update({
            where: { id },
            data: {
              ...data,
              ...(resetPriorReview
                ? { ...clearedReview, version: { increment: 1 } }
                : {}),
              ...(action === 'RETURN_TESTING'
                ? {
                    version: { increment: 1 },
                    testedBy: null,
                    testedByUserId: null,
                    testedDate: null,
                    reviewedBy: null,
                    reviewedByUserId: null,
                    reviewedDate: null,
                  }
                : {}),
            },
          });
      }
      await tx.auditTrail.create({
        data: {
          action: 'LAB_REPORT_' + action,
          entity: kind === 'SYS' ? 'Report' : 'IdentificationReport',
          entityId: id,
          userId: actor.userId,
          role: actor.role,
          ipAddress: ip,
          details: body.reason!.trim(),
          reportNumber: r.data.reportNumber,
          changes: identificationJson({
            kind,
            from: r.status,
            to,
            reportVersion: r.version,
            signedAttachmentId,
            verified: body.verified === true,
            electronicApproval: [
              'SUBMIT_QA',
              'SUBMIT_ADMIN',
              'REVIEW',
            ].includes(action || ''),
            previousReviewSignature: resetPriorReview
              ? {
                  name: r.data.reviewedBy,
                  userId: r.reviewedByUserId,
                  date: r.data.reviewedDate,
                }
              : undefined,
            resultingVersion:
              r.version +
              (resetPriorReview || action === 'RETURN_TESTING' ? 1 : 0),
          }),
        },
      });
      return {
        status: to,
        version:
          r.version + (resetPriorReview || action === 'RETURN_TESTING' ? 1 : 0),
      };
    });
  }
  async revoke(
    actor: ClientReleaseActor,
    rawKind: string,
    id: string,
    body: { reason?: string },
    ip?: string,
  ) {
    await clientReleaseIdentity(this.prisma, actor, true);
    throw new BadRequestException(
      'Use the controlled VOID status action instead of revoking client visibility.',
    );
  }
  async read(actor: ClientReleaseActor, rawKind: string, id: string) {
    const u = await clientReleaseIdentity(this.prisma, actor);
    const kind = clientReleaseKindOf(rawKind);
    const { r, source, evidence, release } = await authorizeClientRelease(
      this.prisma,
      kind,
      id,
      u.clientCode!,
    );
    const attachments =
      r.status === 'VOID' || LAB_PENDING_STATUSES.includes(r.status)
        ? []
        : kind === 'SYS'
          ? await this.prisma.attachment.findMany({
              where: {
                reportId: id,
                deletedAt: null,
                visibility: { in: ['ALL', 'CLIENT_ONLY'] },
              },
              select: { id: true, filename: true, createdAt: true },
            })
          : evidence
            ? [
                {
                  id: evidence.id,
                  filename: evidence.filename,
                  createdAt: evidence.createdAt,
                },
              ]
            : [];
    return {
      report:
        kind === 'ID' &&
        (evidence ||
          r.status === 'VOID' ||
          LAB_PENDING_STATUSES.includes(r.status))
          ? {
              id: r.id,
              reportNumber: r.data.reportNumber,
              status: r.status,
              version: r.version,
            }
          : { ...r.data, corrections: labClientCorrections(r.corrections) },
      correctionReport:
        kind === 'ID' &&
        ['UNDER_CLIENT_REVIEW', 'APPROVED', 'FINAL_APPROVED'].includes(
          r.status,
        ) &&
        !labHasOpenCorrections(r.corrections)
          ? { ...r.data, corrections: labClientCorrections(r.corrections) }
          : undefined,
      source,
      attachments,
      releasedAt: release.releasedAt,
      signedAttachmentId:
        r.status === 'VOID' || LAB_PENDING_STATUSES.includes(r.status)
          ? null
          : (evidence?.id ?? null),
      corrections: labClientCorrections(r.corrections),
      requestFields: labCorrectionFields(kind, r.data),
      canRequest:
        ['UNDER_CLIENT_REVIEW', 'APPROVED', 'FINAL_APPROVED'].includes(
          r.status,
        ) && !labHasOpenCorrections(r.corrections),
    };
  }
  async file(
    actor: ClientReleaseActor,
    rawKind: string,
    id: string,
    attId: string,
  ) {
    const u = await clientReleaseIdentity(this.prisma, actor);
    const kind = clientReleaseKindOf(rawKind);
    const { r, evidence } = await authorizeClientRelease(
      this.prisma,
      kind,
      id,
      u.clientCode!,
    );
    if (r.status === 'VOID' || LAB_PENDING_STATUSES.includes(r.status))
      throw new ForbiddenException(
        'Void or disputed report files cannot be downloaded',
      );
    const a =
      kind === 'SYS'
        ? await this.prisma.attachment.findFirst({
            where: {
              id: attId,
              reportId: id,
              deletedAt: null,
              visibility: { in: ['ALL', 'CLIENT_ONLY'] },
            },
            select: { filename: true, storageKey: true },
          })
        : evidence?.id === attId
          ? evidence
          : null;
    if (!a) throw new NotFoundException('Attachment not found');
    await this.storage.stat(a.storageKey);
    const ext = path.extname(a.filename).toLowerCase();
    return {
      filename: a.filename,
      mime:
        ext === '.pdf'
          ? 'application/pdf'
          : ext === '.png'
            ? 'image/png'
            : ['.jpg', '.jpeg'].includes(ext)
              ? 'image/jpeg'
              : 'application/octet-stream',
      stream: await this.storage.createReadStream(a.storageKey),
    };
  }
}
