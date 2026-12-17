import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  CreditCard,
  FileText,
  Loader2,
  Mail,
  Plus,
  RefreshCw,
  RotateCw,
  ShieldCheck,
  Smartphone,
  Trash2,
  Upload,
  UserPlus,
  X,
} from 'lucide-react';
import type { DirectoryContact } from '../types/meeting';
import { safeParseJsonResponse } from '../utils/audioAnalysisLogic';
import {
  type ScannedCardPayload,
  type ScannedCardQueueItem,
  annotateBatchDuplicates,
  createEmptyScannedCard,
  formatKoreanPhoneNumber,
  normalizeOcrCardsResponse,
  parseBusinessCardRawText,
  summarizeBatchCardQueue,
} from '../utils/businessCardBatchLogic';
import {
  type DuplicateResolutionMode,
  findDuplicateDirectoryContact,
} from '../utils/momLogic';
import { saveCardsToSmartphoneContacts } from '../utils/vCardLogic';

export type { ScannedCardPayload };

interface BusinessCardScannerModalProps {
  open: boolean;
  directory: DirectoryContact[];
  initialPreset?: { name?: string; company?: string; email?: string } | null;
  onClose: () => void;
  onRegisterCard: (
    card: ScannedCardPayload,
    options: {
      addToMom: boolean;
      resolution?: DuplicateResolutionMode;
      existingContact?: DirectoryContact | null;
      openEmailAfter?: boolean;
    }
  ) => Promise<void>;
  onRegisterCardsBatch?: (
    items: Array<{
      card: ScannedCardPayload;
      resolution: DuplicateResolutionMode;
      existingContact?: DirectoryContact | null;
    }>,
    options: {
      addToMom: boolean;
      openEmailAfter: boolean;
    }
  ) => Promise<void>;
}

interface PreprocessedCardImage {
  base64: string;
  mimeType: string;
  dataUrl: string;
}

async function preprocessBusinessCardImage(
  source: File | string,
  extraRotationDeg = 0
): Promise<PreprocessedCardImage> {
  const objectUrl =
    typeof source === 'string' ? source : URL.createObjectURL(source);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('명함 이미지를 불러올 수 없습니다.'));
      el.src = objectUrl;
    });

    const srcW = img.naturalWidth || img.width || 1200;
    const srcH = img.naturalHeight || img.height || 800;
    const maxDim = 1920;
    const scale = Math.min(1, maxDim / Math.max(srcW, srcH));
    const drawW = Math.max(1, Math.round(srcW * scale));
    const drawH = Math.max(1, Math.round(srcH * scale));

    const normRot = ((extraRotationDeg % 360) + 360) % 360;
    const swapDims = normRot === 90 || normRot === 270;

    const canvas = document.createElement('canvas');
    canvas.width = swapDims ? drawH : drawW;
    canvas.height = swapDims ? drawW : drawH;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('브라우저 캔버스 이미지 처리를 초기화하지 못했습니다.');
    }

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.translate(canvas.width / 2, canvas.height / 2);
    ctx.rotate((normRot * Math.PI) / 180);
    if ('filter' in ctx) {
      ctx.filter = 'contrast(1.12) brightness(1.03)';
    }
    ctx.drawImage(img, -drawW / 2, -drawH / 2, drawW, drawH);
    if ('filter' in ctx) {
      ctx.filter = 'none';
    }

    const dataUrl = canvas.toDataURL('image/jpeg', 0.9);
    const commaIdx = dataUrl.indexOf(',');
    return {
      base64: commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : dataUrl,
      mimeType: 'image/jpeg',
      dataUrl,
    };
  } finally {
    if (typeof source !== 'string') {
      URL.revokeObjectURL(objectUrl);
    }
  }
}

function makeQueueId(): string {
  return `card-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

export const BusinessCardScannerModal: React.FC<
  BusinessCardScannerModalProps
> = ({
  open,
  directory,
  initialPreset = null,
  onClose,
  onRegisterCard,
  onRegisterCardsBatch,
}) => {
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [singleRotationDeg, setSingleRotationDeg] = useState(0);
  const [isScanning, setIsScanning] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [scanError, setScanError] = useState<string | null>(null);
  const [scanCompleted, setScanCompleted] = useState(false);
  const [addToMom, setAddToMom] = useState(true);
  const [saveToPhoneContacts, setSaveToPhoneContacts] = useState(true);
  const [phoneSaveNotice, setPhoneSaveNotice] = useState<string | null>(null);
  const [confirmDuplicateOpen, setConfirmDuplicateOpen] = useState(false);
  const [pendingOpenEmail, setPendingOpenEmail] = useState(false);
  const [isDragOver, setIsDragOver] = useState(false);

  const [form, setForm] = useState<ScannedCardPayload>(createEmptyScannedCard);
  const [batchQueue, setBatchQueue] = useState<ScannedCardQueueItem[]>([]);
  const [scanProgress, setScanProgress] = useState<{
    done: number;
    total: number;
  } | null>(null);
  const [showTextParser, setShowTextParser] = useState(false);
  const [rawCardTextInput, setRawCardTextInput] = useState('');

  const cameraInputRef = useRef<HTMLInputElement | null>(null);
  const uploadInputRef = useRef<HTMLInputElement | null>(null);

  const isBatchMode = batchQueue.length >= 2;

  const duplicateMatch = useMemo(
    () =>
      findDuplicateDirectoryContact(
        {
          name: form.name,
          company: form.company,
          email: form.email,
        },
        directory
      ),
    [form.name, form.company, form.email, directory]
  );

  const annotatedBatch = useMemo(
    () => annotateBatchDuplicates(batchQueue, directory),
    [batchQueue, directory]
  );

  const batchSummary = useMemo(
    () => summarizeBatchCardQueue(annotatedBatch),
    [annotatedBatch]
  );

  useEffect(() => {
    if (open) {
      setConfirmDuplicateOpen(false);
      setScanError(null);
      setPhoneSaveNotice(null);
      setPendingOpenEmail(false);
      if (
        initialPreset &&
        (initialPreset.name || initialPreset.company || initialPreset.email)
      ) {
        setBatchQueue([]);
        setPreviewUrl(null);
        setSingleRotationDeg(0);
        setScanCompleted(false);
        setForm({
          ...createEmptyScannedCard(),
          name: initialPreset.name || '',
          company: initialPreset.company || '',
          email: initialPreset.email || '',
        });
      }
    }
  }, [open, initialPreset]);

  if (!open) return null;

  const requestOcrForImage = async (
    prepared: PreprocessedCardImage
  ): Promise<ScannedCardPayload[]> => {
    const res = await fetch('/api/ai/ocr-business-card', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        imageBase64: prepared.base64,
        mimeType: prepared.mimeType,
      }),
    });
    const data = await safeParseJsonResponse<{
      error?: string;
      card?: Partial<ScannedCardPayload>;
      cards?: Array<Partial<ScannedCardPayload>>;
    }>(res);
    if (!res.ok) {
      throw new Error(data.error || '명함 OCR 인식에 실패했습니다.');
    }
    const detected = normalizeOcrCardsResponse(data);
    return detected.length > 0 ? detected : [createEmptyScannedCard()];
  };

  const handleFilesSelected = async (fileList: FileList | File[]) => {
    const files = Array.from(fileList).filter((f) =>
      f.type.startsWith('image/') || /\.(jpe?g|png|webp|heic|heif|bmp)$/i.test(f.name)
    );
    if (files.length === 0) {
      setScanError('이미지 파일(JPG, PNG, WEBP 등)을 선택해 주세요.');
      return;
    }

    setScanError(null);
    setScanCompleted(false);

    // Single file when batch is empty -> fast path (promotes to batch automatically if 2+ cards detected in 1 photo!)
    if (files.length === 1 && batchQueue.length === 0) {
      const file = files[0];
      setIsScanning(true);
      try {
        const prepared = await preprocessBusinessCardImage(file, 0);
        setPreviewUrl(prepared.dataUrl);
        setSingleRotationDeg(0);
        const cards = await requestOcrForImage(prepared);
        if (cards.length >= 2) {
          const promoted: ScannedCardQueueItem[] = cards.map((card, idx) => ({
            id: makeQueueId(),
            sourceFileName: `${file.name} (${idx + 1}/${cards.length})`,
            previewUrl: prepared.dataUrl,
            rotationDeg: 0,
            status: 'done',
            selected: true,
            card,
            resolution: 'overwrite_new',
          }));
          setBatchQueue(promoted);
          setScanCompleted(true);
        } else {
          setForm(cards[0] || createEmptyScannedCard());
          setScanCompleted(true);
        }
      } catch (err) {
        setScanError(
          err instanceof Error
            ? err.message
            : '명함 사진 OCR 처리 중 오류가 발생했습니다. 아래 폼에 직접 입력해 등록할 수도 있습니다.'
        );
      } finally {
        setIsScanning(false);
      }
      return;
    }

    // Multi-file upload or appending to an existing batch
    const seededExisting: ScannedCardQueueItem[] =
      batchQueue.length === 0 && (previewUrl || form.name || form.company || form.email)
        ? [
            {
              id: makeQueueId(),
              sourceFileName: '기존 명함 1',
              previewUrl,
              rotationDeg: singleRotationDeg,
              status: 'done',
              selected: true,
              card: { ...form },
              resolution: 'overwrite_new',
            },
          ]
        : batchQueue;

    const newPendingItems: Array<{
      queueId: string;
      file: File;
      item: ScannedCardQueueItem;
    }> = files.map((file) => {
      const id = makeQueueId();
      return {
        queueId: id,
        file,
        item: {
          id,
          sourceFileName: file.name,
          previewUrl: null,
          rotationDeg: 0,
          status: 'pending',
          selected: true,
          card: createEmptyScannedCard(),
          resolution: 'overwrite_new',
        },
      };
    });

    setBatchQueue([...seededExisting, ...newPendingItems.map((x) => x.item)]);
    setIsScanning(true);
    setScanProgress({ done: 0, total: newPendingItems.length });

    let completed = 0;
    const concurrency = 2;
    let cursor = 0;

    const worker = async () => {
      while (cursor < newPendingItems.length) {
        const entry = newPendingItems[cursor];
        cursor += 1;
        setBatchQueue((prev) =>
          prev.map((q) =>
            q.id === entry.queueId ? { ...q, status: 'scanning', errorMessage: undefined } : q
          )
        );

        try {
          const prepared = await preprocessBusinessCardImage(entry.file, 0);
          setBatchQueue((prev) =>
            prev.map((q) =>
              q.id === entry.queueId ? { ...q, previewUrl: prepared.dataUrl } : q
            )
          );
          const cards = await requestOcrForImage(prepared);
          setBatchQueue((prev) => {
            const idx = prev.findIndex((q) => q.id === entry.queueId);
            if (idx < 0) return prev;
            const replacement: ScannedCardQueueItem[] = cards.map((card, cIdx) => ({
              id: cIdx === 0 ? entry.queueId : makeQueueId(),
              sourceFileName:
                cards.length > 1
                  ? `${entry.file.name} (${cIdx + 1}/${cards.length})`
                  : entry.file.name,
              previewUrl: prepared.dataUrl,
              rotationDeg: 0,
              status: 'done',
              selected: true,
              card,
              resolution: 'overwrite_new',
            }));
            return [
              ...prev.slice(0, idx),
              ...replacement,
              ...prev.slice(idx + 1),
            ];
          });
        } catch (err) {
          const errMsg =
            err instanceof Error
              ? err.message
              : '명함 인식에 실패했습니다.';
          setBatchQueue((prev) =>
            prev.map((q) =>
              q.id === entry.queueId
                ? { ...q, status: 'error', errorMessage: errMsg }
                : q
            )
          );
        } finally {
          completed += 1;
          setScanProgress({ done: completed, total: newPendingItems.length });
        }
      }
    };

    try {
      await Promise.all(
        Array.from({ length: Math.min(concurrency, newPendingItems.length) }, () =>
          worker()
        )
      );
      setScanCompleted(true);
    } finally {
      setIsScanning(false);
    }
  };

  const handleInputChanged = async (ev: React.ChangeEvent<HTMLInputElement>) => {
    const fileList = ev.target.files;
    if (!fileList || fileList.length === 0) return;
    try {
      await handleFilesSelected(fileList);
    } finally {
      ev.target.value = '';
    }
  };

  const handleRotateSingleAndRescan = async () => {
    if (!previewUrl || isScanning) return;
    setScanError(null);
    setScanCompleted(false);
    setIsScanning(true);
    try {
      const prepared = await preprocessBusinessCardImage(previewUrl, 90);
      setPreviewUrl(prepared.dataUrl);
      setSingleRotationDeg((d) => (d + 90) % 360);
      const cards = await requestOcrForImage(prepared);
      setForm(cards[0] || createEmptyScannedCard());
      setScanCompleted(true);
    } catch (err) {
      setScanError(
        err instanceof Error ? err.message : '회전 재분석 중 오류가 발생했습니다.'
      );
    } finally {
      setIsScanning(false);
    }
  };

  const handleRotateBatchItemAndRescan = async (
    item: ScannedCardQueueItem,
    extraRotationDeg = 90
  ) => {
    if (!item.previewUrl || isScanning) return;
    setScanError(null);
    setBatchQueue((prev) =>
      prev.map((q) =>
        q.id === item.id ? { ...q, status: 'scanning', errorMessage: undefined } : q
      )
    );
    try {
      const prepared = await preprocessBusinessCardImage(
        item.previewUrl,
        extraRotationDeg
      );
      const cards = await requestOcrForImage(prepared);
      setBatchQueue((prev) =>
        prev.map((q) =>
          q.id === item.id
            ? {
                ...q,
                previewUrl: prepared.dataUrl,
                rotationDeg: (q.rotationDeg + extraRotationDeg) % 360,
                status: 'done',
                errorMessage: undefined,
                card: cards[0] || q.card,
              }
            : q
        )
      );
    } catch (err) {
      setBatchQueue((prev) =>
        prev.map((q) =>
          q.id === item.id
            ? {
                ...q,
                status: 'error',
                errorMessage:
                  err instanceof Error ? err.message : '재분석에 실패했습니다.',
              }
            : q
        )
      );
    }
  };

  const updateBatchCardField = <K extends keyof ScannedCardPayload>(
    itemId: string,
    field: K,
    value: ScannedCardPayload[K]
  ) => {
    setBatchQueue((prev) =>
      prev.map((q) =>
        q.id === itemId
          ? {
              ...q,
              card: { ...q.card, [field]: value },
            }
          : q
      )
    );
  };

  const handleAddManualBlankCard = () => {
    if (batchQueue.length === 0) {
      const firstItem: ScannedCardQueueItem = {
        id: makeQueueId(),
        sourceFileName: '명함 1',
        previewUrl,
        rotationDeg: singleRotationDeg,
        status: 'done',
        selected: true,
        card: { ...form },
        resolution: 'overwrite_new',
      };
      const blankItem: ScannedCardQueueItem = {
        id: makeQueueId(),
        sourceFileName: '수동 추가 명함 2',
        previewUrl: null,
        rotationDeg: 0,
        status: 'done',
        selected: true,
        card: createEmptyScannedCard(),
        resolution: 'overwrite_new',
      };
      setBatchQueue([firstItem, blankItem]);
      return;
    }

    setBatchQueue((prev) => [
      ...prev,
      {
        id: makeQueueId(),
        sourceFileName: `수동 추가 명함 ${prev.length + 1}`,
        previewUrl: null,
        rotationDeg: 0,
        status: 'done',
        selected: true,
        card: createEmptyScannedCard(),
        resolution: 'overwrite_new',
      },
    ]);
  };

  const handleRemoveBatchItem = (itemId: string) => {
    setBatchQueue((prev) => {
      const next = prev.filter((q) => q.id !== itemId);
      if (next.length === 1) {
        const remaining = next[0];
        setForm(remaining.card);
        setPreviewUrl(remaining.previewUrl);
        setSingleRotationDeg(remaining.rotationDeg);
        return [];
      }
      return next;
    });
  };

  const handleResetAll = () => {
    setBatchQueue([]);
    setPreviewUrl(null);
    setSingleRotationDeg(0);
    setForm(createEmptyScannedCard());
    setScanError(null);
    setScanCompleted(false);
    setScanProgress(null);
    setRawCardTextInput('');
  };

  const handleParseRawCardText = () => {
    setScanError(null);
    const trimmed = rawCardTextInput.trim();
    if (!trimmed) {
      setScanError('명함 문구, QR(vCard/MECARD) 또는 이메일 서명을 입력해 주세요.');
      return;
    }
    const parsed = parseBusinessCardRawText(trimmed);
    if (!parsed.name && !parsed.company && !parsed.email && !parsed.phone) {
      setScanError('입력된 텍스트에서 성명·회사·이메일·연락처를 추출하지 못했습니다.');
      return;
    }
    if (isBatchMode) {
      setBatchQueue((prev) => [
        ...prev,
        {
          id: makeQueueId(),
          sourceFileName: 'QR/서명 텍스트 추출',
          previewUrl: null,
          rotationDeg: 0,
          status: 'done',
          selected: true,
          card: parsed,
          resolution: 'overwrite_new',
        },
      ]);
    } else {
      setForm(parsed);
    }
    setScanCompleted(true);
    setShowTextParser(false);
  };

  const handleSaveContactsToPhoneOnly = async () => {
    setScanError(null);
    setPhoneSaveNotice(null);
    try {
      const targets = isBatchMode
        ? annotatedBatch.filter((i) => i.selected).map((i) => i.card)
        : [form];
      const result = await saveCardsToSmartphoneContacts(targets);
      setPhoneSaveNotice(
        result.method === 'web-share'
          ? `스마트폰 연락처 공유창을 열었습니다 (${result.savedCount}명 · ${result.filename}).`
          : `핸드폰 연락처 파일(${result.filename}, ${result.savedCount}명)을 내려받았습니다. 열기를 눌러 주소록에 저장하세요.`
      );
    } catch (err) {
      setScanError(
        err instanceof Error
          ? err.message
          : '스마트폰 연락처(.vcf) 저장 중 오류가 발생했습니다.'
      );
    }
  };

  const executeSingleRegistration = async (
    resolution?: DuplicateResolutionMode,
    openEmailOverride?: boolean
  ) => {
    setScanError(null);
    setPhoneSaveNotice(null);
    setIsSaving(true);
    try {
      await onRegisterCard(form, {
        addToMom,
        resolution,
        existingContact: duplicateMatch.existingContact,
        openEmailAfter:
          typeof openEmailOverride === 'boolean'
            ? openEmailOverride
            : pendingOpenEmail,
      });
      if (saveToPhoneContacts) {
        try {
          await saveCardsToSmartphoneContacts([form]);
        } catch {
          // Do not fail SGW/bmail registration if device share sheet is dismissed
        }
      }
      setConfirmDuplicateOpen(false);
      setPendingOpenEmail(false);
      onClose();
    } catch (err) {
      setConfirmDuplicateOpen(false);
      setScanError(
        err instanceof Error
          ? err.message
          : 'bmail 주소록 및 MOM 등록 중 오류가 발생했습니다.'
      );
    } finally {
      setIsSaving(false);
    }
  };

  const triggerSingleSubmitWithEmailOption = async (openEmailAfter: boolean) => {
    if (!form.name.trim() || !form.company.trim()) {
      setScanError('성명과 회사명을 입력해 주세요.');
      return;
    }
    if (openEmailAfter && !form.email.trim()) {
      setScanError('등록 후 바로 메일을 발송하려면 이메일 주소를 입력해 주세요.');
      return;
    }

    setPendingOpenEmail(openEmailAfter);
    if (duplicateMatch.isDuplicate && duplicateMatch.existingContact) {
      setConfirmDuplicateOpen(true);
      return;
    }

    await executeSingleRegistration('overwrite_new', openEmailAfter);
  };

  const executeBatchRegistration = async (openEmailAfter: boolean) => {
    setScanError(null);
    setPhoneSaveNotice(null);
    const selectedItems = annotatedBatch.filter((item) => item.selected);
    if (selectedItems.length === 0) {
      setScanError('등록할 명함을 1장 이상 선택해 주세요.');
      return;
    }

    const validItems = selectedItems.filter((item) => item.isValidForRegistration);
    if (validItems.length !== selectedItems.length) {
      setScanError(
        '선택한 명함 중 소속 회사명 또는 성명이 비어 있는 항목이 있습니다. 내용을 채우거나 선택을 해제해 주세요.'
      );
      return;
    }

    if (
      openEmailAfter &&
      !validItems.some((item) => item.card.email.trim().length > 0)
    ) {
      setScanError(
        '등록 후 바로 메일을 발송하려면 선택된 명함 중 1개 이상에 이메일 주소가 필요합니다.'
      );
      return;
    }

    setIsSaving(true);
    try {
      if (onRegisterCardsBatch) {
        await onRegisterCardsBatch(
          validItems.map((item) => ({
            card: item.card,
            resolution: item.resolution,
            existingContact: item.directoryDuplicate.existingContact,
          })),
          { addToMom, openEmailAfter }
        );
      } else {
        for (let i = 0; i < validItems.length; i += 1) {
          const item = validItems[i];
          await onRegisterCard(item.card, {
            addToMom,
            resolution: item.resolution,
            existingContact: item.directoryDuplicate.existingContact,
            openEmailAfter: openEmailAfter && i === validItems.length - 1,
          });
        }
      }
      if (saveToPhoneContacts) {
        try {
          await saveCardsToSmartphoneContacts(validItems.map((item) => item.card));
        } catch {
          // Do not fail SGW/bmail batch registration if device share sheet is dismissed
        }
      }
      handleResetAll();
      onClose();
    } catch (err) {
      setScanError(
        err instanceof Error
          ? err.message
          : '명함 일괄 등록 중 오류가 발생했습니다.'
      );
    } finally {
      setIsSaving(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isBatchMode) {
      await executeBatchRegistration(false);
    } else {
      await triggerSingleSubmitWithEmailOption(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="ocr-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-3"
    >
      <div
        data-testid="business-card-modal-sheet"
        className="w-full max-w-[410px] max-h-[92vh] flex flex-col rounded-2xl border border-slate-200 bg-white shadow-xl overflow-hidden transition-all"
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="h-9 w-9 rounded-xl bg-blue-50 text-blue-700 flex items-center justify-center shrink-0">
              <CreditCard className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <h2
                id="ocr-modal-title"
                className="text-base font-semibold text-slate-900 truncate"
              >
                명함 다중 OCR · bmail 주소록 &amp; MOM 일괄 등록
              </h2>
              <p className="text-xs text-slate-500">
                명함 여러 장을 한 번에 올리거나 세로/회전 명함을 촬영하면 자동 판독·중복 확인 후 일괄 등록합니다
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="명함 스캔 창 닫기"
            className="inline-flex h-9 w-9 items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100 shrink-0"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form
          onSubmit={handleSubmit}
          onDragOver={(e) => {
            e.preventDefault();
            if (!isDragOver) setIsDragOver(true);
          }}
          onDragLeave={() => setIsDragOver(false)}
          onDrop={(e) => {
            e.preventDefault();
            setIsDragOver(false);
            if (e.dataTransfer.files?.length > 0 && !isScanning) {
              void handleFilesSelected(e.dataTransfer.files);
            }
          }}
          className="p-4 space-y-3.5 overflow-y-auto flex-1"
        >
          {/* Hidden Inputs (upload input allows MULTIPLE files) */}
          <input
            ref={cameraInputRef}
            type="file"
            accept="image/*"
            capture="environment"
            onChange={handleInputChanged}
            className="hidden"
          />
          <input
            ref={uploadInputRef}
            data-testid="business-card-multi-file-input"
            type="file"
            accept="image/*"
            multiple
            onChange={handleInputChanged}
            className="hidden"
          />

          {/* Capture / Multi-Upload / Dropzone Controls */}
          <div
            className={`rounded-xl border-2 border-dashed p-3 transition-colors space-y-2.5 ${
              isDragOver
                ? 'border-blue-600 bg-blue-50/70'
                : 'border-slate-200 bg-slate-50/60'
            }`}
          >
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => cameraInputRef.current?.click()}
                disabled={isScanning}
                className="inline-flex h-11 items-center justify-center gap-2 rounded-xl bg-blue-700 px-3 text-xs font-semibold text-white hover:bg-blue-800 disabled:opacity-50"
              >
                {isScanning && !scanProgress ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Camera className="h-4 w-4" />
                )}
                명함 사진 촬영 (카메라)
              </button>
              <button
                type="button"
                data-testid="upload-multiple-cards-btn"
                onClick={() => uploadInputRef.current?.click()}
                disabled={isScanning}
                className="inline-flex h-11 items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-50"
              >
                <Upload className="h-4 w-4 text-blue-700" />
                명함 여러 장 일괄 올리기
              </button>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 px-1">
              <span>
                여러 장의 명함 파일을 동시에 선택하거나 여기로 드래그·드롭하세요 (한 사진 속 여러 명함 및 90° 회전 자동 판독)
              </span>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  data-testid="toggle-card-text-parser-btn"
                  onClick={() => setShowTextParser((v) => !v)}
                  className="inline-flex items-center gap-1 font-semibold text-emerald-700 hover:underline"
                >
                  <FileText className="h-3.5 w-3.5" />
                  QR·서명 텍스트 추출
                </button>
                <button
                  type="button"
                  onClick={handleAddManualBlankCard}
                  className="inline-flex items-center gap-1 font-semibold text-blue-700 hover:underline"
                >
                  <Plus className="h-3.5 w-3.5" />
                  빈 명함 추가
                </button>
                {(isBatchMode || previewUrl) && (
                  <button
                    type="button"
                    onClick={handleResetAll}
                    className="font-medium text-slate-500 hover:text-slate-800 underline"
                  >
                    목록 초기화
                  </button>
                )}
              </div>
            </div>

            {showTextParser && (
              <div
                data-testid="card-text-parser-box"
                className="rounded-xl border border-emerald-200 bg-white p-2.5 space-y-2"
              >
                <div className="text-[11px] font-semibold text-slate-800">
                  QR vCard / MECARD / 이메일 서명 붙여넣기 (AI 키 없이도 즉시 추출)
                </div>
                <textarea
                  data-testid="card-raw-text-input"
                  rows={3}
                  value={rawCardTextInput}
                  onChange={(e) => setRawCardTextInput(e.target.value)}
                  placeholder="예) ㈜한국해양엔지니어링 설계본부 홍길동 수석연구원 / 010-1234-5678 / hong@korea-marine.co.kr 또는 BEGIN:VCARD..."
                  className="w-full rounded-lg border border-slate-300 p-2 text-xs text-slate-800 focus:border-blue-700 focus:outline-none"
                />
                <div className="flex justify-end gap-1.5">
                  <button
                    type="button"
                    onClick={() => setShowTextParser(false)}
                    className="h-7 rounded-lg border border-slate-300 bg-white px-2.5 text-[11px] font-medium text-slate-600"
                  >
                    닫기
                  </button>
                  <button
                    type="button"
                    data-testid="apply-card-text-parser-btn"
                    onClick={handleParseRawCardText}
                    className="h-7 rounded-lg bg-emerald-700 px-3 text-[11px] font-semibold text-white hover:bg-emerald-800"
                  >
                    명함 정보 자동 추출
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Scanning Progress Bar for Batch */}
          {scanProgress && (
            <div
              role="status"
              data-testid="batch-ocr-progress"
              className="flex items-center justify-between gap-3 rounded-xl border border-blue-200 bg-blue-50 px-3.5 py-2.5 text-xs text-blue-900"
            >
              <div className="flex items-center gap-2">
                {isScanning ? (
                  <Loader2 className="h-4 w-4 animate-spin text-blue-700 shrink-0" />
                ) : (
                  <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" />
                )}
                <span className="font-medium">
                  {isScanning
                    ? `명함 일괄 AI 판독 진행 중... (${scanProgress.done} / ${scanProgress.total} 파일)`
                    : `명함 ${scanProgress.total}개 파일 일괄 분석 완료 · 총 ${batchQueue.length}장 인식됨`}
                </span>
              </div>
              <span className="font-mono text-[11px] font-semibold tabular-nums">
                {Math.round((scanProgress.done / Math.max(1, scanProgress.total)) * 100)}%
              </span>
            </div>
          )}

          {scanError && (
            <div
              role="alert"
              className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700"
            >
              {scanError}
            </div>
          )}

          {/* MODE A: MULTI-CARD BATCH REVIEW PANEL */}
          {isBatchMode ? (
            <div data-testid="multi-card-batch-panel" className="space-y-3">
              {/* Batch Summary Strip */}
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs">
                <div className="flex flex-wrap items-center gap-2 tabular-nums">
                  <span className="font-bold text-slate-900">
                    인식 목록 {batchSummary.totalCount}장
                  </span>
                  <span className="text-slate-300">|</span>
                  <span className="font-semibold text-blue-700">
                    선택 {batchSummary.selectedCount}명
                  </span>
                  {batchSummary.duplicateSelectedCount > 0 && (
                    <span className="text-amber-700 font-semibold">
                      · 중복 {batchSummary.duplicateSelectedCount}건 확인
                    </span>
                  )}
                  {batchSummary.errorCount > 0 && (
                    <span className="text-red-700 font-semibold">
                      · 인식실패 {batchSummary.errorCount}건
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      const selectAll =
                        batchSummary.selectedCount < batchSummary.totalCount;
                      setBatchQueue((prev) =>
                        prev.map((q) => ({ ...q, selected: selectAll }))
                      );
                    }}
                    className="text-[11px] font-semibold text-blue-700 hover:underline"
                  >
                    {batchSummary.selectedCount < batchSummary.totalCount
                      ? '전체 선택'
                      : '전체 선택 해제'}
                  </button>
                </div>
              </div>

              {/* Per-Card Editable Queue List */}
              <div className="space-y-3 max-h-[42vh] overflow-y-auto pr-1">
                {annotatedBatch.map((item, idx) => (
                  <div
                    key={item.id}
                    data-testid={`batch-card-item-${idx}`}
                    className={`rounded-xl border p-3.5 space-y-3 transition-colors ${
                      !item.selected
                        ? 'border-slate-200 bg-slate-50/70 opacity-65'
                        : item.status === 'error'
                          ? 'border-red-200 bg-red-50/40'
                          : item.hasAnyDuplicate
                            ? 'border-amber-300 bg-amber-50/30'
                            : 'border-slate-200 bg-white'
                    }`}
                  >
                    {/* Card Item Header */}
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <label className="inline-flex items-center gap-2 cursor-pointer min-w-0">
                        <input
                          type="checkbox"
                          checked={item.selected}
                          onChange={(e) =>
                            setBatchQueue((prev) =>
                              prev.map((q) =>
                                q.id === item.id
                                  ? { ...q, selected: e.target.checked }
                                  : q
                              )
                            )
                          }
                          className="h-4 w-4 rounded border-slate-300 text-blue-700"
                        />
                        <span className="text-xs font-bold text-slate-900 tabular-nums">
                          #{idx + 1}
                        </span>
                        <span className="text-xs font-medium text-slate-700 truncate max-w-[200px]">
                          {item.sourceFileName}
                        </span>
                        {item.status === 'scanning' || item.status === 'pending' ? (
                          <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-blue-700">
                            <Loader2 className="h-3 w-3 animate-spin" />
                            판독 중
                          </span>
                        ) : item.status === 'error' ? (
                          <span className="text-[11px] font-semibold text-red-700">
                            판독 실패 (직접 입력 가능)
                          </span>
                        ) : (
                          <span className="text-[11px] font-semibold text-emerald-700">
                            판독 완료
                          </span>
                        )}
                      </label>

                      <div className="flex items-center gap-1.5">
                        {item.previewUrl && (
                          <button
                            type="button"
                            onClick={() => handleRotateBatchItemAndRescan(item, 90)}
                            disabled={item.status === 'scanning' || isScanning}
                            className="inline-flex h-7 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2 text-[11px] font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                          >
                            <RotateCw className="h-3 w-3" />
                            90° 회전 재분석
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => handleRemoveBatchItem(item.id)}
                          aria-label={`명함 #${idx + 1} 제거`}
                          className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-500 hover:text-red-600 hover:bg-red-50"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>

                    {item.errorMessage && (
                      <div className="text-[11px] text-red-700 bg-red-50 border border-red-200 rounded-lg px-2.5 py-1.5">
                        {item.errorMessage}
                      </div>
                    )}

                    {/* Duplicate Notice & Resolution Toggle */}
                    {item.hasAnyDuplicate && (
                      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-1.5 text-[11px] text-amber-900">
                        <div className="flex items-center gap-1.5">
                          <AlertTriangle className="h-3.5 w-3.5 text-amber-600 shrink-0" />
                          <span>
                            {item.directoryDuplicate.isDuplicate
                              ? `기존 주소록 중복 (${
                                  item.directoryDuplicate.existingContact?.company
                                } ${
                                  item.directoryDuplicate.existingContact?.name
                                })`
                              : `현재 묶음 내 #${
                                  (item.batchDuplicateIndex ?? 0) + 1
                                } 명함과 중복`}
                          </span>
                        </div>

                        {item.directoryDuplicate.isDuplicate && (
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() =>
                                setBatchQueue((prev) =>
                                  prev.map((q) =>
                                    q.id === item.id
                                      ? { ...q, resolution: 'overwrite_new' }
                                      : q
                                  )
                                )
                              }
                              className={`rounded px-2 py-0.5 font-semibold border ${
                                item.resolution === 'overwrite_new'
                                  ? 'border-blue-700 bg-blue-700 text-white'
                                  : 'border-slate-300 bg-white text-slate-700'
                              }`}
                            >
                              새 데이터 덮어쓰기
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                setBatchQueue((prev) =>
                                  prev.map((q) =>
                                    q.id === item.id
                                      ? { ...q, resolution: 'keep_existing' }
                                      : q
                                  )
                                )
                              }
                              className={`rounded px-2 py-0.5 font-semibold border ${
                                item.resolution === 'keep_existing'
                                  ? 'border-slate-900 bg-slate-900 text-white'
                                  : 'border-slate-300 bg-white text-slate-700'
                              }`}
                            >
                              기존 유지
                            </button>
                          </div>
                        )}
                      </div>
                    )}

                    {/* Thumbnail + Editable Fields Grid (Mobile-native 410px layout) */}
                    <div className="space-y-2.5">
                      {item.previewUrl && (
                        <div className="rounded-lg border border-slate-200 bg-slate-50 p-1.5">
                          <img
                            src={item.previewUrl}
                            alt={`명함 #${idx + 1} 미리보기`}
                            className="h-24 w-full object-contain rounded"
                          />
                        </div>
                      )}
                      <div className="grid grid-cols-2 gap-2">
                        <div>
                          <label className="block text-[10px] font-medium text-slate-600 mb-0.5">
                            회사명 *
                          </label>
                          <input
                            aria-label={`명함 #${idx + 1} 회사명`}
                            value={item.card.company}
                            onChange={(e) =>
                              updateBatchCardField(item.id, 'company', e.target.value)
                            }
                            placeholder="소속 회사명"
                            className="w-full h-8 rounded-lg border border-slate-300 px-2 text-xs focus:border-blue-700 focus:outline-none"
                          />
                        </div>
                        <div>
                          <label className="block text-[10px] font-medium text-slate-600 mb-0.5">
                            성명 *
                          </label>
                          <input
                            aria-label={`명함 #${idx + 1} 성명`}
                            value={item.card.name}
                            onChange={(e) =>
                              updateBatchCardField(item.id, 'name', e.target.value)
                            }
                            placeholder="성명"
                            className="w-full h-8 rounded-lg border border-slate-300 px-2 text-xs focus:border-blue-700 focus:outline-none"
                          />
                        </div>
                        <div>
                          <label className="block text-[10px] font-medium text-slate-600 mb-0.5">
                            직급
                          </label>
                          <input
                            aria-label={`명함 #${idx + 1} 직급`}
                            value={item.card.title}
                            onChange={(e) =>
                              updateBatchCardField(item.id, 'title', e.target.value)
                            }
                            placeholder="직급/직책"
                            className="w-full h-8 rounded-lg border border-slate-300 px-2 text-xs focus:border-blue-700 focus:outline-none"
                          />
                        </div>
                        <div>
                          <label className="block text-[10px] font-medium text-slate-600 mb-0.5">
                            부서
                          </label>
                          <input
                            aria-label={`명함 #${idx + 1} 부서`}
                            value={item.card.department}
                            onChange={(e) =>
                              updateBatchCardField(
                                item.id,
                                'department',
                                e.target.value
                              )
                            }
                            placeholder="부서"
                            className="w-full h-8 rounded-lg border border-slate-300 px-2 text-xs focus:border-blue-700 focus:outline-none"
                          />
                        </div>
                        <div>
                          <label className="block text-[10px] font-medium text-slate-600 mb-0.5">
                            이메일
                          </label>
                          <input
                            aria-label={`명함 #${idx + 1} 이메일`}
                            type="email"
                            value={item.card.email}
                            onChange={(e) =>
                              updateBatchCardField(item.id, 'email', e.target.value)
                            }
                            placeholder="name@company.com"
                            className="w-full h-8 rounded-lg border border-slate-300 px-2 text-xs focus:border-blue-700 focus:outline-none"
                          />
                        </div>
                        <div>
                          <label className="block text-[10px] font-medium text-slate-600 mb-0.5">
                            연락처
                          </label>
                          <input
                            aria-label={`명함 #${idx + 1} 연락처`}
                            value={item.card.phone}
                            onChange={(e) =>
                              updateBatchCardField(item.id, 'phone', e.target.value)
                            }
                            onBlur={(e) =>
                              updateBatchCardField(
                                item.id,
                                'phone',
                                formatKoreanPhoneNumber(e.target.value)
                              )
                            }
                            placeholder="010-0000-0000"
                            className="w-full h-8 rounded-lg border border-slate-300 px-2 text-xs focus:border-blue-700 focus:outline-none"
                          />
                        </div>
                        <label className="col-span-2 inline-flex items-center gap-1.5 text-[11px] text-slate-700 cursor-pointer pt-0.5">
                          <input
                            type="checkbox"
                            checked={item.card.isInternal}
                            onChange={(e) =>
                              updateBatchCardField(
                                item.id,
                                'isInternal',
                                e.target.checked
                              )
                            }
                            className="h-3.5 w-3.5 rounded border-slate-300 text-blue-700"
                          />
                          <span>사내 임직원 (자사 구성원)</span>
                        </label>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ) : (
            /* MODE B: SINGLE-CARD CLEAN FORM */
            <>
              {previewUrl && (
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-2.5 space-y-2">
                  <img
                    src={previewUrl}
                    alt="업로드된 명함 미리보기"
                    className="max-h-44 w-full object-contain rounded-lg"
                  />
                  <div className="flex items-center justify-between text-[11px] text-slate-500 px-1">
                    <span>
                      세로/회전된 명함은 AI가 자동 보정하지만 인식이 어긋날 경우 90° 회전 재분석을 눌러주세요
                    </span>
                    <button
                      type="button"
                      onClick={handleRotateSingleAndRescan}
                      disabled={isScanning}
                      className="inline-flex h-7 items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-50 shrink-0"
                    >
                      <RotateCw className="h-3 w-3" />
                      90° 회전 재분석
                    </button>
                  </div>
                </div>
              )}

              {scanCompleted && (
                <div className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2 text-xs text-emerald-800">
                  <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" />
                  <span>
                    명함 OCR 판독이 완료되었습니다. 내용을 확인 후 등록하세요.
                  </span>
                </div>
              )}

              {(form.name.trim() || form.email.trim()) && (
                <div
                  data-testid="bmail-duplicate-status"
                  className={`flex items-start gap-2.5 rounded-xl border px-3.5 py-2.5 text-xs ${
                    duplicateMatch.isDuplicate
                      ? 'border-amber-300 bg-amber-50 text-amber-900'
                      : 'border-emerald-200 bg-emerald-50 text-emerald-800'
                  }`}
                >
                  {duplicateMatch.isDuplicate ? (
                    <>
                      <AlertTriangle className="h-4 w-4 text-amber-600 shrink-0 mt-0.5" />
                      <div>
                        <div className="font-semibold">
                          bmail 주소록 중복 확인됨 (
                          {duplicateMatch.matchType === 'email'
                            ? '동일 이메일'
                            : '동일 성명·회사'}
                          )
                        </div>
                        <div className="text-[11px] mt-0.5">
                          기존 연락처: {duplicateMatch.existingContact?.company}{' '}
                          {duplicateMatch.existingContact?.name}{' '}
                          {duplicateMatch.existingContact?.title} (
                          {duplicateMatch.existingContact?.email || '이메일 없음'}) —
                          등록 시 기존 정보 유지 또는 새 데이터 덮어쓰기를 선택할 수 있습니다.
                        </div>
                      </div>
                    </>
                  ) : (
                    <>
                      <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0 mt-0.5" />
                      <div>
                        <div className="font-semibold">
                          bmail 주소록 중복 없음 (신규 연락처)
                        </div>
                        <div className="text-[11px] mt-0.5">
                          bmail 주소록에 새로 저장하고 MOM 수신인·참석자에 즉시 추가할 수 있습니다.
                        </div>
                      </div>
                    </>
                  )}
                </div>
              )}

              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label
                    htmlFor="ocr-company"
                    className="block text-xs font-medium text-slate-700 mb-1"
                  >
                    소속 회사명 *
                  </label>
                  <input
                    id="ocr-company"
                    value={form.company}
                    onChange={(e) =>
                      setForm((prev) => ({
                        ...prev,
                        company: e.target.value,
                      }))
                    }
                    placeholder="소속 회사명 입력"
                    className="w-full h-9 rounded-xl border border-slate-300 px-3 text-xs focus:border-blue-700 focus:outline-none"
                    required
                  />
                </div>

                <div>
                  <label
                    htmlFor="ocr-name"
                    className="block text-xs font-medium text-slate-700 mb-1"
                  >
                    성명 *
                  </label>
                  <input
                    id="ocr-name"
                    value={form.name}
                    onChange={(e) =>
                      setForm((prev) => ({ ...prev, name: e.target.value }))
                    }
                    placeholder="성명 입력"
                    className="w-full h-9 rounded-xl border border-slate-300 px-3 text-xs focus:border-blue-700 focus:outline-none"
                    required
                  />
                </div>

                <div>
                  <label
                    htmlFor="ocr-title"
                    className="block text-xs font-medium text-slate-700 mb-1"
                  >
                    직급 / 직책
                  </label>
                  <input
                    id="ocr-title"
                    value={form.title}
                    onChange={(e) =>
                      setForm((prev) => ({ ...prev, title: e.target.value }))
                    }
                    placeholder="직급 / 직책 입력"
                    className="w-full h-9 rounded-xl border border-slate-300 px-3 text-xs focus:border-blue-700 focus:outline-none"
                  />
                </div>

                <div>
                  <label
                    htmlFor="ocr-dept"
                    className="block text-xs font-medium text-slate-700 mb-1"
                  >
                    부서
                  </label>
                  <input
                    id="ocr-dept"
                    value={form.department}
                    onChange={(e) =>
                      setForm((prev) => ({ ...prev, department: e.target.value }))
                    }
                    placeholder="부서명 입력"
                    className="w-full h-9 rounded-xl border border-slate-300 px-3 text-xs focus:border-blue-700 focus:outline-none"
                  />
                </div>

                <div>
                  <label
                    htmlFor="ocr-email"
                    className="block text-xs font-medium text-slate-700 mb-1"
                  >
                    이메일 (bmail 주소)
                  </label>
                  <input
                    id="ocr-email"
                    type="email"
                    value={form.email}
                    onChange={(e) =>
                      setForm((prev) => ({ ...prev, email: e.target.value }))
                    }
                    placeholder="name@company.com"
                    className="w-full h-9 rounded-xl border border-slate-300 px-3 text-xs focus:border-blue-700 focus:outline-none"
                  />
                </div>

                <div>
                  <label
                    htmlFor="ocr-phone"
                    className="block text-xs font-medium text-slate-700 mb-1"
                  >
                    연락처
                  </label>
                  <input
                    id="ocr-phone"
                    value={form.phone}
                    onChange={(e) =>
                      setForm((prev) => ({ ...prev, phone: e.target.value }))
                    }
                    onBlur={(e) =>
                      setForm((prev) => ({
                        ...prev,
                        phone: formatKoreanPhoneNumber(e.target.value),
                      }))
                    }
                    placeholder="010-0000-0000"
                    className="w-full h-9 rounded-xl border border-slate-300 px-3 text-xs focus:border-blue-700 focus:outline-none"
                  />
                </div>
              </div>

              <label className="flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={form.isInternal}
                  onChange={(e) =>
                    setForm((prev) => ({ ...prev, isInternal: e.target.checked }))
                  }
                  className="h-4 w-4 rounded border-slate-300 text-blue-700"
                />
                <span>사내 임직원 (자사 구성원으로 분류)</span>
              </label>
            </>
          )}

          {/* Shared Smartphone Contacts + SGW/bmail + MOM Registration Toggles */}
          <div className="space-y-2">
            <label className="flex items-center gap-2 rounded-xl border border-blue-200 bg-blue-50/60 px-3 py-2 text-xs font-medium text-slate-800 cursor-pointer">
              <input
                type="checkbox"
                data-testid="save-to-phone-contacts-checkbox"
                checked={saveToPhoneContacts}
                onChange={(e) => setSaveToPhoneContacts(e.target.checked)}
                className="h-4 w-4 rounded border-slate-300 text-blue-700 shrink-0"
              />
              <span>
                스마트폰 연락처(.vcf)에도 함께 저장 (핸드폰 주소록 즉시 등록)
              </span>
            </label>

            <label className="flex items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-medium text-slate-800 cursor-pointer">
              <input
                type="checkbox"
                checked={addToMom}
                onChange={(e) => setAddToMom(e.target.checked)}
                className="h-4 w-4 rounded border-slate-300 text-blue-700 shrink-0"
              />
              <span>
                SGW · bmail 주소록 등록과 동시에 현재 MOM 참석자·수신인(TO) 등록
              </span>
            </label>
          </div>

          {phoneSaveNotice && (
            <div
              role="status"
              data-testid="phone-vcard-save-notice"
              className="rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800"
            >
              {phoneSaveNotice}
            </div>
          )}

          {/* Footer Action Buttons (Mobile Stacked) */}
          <div className="space-y-2 border-t border-slate-200 pt-3">
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                data-testid="save-vcard-only-btn"
                onClick={handleSaveContactsToPhoneOnly}
                disabled={isScanning || isSaving}
                className="inline-flex h-10 items-center justify-center gap-1.5 rounded-xl border border-blue-300 bg-blue-50 px-2.5 text-xs font-semibold text-blue-800 hover:bg-blue-100 disabled:opacity-50 whitespace-nowrap"
              >
                <Smartphone className="h-3.5 w-3.5 shrink-0" />
                폰 연락처 저장 (.vcf)
              </button>
              <button
                type="button"
                onClick={onClose}
                className="inline-flex h-10 items-center justify-center rounded-xl border border-slate-300 bg-white px-3 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                닫기
              </button>
            </div>

            {isBatchMode ? (
              <div className="grid grid-cols-1 gap-2">
                <button
                  type="submit"
                  data-testid="batch-register-cards-btn"
                  disabled={
                    isSaving || isScanning || batchSummary.selectedCount === 0
                  }
                  className="inline-flex h-10 w-full items-center justify-center gap-1.5 rounded-xl border border-slate-900 bg-white px-3.5 text-xs font-semibold text-slate-900 hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap"
                >
                  {isSaving ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" />
                      일괄 등록 중...
                    </>
                  ) : (
                    <>
                      <UserPlus className="h-4 w-4" />
                      선택 {batchSummary.selectedCount}명 폰 · SGW · bmail 일괄 등록
                    </>
                  )}
                </button>
                <button
                  type="button"
                  data-testid="batch-register-and-email-btn"
                  disabled={
                    isSaving || isScanning || batchSummary.selectedCount === 0
                  }
                  onClick={() => executeBatchRegistration(true)}
                  className="inline-flex h-10 w-full items-center justify-center gap-1.5 rounded-xl bg-blue-700 px-4 text-xs font-semibold text-white hover:bg-blue-800 disabled:opacity-50 whitespace-nowrap"
                >
                  <Mail className="h-4 w-4" />
                  선택 {batchSummary.selectedCount}명 등록 후 바로 메일발송
                </button>
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-2">
                <button
                  type="submit"
                  disabled={isSaving}
                  className="inline-flex h-10 w-full items-center justify-center gap-1.5 rounded-xl border border-slate-900 bg-white px-3.5 text-xs font-semibold text-slate-900 hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap"
                >
                  {isSaving ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" />
                      등록 중...
                    </>
                  ) : (
                    <>
                      <UserPlus className="h-4 w-4" />
                      {duplicateMatch.isDuplicate
                        ? '중복 확인 후 등록'
                        : '폰 연락처 · SGW · bmail 바로 등록'}
                    </>
                  )}
                </button>
                <button
                  type="button"
                  data-testid="ocr-register-and-email-btn"
                  disabled={isSaving}
                  onClick={() => triggerSingleSubmitWithEmailOption(true)}
                  className="inline-flex h-10 w-full items-center justify-center gap-1.5 rounded-xl bg-blue-700 px-4 text-xs font-semibold text-white hover:bg-blue-800 disabled:opacity-50 whitespace-nowrap"
                >
                  <Mail className="h-4 w-4" />
                  등록 후 바로 메일발송
                </button>
              </div>
            )}
          </div>
        </form>
      </div>

      {/* Duplicate Confirmation Sub-Dialog (Single Mode) */}
      {confirmDuplicateOpen && duplicateMatch.existingContact && (
        <div
          role="alertdialog"
          aria-modal="true"
          aria-labelledby="dup-confirm-title"
          className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-950/60 p-3"
        >
          <div className="w-full max-w-[390px] rounded-2xl border border-slate-200 bg-white shadow-2xl overflow-hidden">
            <div className="flex items-start gap-3 border-b border-slate-200 px-4 py-3.5 bg-amber-50/60">
              <div className="h-9 w-9 rounded-xl bg-amber-100 text-amber-700 flex items-center justify-center shrink-0">
                <AlertTriangle className="h-4 w-4" />
              </div>
              <div className="min-w-0 flex-1">
                <h3
                  id="dup-confirm-title"
                  className="text-sm font-bold text-slate-950"
                >
                  {duplicateMatch.matchType === 'email'
                    ? '중복된 이메일이 주소록에 이미 등록되어 있습니다'
                    : '동일한 성명·소속 연락처가 주소록에 이미 있습니다'}
                </h3>
                <p className="text-xs text-slate-600 mt-0.5">
                  기존 bmail 주소록 데이터를 유지할지, 새로 인식된 명함 데이터로 덮어쓸지 선택해 주세요.
                </p>
              </div>
            </div>

            <div className="p-4 space-y-3">
              <div className="grid grid-cols-1 gap-2.5 text-xs">
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 space-y-1">
                  <div className="font-semibold text-slate-700">
                    기존 주소록 데이터
                  </div>
                  <div className="font-semibold text-slate-900">
                    {duplicateMatch.existingContact.company} ·{' '}
                    {duplicateMatch.existingContact.name}{' '}
                    {duplicateMatch.existingContact.title}
                  </div>
                  <div className="text-slate-600">
                    부서: {duplicateMatch.existingContact.department || '-'}
                  </div>
                  <div className="font-mono text-[11px] text-slate-700 break-all">
                    {duplicateMatch.existingContact.email || '-'}
                  </div>
                  <div className="text-slate-600">
                    연락처: {duplicateMatch.existingContact.phone || '-'}
                  </div>
                </div>

                <div className="rounded-xl border border-blue-200 bg-blue-50/50 p-3 space-y-1">
                  <div className="font-semibold text-blue-800">
                    새 명함 OCR 데이터
                  </div>
                  <div className="font-semibold text-slate-900">
                    {form.company} · {form.name} {form.title}
                  </div>
                  <div className="text-slate-600">
                    부서: {form.department || '-'}
                  </div>
                  <div className="font-mono text-[11px] text-blue-900 break-all">
                    {form.email || '-'}
                  </div>
                  <div className="text-slate-600">
                    연락처: {form.phone || '-'}
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setConfirmDuplicateOpen(false)}
                  disabled={isSaving}
                  className="inline-flex h-10 items-center rounded-xl border border-slate-300 bg-white px-3.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  취소
                </button>
                <button
                  type="button"
                  onClick={() => executeSingleRegistration('keep_existing')}
                  disabled={isSaving}
                  className="inline-flex h-10 items-center gap-1.5 rounded-xl border border-slate-300 bg-slate-900 px-3.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap"
                >
                  <ShieldCheck className="h-4 w-4" />
                  기존 데이터 유지
                </button>
                <button
                  type="button"
                  onClick={() => executeSingleRegistration('overwrite_new')}
                  disabled={isSaving}
                  className="inline-flex h-10 items-center gap-1.5 rounded-xl bg-blue-700 px-3.5 text-xs font-semibold text-white hover:bg-blue-800 disabled:opacity-50 whitespace-nowrap"
                >
                  <RefreshCw className="h-4 w-4" />
                  새 데이터로 덮어쓰기
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
