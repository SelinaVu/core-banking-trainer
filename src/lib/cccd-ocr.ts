export interface CccdParsedData {
  docId?: string;
  fullName?: string;
  dateOfBirth?: string; // YYYY-MM-DD
  address?: string;
  issueDate?: string; // YYYY-MM-DD
}

export interface CccdExtractResult {
  source: "QR" | "OCR" | "DEMO";
  data: CccdParsedData;
  confidence: number; // 0..100
  rawText?: string;
}

/**
 * Strips Vietnamese diacritics and converts to uppercase ASCII suitable for
 * T24 shortName / SWIFT :50: fields when hidden on Retail CIF forms.
 */
export function stripVietnameseDiacritics(input: string): string {
  return input
    .replace(/đ/g, "d")
    .replace(/Đ/g, "D")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .toUpperCase();
}

function ddmmyyyyToIso(raw: string): string | undefined {
  const digits = raw.replace(/\D/g, "");
  if (digits.length !== 8) return undefined;
  const dd = Number(digits.slice(0, 2));
  const mm = Number(digits.slice(2, 4));
  const yyyy = Number(digits.slice(4, 8));
  if (dd < 1 || dd > 31 || mm < 1 || mm > 12 || yyyy < 1900 || yyyy > 2100) {
    return undefined;
  }
  return `${String(yyyy).padStart(4, "0")}-${String(mm).padStart(2, "0")}-${String(dd).padStart(2, "0")}`;
}

/**
 * Parses official Vietnamese Chip CCCD QR payload:
 * CCCD_12|OLD_CMND|FULL_NAME|DDMMYYYY|GENDER|PERMANENT_ADDRESS|ISSUE_DDMMYYYY
 */
export function parseVietnameseCccdQr(rawQr: string): CccdParsedData | null {
  const cleaned = rawQr.trim();
  const parts = cleaned.split("|").map((p) => p.trim());
  if (parts.length < 6) return null;

  const cccd = parts[0].replace(/\D/g, "");
  if (!/^\d{12}$/.test(cccd)) return null;

  const fullName = parts[2] || undefined;
  const dateOfBirth = ddmmyyyyToIso(parts[3] ?? "");
  const address = parts[5] || undefined;
  const issueDate = parts[6] ? ddmmyyyyToIso(parts[6]) : undefined;

  return {
    docId: cccd,
    fullName,
    dateOfBirth,
    address,
    issueDate,
  };
}

function normalizeDateMatch(d: string, m: string, y: string): string | undefined {
  const dd = Number(d);
  const mm = Number(m);
  const yyyy = Number(y);
  if (dd < 1 || dd > 31 || mm < 1 || mm > 12 || yyyy < 1900 || yyyy > 2100) {
    return undefined;
  }
  return `${String(yyyy).padStart(4, "0")}-${String(mm).padStart(2, "0")}-${String(dd).padStart(2, "0")}`;
}

/**
 * Heuristic parser for OCR text extracted from the front side of a Vietnamese CCCD / CMND.
 */
export function parseVietnameseCccdOcrText(rawText: string): CccdParsedData {
  const result: CccdParsedData = {};
  const lines = rawText
    .split(/\r?\n/)
    .map((l) => l.replace(/\s+/g, " ").trim())
    .filter(Boolean);

  // 1. Extract 12-digit CCCD (fallback 9-digit CMND)
  const fullJoined = lines.join("\n");
  const cccdLabelMatch = fullJoined.match(/(?:S[ốo]|No\.?)\s*[:.]?\s*([\d\s]{12,16})/i);
  if (cccdLabelMatch) {
    const digits = cccdLabelMatch[1].replace(/\D/g, "");
    if (digits.length === 12) result.docId = digits;
  }
  if (!result.docId) {
    const any12 = fullJoined.match(/\b(\d{12})\b/);
    if (any12) {
      result.docId = any12[1];
    } else {
      const any9 = fullJoined.match(/\b(\d{9})\b/);
      if (any9) result.docId = any9[1];
    }
  }

  // 2. Extract Date of Birth (prefer line containing Ngày sinh / Date of birth)
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (/(?:ng[àa]y\s*sinh|date\s*of\s*birth)/i.test(line)) {
      const probe = `${line} ${lines[i + 1] ?? ""}`;
      const m = probe.match(/(\d{1,2})\s*[/\-.]\s*(\d{1,2})\s*[/\-.]\s*(\d{4})/);
      if (m) {
        const iso = normalizeDateMatch(m[1], m[2], m[3]);
        if (iso) {
          result.dateOfBirth = iso;
          break;
        }
      }
    }
  }
  if (!result.dateOfBirth) {
    const dateRegex = /(\d{1,2})\s*[/\-.]\s*(\d{1,2})\s*[/\-.]\s*(\d{4})/g;
    let m: RegExpExecArray | null;
    while ((m = dateRegex.exec(fullJoined)) !== null) {
      const year = Number(m[3]);
      if (year >= 1920 && year <= 2015) {
        const iso = normalizeDateMatch(m[1], m[2], m[3]);
        if (iso) {
          result.dateOfBirth = iso;
          break;
        }
      }
    }
  }

  // 3. Extract Full Name (after Họ và tên / Full name)
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (/(?:h[ọo]\s*v[àa]\s*t[êe]n|full\s*name)/i.test(line)) {
      const afterColon = line
        .replace(/.*?(?:h[ọo]\s*v[àa]\s*t[êe]n|full\s*name)\s*[:.]?\s*/i, "")
        .replace(/^\/\s*full\s*name\s*[:.]?\s*/i, "")
        .trim();
      if (afterColon.length >= 4 && !/^(?:full\s*name|ng[àa]y\s*sinh)/i.test(afterColon)) {
        result.fullName = afterColon;
        break;
      }
      const nextLine = lines[i + 1]?.trim();
      if (nextLine && nextLine.length >= 4 && !/(?:ng[àa]y\s*sinh|date\s*of\s*birth|\d{2}\/\d{2})/i.test(nextLine)) {
        result.fullName = nextLine;
        break;
      }
    }
  }

  // 4. Extract Permanent Address (after Nơi thường trú / Place of residence / Nơi ĐKHK)
  const stopPattern = /(?:c[óo]\s*gi[áa]\s*tr[ịi]|date\s*of\s*expiry|qu[ốo]c\s*t[ịi]ch|gi[ớo]i\s*t[íi]nh)/i;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (/(?:n[ơo]i\s*th[ưươ][ờo]ng\s*tr[úu]|place\s*of\s*residence|n[ơo]i\s*dkhk)/i.test(line)) {
      const collected: string[] = [];
      const inline = line
        .replace(/.*?(?:n[ơo]i\s*th[ưươ][ờo]ng\s*tr[úu]|place\s*of\s*residence|n[ơo]i\s*dkhk)\s*[:.]?\s*/i, "")
        .replace(/^\/\s*place\s*of\s*residence\s*[:.]?\s*/i, "")
        .trim();
      if (inline.length >= 3 && !stopPattern.test(inline)) {
        collected.push(inline);
      }
      for (let j = i + 1; j < Math.min(lines.length, i + 3); j++) {
        const next = lines[j].trim();
        if (!next || stopPattern.test(next)) break;
        collected.push(next);
      }
      if (collected.length > 0) {
        result.address = collected.join(", ").replace(/,\s*,/g, ",").trim();
        break;
      }
    }
  }

  return result;
}

export interface DemoCccdSample {
  id: string;
  label: string;
  docId: string;
  fullName: string;
  dateOfBirth: string;
  address: string;
  phone: string;
  email: string;
}

export function createDemoCccdSample(variant: 0 | 1 = 0): DemoCccdSample {
  // Randomize last 4 digits slightly so teammates can test multiple times without DUPLICATE_DOC_ID
  const suffix = String(Math.floor(1000 + Math.random() * 8999));
  if (variant === 1) {
    return {
      id: `demo-2-${suffix}`,
      label: "CCCD mẫu #2 (TP.HCM)",
      docId: `07920100${suffix}`,
      fullName: "Trần Hoàng Minh Khang",
      dateOfBirth: "2001-03-22",
      address: "120 Nguyễn Văn Linh, Phường Tân Thuận Tây, Quận 7, TP. Hồ Chí Minh",
      phone: "0938456789",
      email: "khang.tran@example.vn",
    };
  }
  return {
    id: `demo-1-${suffix}`,
    label: "CCCD mẫu #1 (TP.HCM)",
    docId: `07919900${suffix}`,
    fullName: "Lê Ngọc Bảo Châu",
    dateOfBirth: "1999-09-14",
    address: "45 Nguyễn Lương Bằng, Phường Tân Phú, Quận 7, TP. Hồ Chí Minh",
    phone: "0908123456",
    email: "chau.le@example.vn",
  };
}

/**
 * Renders a lightweight SVG preview of a simulated Vietnamese Chip CCCD for demo/training.
 */
export function renderDemoCccdPreviewUrl(sample: DemoCccdSample): string {
  const dobDisplay = sample.dateOfBirth.split("-").reverse().join("/");
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="420" height="260" viewBox="0 0 420 260">
    <defs>
      <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="#f0f7ff"/>
        <stop offset="50%" stop-color="#fff8eb"/>
        <stop offset="100%" stop-color="#ecfdf5"/>
      </linearGradient>
    </defs>
    <rect width="420" height="260" rx="14" fill="url(#bg)" stroke="#cbd5e1" stroke-width="2"/>
    <text x="210" y="24" text-anchor="middle" font-family="sans-serif" font-size="9" font-weight="700" fill="#991b1b">CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM</text>
    <text x="210" y="42" text-anchor="middle" font-family="sans-serif" font-size="13" font-weight="800" fill="#b91c1c">CĂN CƯỚC CÔNG DÂN (MẪU DEMO)</text>
    <rect x="18" y="62" width="84" height="106" rx="6" fill="#dbeafe" stroke="#93c5fd"/>
    <circle cx="60" cy="100" r="18" fill="#60a5fa"/>
    <path d="M32 152 C32 130 88 130 88 152 Z" fill="#60a5fa"/>
    <rect x="348" y="54" width="52" height="52" rx="4" fill="#0f172a"/>
    <rect x="354" y="60" width="14" height="14" fill="#ffffff"/>
    <rect x="380" y="60" width="14" height="14" fill="#ffffff"/>
    <rect x="354" y="86" width="14" height="14" fill="#ffffff"/>
    <text x="116" y="76" font-family="sans-serif" font-size="9" fill="#475569">Số / No.:</text>
    <text x="116" y="96" font-family="monospace" font-size="16" font-weight="800" fill="#991b1b">${sample.docId}</text>
    <text x="116" y="116" font-family="sans-serif" font-size="9" fill="#475569">Họ và tên / Full name:</text>
    <text x="116" y="134" font-family="sans-serif" font-size="13" font-weight="700" fill="#0f172a">${sample.fullName.toUpperCase()}</text>
    <text x="116" y="156" font-family="sans-serif" font-size="9" fill="#475569">Ngày sinh / Date of birth: <tspan font-weight="700" fill="#0f172a">${dobDisplay}</tspan></text>
    <text x="116" y="178" font-family="sans-serif" font-size="9" fill="#475569">Nơi thường trú / Place of residence:</text>
    <text x="116" y="194" font-family="sans-serif" font-size="9.5" font-weight="600" fill="#1e293b">${sample.address.slice(0, 48)}</text>
    <text x="116" y="210" font-family="sans-serif" font-size="9.5" font-weight="600" fill="#1e293b">${sample.address.slice(48)}</text>
    <text x="20" y="242" font-family="monospace" font-size="8.5" fill="#047857">eKYC DEMO CARD • LOCAL BROWSER ONLY</text>
  </svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

async function loadImageElement(file: File): Promise<HTMLImageElement> {
  const url = URL.createObjectURL(file);
  try {
    return await new Promise<HTMLImageElement>((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error("Không thể đọc file ảnh CCCD."));
      img.src = url;
    });
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function tryDecodeCccdQr(img: HTMLImageElement): Promise<CccdParsedData | null> {
  const jsQR = (await import("jsqr")).default;
  const w = img.naturalWidth || img.width;
  const h = img.naturalHeight || img.height;
  if (!w || !h) return null;

  // Candidate regions: full image + top-right quadrant (standard Vietnam Chip CCCD QR position)
  const regions = [
    { sx: 0, sy: 0, sw: w, sh: h, scale: Math.min(1, 1400 / Math.max(w, h)) },
    { sx: Math.floor(w * 0.55), sy: 0, sw: Math.ceil(w * 0.45), sh: Math.ceil(h * 0.5), scale: 1.5 },
    { sx: Math.floor(w * 0.6), sy: 0, sw: Math.ceil(w * 0.4), sh: Math.ceil(h * 0.45), scale: 2.2 },
  ];

  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return null;

  for (const r of regions) {
    const cw = Math.max(1, Math.round(r.sw * r.scale));
    const ch = Math.max(1, Math.round(r.sh * r.scale));
    canvas.width = cw;
    canvas.height = ch;
    ctx.clearRect(0, 0, cw, ch);
    ctx.drawImage(img, r.sx, r.sy, r.sw, r.sh, 0, 0, cw, ch);
    const imageData = ctx.getImageData(0, 0, cw, ch);
    const decoded = jsQR(imageData.data, cw, ch, { inversionAttempts: "attemptBoth" });
    if (decoded?.data) {
      const parsed = parseVietnameseCccdQr(decoded.data);
      if (parsed) return parsed;
    }
  }
  return null;
}

/**
 * Client-side hybrid Vietnamese CCCD extractor (Phương án C):
 * 1) Fast local QR decode (jsQR) — ~99% accuracy on Chip CCCD in <200ms
 * 2) Automatic fallback to local Vietnamese OCR (Tesseract.js) in browser — 0 server upload
 */
export async function extractCccdFromImageFile(
  file: File,
  onProgress?: (message: string) => void,
): Promise<CccdExtractResult> {
  onProgress?.("Đang đọc ảnh & quét mã QR trên CCCD...");
  const img = await loadImageElement(file);

  const qrParsed = await tryDecodeCccdQr(img);
  if (qrParsed) {
    return {
      source: "QR",
      data: qrParsed,
      confidence: 99,
    };
  }

  onProgress?.("Không thấy mã QR rõ nét — đang chạy OCR tiếng Việt trên trình duyệt (lần đầu ~5–8s)...");
  const { createWorker } = await import("tesseract.js");
  const worker = await createWorker("vie", 1, {
    logger: (m) => {
      if (m.status === "recognizing text" && typeof m.progress === "number") {
        onProgress?.(`Đang nhận dạng chữ trên CCCD (${Math.round(m.progress * 100)}%)...`);
      }
    },
  });

  try {
    // Preprocess to clean high-resolution canvas for sharper OCR
    const canvas = document.createElement("canvas");
    const w = img.naturalWidth || img.width;
    const h = img.naturalHeight || img.height;
    const targetScale = w < 1000 ? 1200 / Math.max(1, w) : Math.min(1, 1800 / w);
    canvas.width = Math.max(1, Math.round(w * targetScale));
    canvas.height = Math.max(1, Math.round(h * targetScale));
    const ctx = canvas.getContext("2d");
    if (ctx) {
      ctx.filter = "contrast(1.15) grayscale(1)";
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    }

    const { data } = await worker.recognize(canvas);
    const parsed = parseVietnameseCccdOcrText(data.text || "");
    return {
      source: "OCR",
      data: parsed,
      confidence: Math.round(data.confidence || 0),
      rawText: data.text,
    };
  } finally {
    await worker.terminate();
  }
}
