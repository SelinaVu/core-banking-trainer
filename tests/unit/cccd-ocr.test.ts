import { describe, expect, it } from "vitest";
import {
  parseVietnameseCccdOcrText,
  parseVietnameseCccdQr,
  stripVietnameseDiacritics,
} from "@/lib/cccd-ocr";

describe("CCCD eKYC Parser & Vietnamese Diacritics Utility", () => {
  it("strips Vietnamese diacritics and uppercases cleanly for backend SWIFT/shortName fallback", () => {
    expect(stripVietnameseDiacritics("Nguyễn Văn An")).toBe("NGUYEN VAN AN");
    expect(stripVietnameseDiacritics("Đỗ Thị Hồng Đào")).toBe("DO THI HONG DAO");
    expect(stripVietnameseDiacritics("23 Nguyễn Lương Bằng, Quận 7, TP. Hồ Chí Minh")).toBe(
      "23 NGUYEN LUONG BANG, QUAN 7, TP. HO CHI MINH",
    );
  });

  it("parses official 7-field Vietnamese Chip CCCD QR payload accurately", () => {
    const qr =
      "079098004567|025123456|Nguyễn Thảo Vy|15081998|Nữ|19 Nguyễn Hữu Thọ, Tân Phong, Quận 7, TP. Hồ Chí Minh|10052022";
    const parsed = parseVietnameseCccdQr(qr);
    expect(parsed).not.toBeNull();
    expect(parsed?.docId).toBe("079098004567");
    expect(parsed?.fullName).toBe("Nguyễn Thảo Vy");
    expect(parsed?.dateOfBirth).toBe("1998-08-15");
    expect(parsed?.address).toBe("19 Nguyễn Hữu Thọ, Tân Phong, Quận 7, TP. Hồ Chí Minh");
    expect(parsed?.issueDate).toBe("2022-05-10");
  });

  it("returns null for non-CCCD QR codes", () => {
    expect(parseVietnameseCccdQr("https://example.com")).toBeNull();
    expect(parseVietnameseCccdQr("12345|a|b|c|d|e")).toBeNull();
  });

  it("parses OCR text from a Vietnamese CCCD front side", () => {
    const ocrSample = `
      CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM
      CĂN CƯỚC CÔNG DÂN
      Số / No.: 001100137493
      Họ và tên / Full name:
      NGUYỄN VĂN AN
      Ngày sinh / Date of birth: 24/07/1995
      Giới tính / Sex: Nam   Quốc tịch: Việt Nam
      Nơi thường trú / Place of residence:
      23 Nguyễn Lương Bằng, Phường Tân Phú
      Quận 7, TP. Hồ Chí Minh
      Có giá trị đến: 24/07/2035
    `;
    const parsed = parseVietnameseCccdOcrText(ocrSample);
    expect(parsed.docId).toBe("001100137493");
    expect(parsed.fullName).toBe("NGUYỄN VĂN AN");
    expect(parsed.dateOfBirth).toBe("1995-07-24");
    expect(parsed.address).toBe("23 Nguyễn Lương Bằng, Phường Tân Phú, Quận 7, TP. Hồ Chí Minh");
  });
});
