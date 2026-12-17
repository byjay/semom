import type { DirectoryContact, MeetingMemo } from '../types/meeting.ts';
import { hasSubstantiveMeetingContent } from './calendarLogic.ts';
import {
  type DuplicateDirectoryMatch,
  type DuplicateResolutionMode,
  type FollowUpEmailDraft,
  findDuplicateDirectoryContact,
} from './momLogic.ts';

export interface ScannedCardPayload {
  name: string;
  title: string;
  company: string;
  department: string;
  email: string;
  phone: string;
  isInternal: boolean;
}

export type BatchCardScanStatus = 'pending' | 'scanning' | 'done' | 'error';

export interface ScannedCardQueueItem {
  id: string;
  sourceFileName: string;
  previewUrl: string | null;
  rotationDeg: number;
  status: BatchCardScanStatus;
  errorMessage?: string;
  selected: boolean;
  card: ScannedCardPayload;
  resolution: DuplicateResolutionMode;
}

export interface AnnotatedBatchCardItem extends ScannedCardQueueItem {
  directoryDuplicate: DuplicateDirectoryMatch;
  batchDuplicateIndex: number | null;
  hasAnyDuplicate: boolean;
  isValidForRegistration: boolean;
}

export interface BatchQueueSummary {
  totalCount: number;
  selectedCount: number;
  validSelectedCount: number;
  scanningCount: number;
  errorCount: number;
  duplicateSelectedCount: number;
  emailableSelectedCount: number;
  missingRequiredSelectedCount: number;
}

export function createEmptyScannedCard(): ScannedCardPayload {
  return {
    name: '',
    title: '',
    company: '',
    department: '',
    email: '',
    phone: '',
    isInternal: false,
  };
}

export function formatKoreanPhoneNumber(raw?: string): string {
  const cleaned = String(raw || '')
    .replace(/^\+?82[-\s]?/, '0')
    .replace(/[^0-9+]/g, '');
  if (!cleaned) return String(raw || '').trim();
  if (cleaned.startsWith('+') && !cleaned.startsWith('+82')) {
    return String(raw || '').trim();
  }
  const digits = cleaned.startsWith('0') ? cleaned : `0${cleaned}`;
  if (/^01[016789]\d{8}$/.test(digits)) {
    return `${digits.slice(0, 3)}-${digits.slice(3, 7)}-${digits.slice(7)}`;
  }
  if (/^01[016789]\d{7}$/.test(digits)) {
    return `${digits.slice(0, 3)}-${digits.slice(3, 6)}-${digits.slice(6)}`;
  }
  if (/^02\d{8}$/.test(digits)) {
    return `02-${digits.slice(2, 6)}-${digits.slice(6)}`;
  }
  if (/^02\d{7}$/.test(digits)) {
    return `02-${digits.slice(2, 5)}-${digits.slice(5)}`;
  }
  if (/^0[3-9]\d\d{7}$/.test(digits)) {
    return `${digits.slice(0, 3)}-${digits.slice(3, 6)}-${digits.slice(6)}`;
  }
  if (/^0[3-9]\d\d{8}$/.test(digits)) {
    return `${digits.slice(0, 3)}-${digits.slice(3, 7)}-${digits.slice(7)}`;
  }
  if (/^(070|050\d)\d{7,8}$/.test(digits)) {
    const areaLen = digits.startsWith('050') ? 4 : 3;
    const rest = digits.slice(areaLen);
    if (rest.length === 8) {
      return `${digits.slice(0, areaLen)}-${rest.slice(0, 4)}-${rest.slice(4)}`;
    }
    if (rest.length === 7) {
      return `${digits.slice(0, areaLen)}-${rest.slice(0, 3)}-${rest.slice(3)}`;
    }
  }
  return String(raw || '').trim();
}

export function sanitizeScannedCard(
  raw: Partial<ScannedCardPayload> | null | undefined
): ScannedCardPayload {
  const email = String(raw?.email || '').trim();
  const company = String(raw?.company || '').trim();
  const formattedPhone = formatKoreanPhoneNumber(raw?.phone);
  const autoInternal =
    Boolean(raw?.isInternal) ||
    /@seastar/i.test(email) ||
    /^(seastar|씨스타|세아스타)/i.test(company);

  return {
    name: String(raw?.name || '').trim(),
    title: String(raw?.title || '').trim(),
    company,
    department: String(raw?.department || '').trim(),
    email,
    phone: formattedPhone,
    isInternal: autoInternal,
  };
}

/**
 * Deterministic offline parser for QR vCard (BEGIN:VCARD), MECARD:, or pasted email signature / card text.
 * Enables instant field extraction even when GEMINI_API_KEY is unset.
 */
export function parseBusinessCardRawText(rawText: string): ScannedCardPayload {
  const text = (rawText || '').trim();
  if (!text) return createEmptyScannedCard();

  // 1. vCard 2.1 / 3.0 / 4.0 format
  if (/BEGIN:VCARD/i.test(text)) {
    const getVCardField = (keyRegex: RegExp): string => {
      for (const line of text.split(/\r?\n/)) {
        const idx = line.indexOf(':');
        if (idx < 0) continue;
        const prop = line.slice(0, idx);
        const val = line.slice(idx + 1).trim();
        if (keyRegex.test(prop) && val) {
          return val.replace(/\\n/g, ' ').replace(/\\([,;\\])/g, '$1').trim();
        }
      }
      return '';
    };
    const fn = getVCardField(/^FN(\b|;)/i);
    const nRaw = getVCardField(/^N(\b|;)/i);
    const nParts = nRaw.split(';').map((s) => s.trim()).filter(Boolean);
    const orgRaw = getVCardField(/^ORG(\b|;)/i);
    const orgParts = orgRaw.split(';').map((s) => s.trim()).filter(Boolean);
    const title = getVCardField(/^TITLE(\b|;)/i);
    const tel =
      getVCardField(/^TEL;[^:]*CELL/i) || getVCardField(/^TEL(\b|;)/i);
    const email = getVCardField(/^EMAIL(\b|;)/i);
    return sanitizeScannedCard({
      name: fn || nParts.join(''),
      company: orgParts[0] || '',
      department: orgParts[1] || '',
      title,
      phone: tel,
      email,
    });
  }

  // 2. MECARD format (MECARD:N:홍길동;ORG:회사명;TEL:010...;EMAIL:...;;)
  if (/^MECARD:/i.test(text)) {
    const body = text.replace(/^MECARD:/i, '');
    const pick = (tag: string) => {
      const m = new RegExp(`(?:^|;)${tag}:([^;]+)`, 'i').exec(body);
      return m ? m[1].trim() : '';
    };
    return sanitizeScannedCard({
      name: pick('N').replace(/,/g, ' ').trim(),
      company: pick('ORG'),
      title: pick('TITLE'),
      phone: pick('TEL'),
      email: pick('EMAIL'),
    });
  }

  // 3. Freeform Korean / English business card or email signature text
  const emailMatch = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/.exec(text);
  const email = emailMatch ? emailMatch[0].trim() : '';

  const phoneCandidates = Array.from(
    text.matchAll(/(?:\+?82[-\s.]?)?0?(?:1[016789]|2|[3-9]\d)[-\s.)]*\d{3,4}[-\s.]*\d{4}/g)
  ).map((m) => m[0].trim());
  const mobileFirst =
    phoneCandidates.find((p) => /0?1[016789]/.test(p)) || phoneCandidates[0] || '';

  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  const TITLE_REGEX =
    /(대표이사|대표|부사장|사장|회장|전무이사|전무|상무이사|상무|이사|본부장|센터장|실장|팀장|부장|차장|과장|대리|주임|계장|사원|연구원|수석연구원|책임연구원|선임연구원|매니저|소장|원장|CEO|CTO|CFO|COO|VP|Director|Manager|Engineer)/i;
  const COMPANY_HINT_REGEX =
    /(㈜|\(주\)|주식회사|엔지니어링|조선|해양|중공업|시스템|솔루션|테크|건설|산업|씨스타|세아스타|SEASTAR|Co\.,?\s*Ltd|Inc\.|Corp\.|LLC)/i;
  const DEPT_HINT_REGEX = /(사업부|본부|센터|연구소|그룹|팀|실|부)$/;

  let company = '';
  let department = '';
  let title = '';
  let name = '';

  for (const line of lines) {
    const cleaned = line
      .replace(/(?:E-?mail|Mail|Tel|Mobile|H\.?P\.?|Phone|Fax|Web|Addr)\s*[:.]?\s*/gi, '')
      .trim();
    if (!cleaned || cleaned.includes('@') || /^https?:\/\//i.test(cleaned)) {
      continue;
    }
    if (!company && COMPANY_HINT_REGEX.test(cleaned)) {
      company = cleaned;
      continue;
    }
    if (!department && DEPT_HINT_REGEX.test(cleaned) && cleaned.length <= 20) {
      department = cleaned;
      continue;
    }
    const titleMatch = TITLE_REGEX.exec(cleaned);
    if (titleMatch && !title) {
      title = titleMatch[1];
      const remaining = cleaned
        .replace(titleMatch[0], ' ')
        .replace(/[·/|]/g, ' ')
        .trim();
      if (!name && /^[가-힣]{2,4}$/.test(remaining)) {
        name = remaining;
      } else if (!department && remaining && DEPT_HINT_REGEX.test(remaining)) {
        department = remaining;
      }
      continue;
    }
    if (
      !name &&
      /^[가-힣]{2,4}(?:\s+[가-힣]{2,4})?$/.test(cleaned) &&
      !COMPANY_HINT_REGEX.test(cleaned)
    ) {
      name = cleaned.replace(/\s+/g, '');
      continue;
    }
    if (!name && /^[A-Z][a-z]+(?:\s+[A-Z][a-z]+){1,2}$/.test(cleaned)) {
      name = cleaned;
    }
  }

  return sanitizeScannedCard({
    name,
    title,
    company,
    department,
    email,
    phone: mobileFirst,
  });
}

export function isNonEmptyCardCandidate(card: ScannedCardPayload): boolean {
  return Boolean(
    card.name || card.company || card.email || card.phone || card.title
  );
}

/**
 * Normalizes /api/ai/ocr-business-card response supporting both:
 * - { cards: [...] } (multiple cards detected in one photo or batch)
 * - { card: {...} } (legacy single-card response)
 */
export function normalizeOcrCardsResponse(payload: {
  cards?: Array<Partial<ScannedCardPayload>>;
  card?: Partial<ScannedCardPayload>;
}): ScannedCardPayload[] {
  const rawList = Array.isArray(payload.cards)
    ? payload.cards
    : payload.card
      ? [payload.card]
      : [];

  const sanitized = rawList
    .map((item) => sanitizeScannedCard(item))
    .filter(isNonEmptyCardCandidate);

  if (sanitized.length === 0 && payload.card) {
    return [sanitizeScannedCard(payload.card)];
  }
  return sanitized;
}

function normalizeEmailKey(email: string): string {
  return email.trim().toLowerCase();
}

function normalizeNameCompanyKey(name: string, company: string): string {
  const n = name.trim().toLowerCase().replace(/\s+/g, '');
  const c = company.trim().toLowerCase().replace(/\s+/g, '');
  return n && c ? `${n}::${c}` : '';
}

/**
 * Checks every card in the multi-card queue against BOTH:
 * 1) the existing bmail DirectoryContact list, and
 * 2) earlier cards inside the same uploaded batch.
 */
export function annotateBatchDuplicates(
  items: ScannedCardQueueItem[],
  directory: DirectoryContact[]
): AnnotatedBatchCardItem[] {
  const seenEmails = new Map<string, number>();
  const seenNameCompany = new Map<string, number>();

  return items.map((item, idx) => {
    const cleanCard = sanitizeScannedCard(item.card);
    const directoryDuplicate = findDuplicateDirectoryContact(
      {
        name: cleanCard.name,
        company: cleanCard.company,
        email: cleanCard.email,
      },
      directory
    );

    const emailKey = normalizeEmailKey(cleanCard.email);
    const nameCompanyKey = normalizeNameCompanyKey(
      cleanCard.name,
      cleanCard.company
    );

    let batchDuplicateIndex: number | null = null;
    if (emailKey && seenEmails.has(emailKey)) {
      batchDuplicateIndex = seenEmails.get(emailKey)!;
    } else if (nameCompanyKey && seenNameCompany.has(nameCompanyKey)) {
      batchDuplicateIndex = seenNameCompany.get(nameCompanyKey)!;
    }

    if (item.selected && item.status !== 'error') {
      if (emailKey && !seenEmails.has(emailKey)) {
        seenEmails.set(emailKey, idx);
      }
      if (nameCompanyKey && !seenNameCompany.has(nameCompanyKey)) {
        seenNameCompany.set(nameCompanyKey, idx);
      }
    }

    const isValidForRegistration = Boolean(cleanCard.name && cleanCard.company);
    const hasAnyDuplicate =
      directoryDuplicate.isDuplicate || batchDuplicateIndex !== null;

    return {
      ...item,
      card: cleanCard,
      directoryDuplicate,
      batchDuplicateIndex,
      hasAnyDuplicate,
      isValidForRegistration,
    };
  });
}

export function summarizeBatchCardQueue(
  annotated: AnnotatedBatchCardItem[]
): BatchQueueSummary {
  let selectedCount = 0;
  let validSelectedCount = 0;
  let scanningCount = 0;
  let errorCount = 0;
  let duplicateSelectedCount = 0;
  let emailableSelectedCount = 0;
  let missingRequiredSelectedCount = 0;

  for (const item of annotated) {
    if (item.status === 'scanning' || item.status === 'pending') {
      scanningCount += 1;
    }
    if (item.status === 'error') {
      errorCount += 1;
    }
    if (!item.selected) continue;
    selectedCount += 1;
    if (item.isValidForRegistration) {
      validSelectedCount += 1;
    } else if (item.status === 'done') {
      missingRequiredSelectedCount += 1;
    }
    if (item.hasAnyDuplicate) {
      duplicateSelectedCount += 1;
    }
    if (item.card.email.trim()) {
      emailableSelectedCount += 1;
    }
  }

  return {
    totalCount: annotated.length,
    selectedCount,
    validSelectedCount,
    scanningCount,
    errorCount,
    duplicateSelectedCount,
    emailableSelectedCount,
    missingRequiredSelectedCount,
  };
}

export function buildBatchCardsEmailDraft(params: {
  cards: ScannedCardPayload[];
  memo: MeetingMemo;
}): FollowUpEmailDraft {
  const uniqueEmails = new Map<string, string>();
  const recipientLabels: string[] = [];

  for (const c of params.cards) {
    const email = c.email.trim();
    if (email) {
      const lower = email.toLowerCase();
      if (!uniqueEmails.has(lower)) {
        uniqueEmails.set(lower, email);
      }
    }
    const label = `${c.company} ${c.name}${c.title ? ` ${c.title}` : ''}`.trim();
    if (label) recipientLabels.push(label);
  }

  const to = Array.from(uniqueEmails.values()).join(', ');
  const { memo } = params;
  const hasMemo = hasSubstantiveMeetingContent(memo);
  const projectLabel = memo.projectName?.trim() || 'Sedms';
  const senderName = memo.author?.trim() || '담당자';
  const senderDept = memo.department?.trim() || 'SGW 스마트 그룹웨어';

  const subject =
    hasMemo && memo.topic.trim()
      ? `[SGW 회의록·업무 공유] ${memo.topic.trim()} (${memo.docNumber})`
      : `[SGW 업무 연락] ${recipientLabels.slice(0, 2).join(', ')}${
          recipientLabels.length > 2 ? ` 외 ${recipientLabels.length - 2}명` : ''
        } (${projectLabel})`;

  const bodyLines = [
    `수신: ${recipientLabels.join(', ') || '담당자'} 님`,
    '',
    `안녕하세요, ${senderName} (${senderDept})입니다.`,
    `bmail 주소록 일괄 등록(${params.cards.length}명)과 함께 [${projectLabel}] 프로젝트 관련 업무 및 회의 내용을 공유드립니다.`,
    '',
  ];

  if (hasMemo && memo.executiveSummary.trim()) {
    bodyLines.push('[회의 핵심 요약]', memo.executiveSummary.trim(), '');
  }

  if (hasMemo && memo.actionItems.length > 0) {
    bodyLines.push(
      '[주요 실행 과제]',
      ...memo.actionItems
        .slice(0, 8)
        .map(
          (a, idx) =>
            `${idx + 1}. [${a.dueDate}] (${a.company} ${a.assignee}${
              a.targetRecipient ? ` → ${a.targetRecipient}` : ''
            }) ${a.task}`
        ),
      ''
    );
  }

  bodyLines.push('확인 후 회신 부탁드립니다.', '감사합니다.', '', `${senderName} 드림`);

  return {
    to,
    cc: '',
    subject,
    body: bodyLines.join('\n'),
    dispatchType: '초기송부',
  };
}
