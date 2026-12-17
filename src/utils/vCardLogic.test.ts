import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildBatchVCardString,
  buildVCardString,
  sanitizeVCardFilename,
} from './vCardLogic';

test('buildVCardString formats UTF-8 vCard 3.0 fields cleanly and escapes delimiters', () => {
  const vcf = buildVCardString({
    name: '김철수',
    company: 'SEASTAR, Inc.',
    department: '선체설계팀;조선',
    title: '부장',
    phone: '010-1234-5678',
    email: 'kim@seastar.co.kr',
  });

  assert.match(vcf, /^BEGIN:VCARD\r\nVERSION:3\.0/);
  assert.match(vcf, /FN;CHARSET=UTF-8:김철수/);
  assert.match(vcf, /ORG;CHARSET=UTF-8:SEASTAR\\, Inc\.;선체설계팀\\;조선/);
  assert.match(vcf, /TITLE;CHARSET=UTF-8:부장/);
  assert.match(vcf, /TEL;TYPE=CELL,VOICE:010-1234-5678/);
  assert.match(vcf, /EMAIL;TYPE=WORK,INTERNET:kim@seastar\.co\.kr/);
  assert.match(vcf, /END:VCARD$/);
});

test('buildBatchVCardString and sanitizeVCardFilename handle multiple contacts', () => {
  const cards = [
    { name: '김철수', company: 'SEASTAR', email: 'a@seastar.co.kr' },
    { name: '이영희', company: '한화오션', phone: '010-9999-8888' },
  ];
  const batch = buildBatchVCardString(cards);
  assert.equal((batch.match(/BEGIN:VCARD/g) || []).length, 2);
  assert.equal((batch.match(/END:VCARD/g) || []).length, 2);
  assert.equal(sanitizeVCardFilename([cards[0]]), 'SEASTAR_김철수.vcf');
  assert.equal(sanitizeVCardFilename(cards), 'sgw-contacts-2.vcf');
});
