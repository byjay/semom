export interface VCardContactInput {
  name: string;
  company?: string;
  title?: string;
  department?: string;
  phone?: string;
  email?: string;
  note?: string;
}

function escapeVCardText(value?: string): string {
  return (value || '')
    .replace(/\\/g, '\\\\')
    .replace(/\r?\n/g, '\\n')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .trim();
}

export function buildVCardString(contact: VCardContactInput): string {
  const cleanName = (contact.name || '').trim() || '담당자';
  const cleanCompany = (contact.company || '').trim();
  const cleanDept = (contact.department || '').trim();
  const cleanTitle = (contact.title || '').trim();
  const cleanPhone = (contact.phone || '').trim();
  const cleanEmail = (contact.email || '').trim();

  const orgParts = [cleanCompany, cleanDept].filter(Boolean).map(escapeVCardText);
  const noteText =
    contact.note?.trim() ||
    'SGW 스마트 그룹웨어 · bmail 주소록에서 저장된 명함 연락처';

  const lines: string[] = [
    'BEGIN:VCARD',
    'VERSION:3.0',
    `FN;CHARSET=UTF-8:${escapeVCardText(cleanName)}`,
    `N;CHARSET=UTF-8:${escapeVCardText(cleanName)};;;;`,
  ];

  if (orgParts.length > 0) {
    lines.push(`ORG;CHARSET=UTF-8:${orgParts.join(';')}`);
  }
  if (cleanTitle) {
    lines.push(`TITLE;CHARSET=UTF-8:${escapeVCardText(cleanTitle)}`);
  }
  if (cleanPhone) {
    lines.push(`TEL;TYPE=CELL,VOICE:${cleanPhone}`);
  }
  if (cleanEmail) {
    lines.push(`EMAIL;TYPE=WORK,INTERNET:${cleanEmail}`);
  }
  lines.push(`NOTE;CHARSET=UTF-8:${escapeVCardText(noteText)}`);
  lines.push('END:VCARD');

  return lines.join('\r\n');
}

export function buildBatchVCardString(contacts: VCardContactInput[]): string {
  return contacts
    .filter((c) => (c.name || '').trim() || (c.email || '').trim() || (c.phone || '').trim())
    .map(buildVCardString)
    .join('\r\n');
}

export function sanitizeVCardFilename(contacts: VCardContactInput[]): string {
  const valid = contacts.filter(
    (c) => (c.name || '').trim() || (c.company || '').trim()
  );
  if (valid.length === 0) return 'sgw-contacts.vcf';
  if (valid.length === 1) {
    const base = `${valid[0].company || ''}_${valid[0].name || 'contact'}`
      .replace(/[\\/:*?"<>|\s]+/g, '_')
      .replace(/^_+|_+$/g, '');
    return `${base || 'contact'}.vcf`;
  }
  return `sgw-contacts-${valid.length}.vcf`;
}

export async function saveCardsToSmartphoneContacts(
  contacts: VCardContactInput[]
): Promise<{
  savedCount: number;
  method: 'web-share' | 'vcf-download';
  filename: string;
}> {
  const valid = contacts.filter(
    (c) => (c.name || '').trim() || (c.email || '').trim() || (c.phone || '').trim()
  );
  if (valid.length === 0) {
    throw new Error('스마트폰 연락처로 저장할 성명 또는 연락처가 없습니다.');
  }

  const vcfContent = buildBatchVCardString(valid);
  const filename = sanitizeVCardFilename(valid);
  const blob = new Blob([vcfContent], {
    type: 'text/vcard;charset=utf-8',
  });

  // Prefer native iOS/Android Share Sheet with .vcf File when supported
  if (typeof navigator !== 'undefined' && typeof File !== 'undefined') {
    const nav = navigator as Navigator & {
      canShare?: (data: ShareData) => boolean;
    };
    try {
      const file = new File([blob], filename, { type: 'text/vcard' });
      if (
        typeof nav.share === 'function' &&
        typeof nav.canShare === 'function' &&
        nav.canShare({ files: [file] })
      ) {
        await nav.share({
          files: [file],
          title:
            valid.length === 1
              ? `${valid[0].name} 연락처 저장`
              : `${valid.length}명 연락처 저장`,
        });
        return {
          savedCount: valid.length,
          method: 'web-share',
          filename,
        };
      }
    } catch (err) {
      // If user dismissed share sheet or share failed, fall back to direct .vcf download
      if (err instanceof Error && err.name === 'AbortError') {
        throw new Error('스마트폰 연락처 저장 공유가 취소되었습니다.');
      }
    }
  }

  // Fallback: direct .vcf file trigger (Android/iOS/Desktop opens Contacts import immediately)
  const url = URL.createObjectURL(blob);
  try {
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.rel = 'noopener';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  } finally {
    window.setTimeout(() => URL.revokeObjectURL(url), 1500);
  }

  return {
    savedCount: valid.length,
    method: 'vcf-download',
    filename,
  };
}
