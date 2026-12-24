import { PDFDocument, PDFName, PDFNumber, PDFRawStream, degrees, rgb, StandardFonts, type PDFPage } from "pdf-lib";
import { canvasToBlob, openPdf, renderPage } from "@/lib/pdfjs";
import type { ConversionResult } from "@/types";

/** Opens a PDF for editing. Encrypted files would come out blank, so refuse them clearly. */
async function loadPdf(file: File): Promise<PDFDocument> {
  let pdf: PDFDocument;
  try {
    pdf = await PDFDocument.load(await file.arrayBuffer(), { ignoreEncryption: true });
  } catch {
    throw new Error(`"${file.name}" could not be opened. It may be damaged or not a PDF.`);
  }
  if (pdf.isEncrypted) throw new Error(`"${file.name}" is password protected. Unlock it first, then try again.`);
  return pdf;
}

/** Upright page size plus a helper that places content relative to how the page is displayed. */
function pageView(page: PDFPage) {
  const box = page.getCropBox();
  const angle = ((page.getRotation().angle % 360) + 360) % 360;
  const turned = angle === 90 || angle === 270;
  const width = turned ? box.height : box.width;
  const height = turned ? box.width : box.height;
  /** Displayed position (origin bottom left) to the page's own coordinates. */
  const toPage = (x: number, y: number) => {
    const [px, py] = angle === 90 ? [box.width - y, x] : angle === 180 ? [box.width - x, box.height - y] : angle === 270 ? [y, box.height - x] : [x, y];
    return { x: box.x + px, y: box.y + py };
  };
  return { width, height, angle, toPage };
}

/** Text as a transparent picture, so any language works (PDF fonts here are Latin only). */
async function textPicture(text: string, fontSize: number) {
  const scale = 4;
  const font = `bold ${fontSize * scale}px "Segoe UI", Arial, "Noto Sans", sans-serif`;
  const canvas = document.createElement("canvas");
  let ctx = canvas.getContext("2d")!;
  ctx.font = font;
  canvas.width = Math.ceil(ctx.measureText(text).width) + 8 * scale;
  canvas.height = Math.ceil(fontSize * scale * 1.5);
  ctx = canvas.getContext("2d")!;
  ctx.font = font;
  ctx.fillStyle = "#999999";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(text, canvas.width / 2, canvas.height / 2);
  const blob = await canvasToBlob(canvas);
  return { data: await blob.arrayBuffer(), width: canvas.width / scale, height: canvas.height / scale };
}

// ─── 1. MERGE PDF ────────────────────────────────────────────────────────────
export async function mergePdfs(files: File[]): Promise<ConversionResult> {
  if (files.length === 0) {
    throw new Error("No PDF files selected to merge");
  }

  const mergedPdf = await PDFDocument.create();

  for (const file of files) {
    const sourcePdf = await loadPdf(file);
    const copiedPages = await mergedPdf.copyPages(
      sourcePdf,
      sourcePdf.getPageIndices()
    );
    copiedPages.forEach((page) => mergedPdf.addPage(page));
  }

  const pdfBytes = await mergedPdf.save();
  const blob = new Blob([pdfBytes as any], { type: "application/pdf" });

  return {
    blob,
    filename: `${files[0].name.replace(/\.pdf$/i, "")}_merged.pdf`,
    outputType: "pdf",
    processedAt: Date.now(),
  };
}

// ─── 2. SPLIT PDF ────────────────────────────────────────────────────────────
export async function splitPdf(
  file: File,
  rangeStr: string
): Promise<ConversionResult> {
  const sourcePdf = await loadPdf(file);
  const totalPages = sourcePdf.getPageCount();

  const selectedIndices = new Set<number>();
  const parts = rangeStr.split(",").map((s) => s.trim()).filter(Boolean);

  if (parts.length === 0) {
    for (let i = 0; i < totalPages; i++) selectedIndices.add(i);
  } else {
    for (const part of parts) {
      if (part.includes("-")) {
        const [startStr, endStr] = part.split("-");
        const start = Math.max(1, parseInt(startStr) || 1);
        const end = Math.min(totalPages, parseInt(endStr) || totalPages);
        for (let p = start; p <= end; p++) {
          selectedIndices.add(p - 1);
        }
      } else {
        const pageNum = parseInt(part);
        if (pageNum >= 1 && pageNum <= totalPages) {
          selectedIndices.add(pageNum - 1);
        }
      }
    }
  }

  if (selectedIndices.size === 0) {
    throw new Error(`Invalid page range. Document has ${totalPages} pages.`);
  }

  const newPdf = await PDFDocument.create();
  const sortedIndices = Array.from(selectedIndices).sort((a, b) => a - b);
  const copiedPages = await newPdf.copyPages(sourcePdf, sortedIndices);
  copiedPages.forEach((p) => newPdf.addPage(p));

  const pdfBytes = await newPdf.save();
  const blob = new Blob([pdfBytes as any], { type: "application/pdf" });

  return {
    blob,
    filename: file.name.replace(/\.pdf$/i, `_split_pages.pdf`),
    outputType: "pdf",
    processedAt: Date.now(),
  };
}

// ─── 3. ROTATE PDF ───────────────────────────────────────────────────────────
export async function rotatePdf(
  file: File,
  rotationAngle: number = 90
): Promise<ConversionResult> {
  const pdfDoc = await loadPdf(file);
  const pages = pdfDoc.getPages();

  for (const page of pages) {
    const currentAngle = page.getRotation().angle;
    page.setRotation(degrees((currentAngle + rotationAngle) % 360));
  }

  const pdfBytes = await pdfDoc.save();
  const blob = new Blob([pdfBytes as any], { type: "application/pdf" });

  return {
    blob,
    filename: file.name.replace(/\.pdf$/i, `_rotated.pdf`),
    outputType: "pdf",
    processedAt: Date.now(),
  };
}

// ─── 4. WATERMARK PDF ────────────────────────────────────────────────────────
export async function watermarkPdf(
  file: File,
  watermarkText: string,
  options?: {
    opacity?: number;
    rotation?: number;
    fontSize?: number;
  }
): Promise<ConversionResult> {
  const pdfDoc = await loadPdf(file);
  if (!watermarkText.trim()) throw new Error("Enter the watermark text first");
  const opacity = options?.opacity ?? 0.3;
  const rotation = options?.rotation ?? 45;
  const picture = await textPicture(watermarkText.trim(), options?.fontSize ?? 50);
  const image = await pdfDoc.embedPng(picture.data);

  for (const page of pdfDoc.getPages()) {
    const { width, height, angle, toPage } = pageView(page);
    // Long text shrinks to stay inside the page.
    const scale = Math.min(1, (Math.min(width, height) * 0.9) / picture.width);
    const [w, h] = [picture.width * scale, picture.height * scale];
    const turn = ((rotation + angle) * Math.PI) / 180;
    // Images rotate around their corner, so work back from the page centre.
    const center = toPage(width / 2, height / 2);
    page.drawImage(image, {
      x: center.x - (w / 2) * Math.cos(turn) + (h / 2) * Math.sin(turn),
      y: center.y - (w / 2) * Math.sin(turn) - (h / 2) * Math.cos(turn),
      width: w,
      height: h,
      opacity,
      rotate: degrees(rotation + angle),
    });
  }

  const pdfBytes = await pdfDoc.save();
  const blob = new Blob([pdfBytes as any], { type: "application/pdf" });

  return {
    blob,
    filename: file.name.replace(/\.pdf$/i, `_watermarked.pdf`),
    outputType: "pdf",
    processedAt: Date.now(),
  };
}

// ─── 5. ADD PAGE NUMBERS ─────────────────────────────────────────────────────
export async function addPageNumbersPdf(
  file: File,
  options?: {
    position?: "bottom-center" | "bottom-right" | "top-center" | "top-right";
    format?: "Page {n} of {total}" | "{n}" | "{n} / {total}";
    startNumber?: number;
  }
): Promise<ConversionResult> {
  const pdfDoc = await loadPdf(file);
  const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const pages = pdfDoc.getPages();
  const total = pages.length;

  const position = options?.position ?? "bottom-center";
  const formatTemplate = options?.format ?? "Page {n} of {total}";
  const startNum = options?.startNumber ?? 1;
  const fontSize = 10;
  const margin = 30;

  for (let i = 0; i < pages.length; i++) {
    const page = pages[i];
    const { width, height, angle, toPage } = pageView(page);
    const pageNum = startNum + i;

    const label = formatTemplate
      .replace("{n}", pageNum.toString())
      .replace("{total}", (startNum + total - 1).toString());

    const textWidth = font.widthOfTextAtSize(label, fontSize);

    let x = (width - textWidth) / 2;
    let y = margin;

    if (position === "bottom-right") {
      x = width - margin - textWidth;
      y = margin;
    } else if (position === "top-center") {
      x = (width - textWidth) / 2;
      y = height - margin;
    } else if (position === "top-right") {
      x = width - margin - textWidth;
      y = height - margin;
    }

    page.drawText(label, {
      ...toPage(x, y),
      rotate: degrees(angle),
      size: fontSize,
      font,
      color: rgb(0.3, 0.3, 0.3),
    });
  }

  const pdfBytes = await pdfDoc.save();
  const blob = new Blob([pdfBytes as any], { type: "application/pdf" });

  return {
    blob,
    filename: file.name.replace(/\.pdf$/i, `_numbered.pdf`),
    outputType: "pdf",
    processedAt: Date.now(),
  };
}

// ─── 6. COMPRESS PDF ─────────────────────────────────────────────────────────
/** Shrinks the photos inside a PDF and leaves text and drawings untouched. */
async function shrinkImages(pdf: PDFDocument, quality: number, maxSide: number) {
  for (const [ref, object] of pdf.context.enumerateIndirectObjects()) {
    if (!(object instanceof PDFRawStream)) continue;
    const { dict, contents } = object;
    const isJpeg = String(dict.lookup(PDFName.of("Filter"))).replace(/[[\]\s]/g, "") === "/DCTDecode";
    // CMYK and indexed pictures would change colour in a canvas, so skip them.
    const space = String(dict.lookup(PDFName.of("ColorSpace")));
    const gray = /DeviceGray|CalGray/.test(space);
    const rgbSpace = /DeviceRGB|CalRGB|ICCBased/.test(space);
    if (!isJpeg || dict.has(PDFName.of("Decode")) || (!gray && !rgbSpace) || contents.length < 20_000) continue;
    if (jpegChannels(contents) !== (gray ? 1 : 3)) continue;
    try {
      const bitmap = await createImageBitmap(new Blob([contents as BlobPart], { type: "image/jpeg" }), { imageOrientation: "none" });
      const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      const jpg = new Uint8Array(await (await canvasToBlob(canvas, "image/jpeg", quality)).arrayBuffer());
      if (jpg.length >= contents.length * 0.95) continue;
      const smaller = dict.clone(pdf.context);
      smaller.set(PDFName.of("Width"), PDFNumber.of(canvas.width));
      smaller.set(PDFName.of("Height"), PDFNumber.of(canvas.height));
      smaller.set(PDFName.of("ColorSpace"), PDFName.of("DeviceRGB")); // canvases always write colour JPEGs
      smaller.set(PDFName.of("Length"), PDFNumber.of(jpg.length));
      smaller.delete(PDFName.of("DecodeParms"));
      pdf.context.assign(ref, PDFRawStream.of(smaller, jpg));
    } catch {
      // Unusual JPEG: keep the original picture.
    }
  }
}

/** Number of colour channels in a JPEG, read from its frame header. */
function jpegChannels(data: Uint8Array): number {
  for (let i = 2; i + 9 < data.length && data[i] === 0xff; i += 2 + data[i + 2] * 256 + data[i + 3]) {
    const marker = data[i + 1];
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) return data[i + 9];
  }
  return 0;
}

/** Redraws every page as a JPEG. Good for scans; text is no longer selectable. */
async function flattenPages(file: File, quality: number): Promise<Uint8Array> {
  const pdf = await openPdf(file);
  const flat = await PDFDocument.create();
  for (let i = 1; i <= pdf.numPages; i++) {
    const page = await pdf.getPage(i);
    const { width, height } = page.getViewport({ scale: 1 });
    const blob = await canvasToBlob(await renderPage(page, 1.5), "image/jpeg", quality);
    const image = await flat.embedJpg(await blob.arrayBuffer());
    flat.addPage([width, height]).drawImage(image, { x: 0, y: 0, width, height });
  }
  return flat.save();
}

export async function compressPdf(
  file: File,
  quality: number = 0.7
): Promise<ConversionResult> {
  const pdf = await loadPdf(file);
  await shrinkImages(pdf, quality, quality <= 0.5 ? 1000 : quality <= 0.7 ? 1600 : 2400);
  let best = await pdf.save({ useObjectStreams: true });

  // Only the strongest level may give up selectable text, and only for a real gain.
  if (quality <= 0.5) {
    const flat = await flattenPages(file, quality);
    if (flat.length < best.length * 0.7) best = flat;
  }
  if (best.length >= file.size) {
    throw new Error("This PDF is already as small as it can get at this level. Your original file is the best version.");
  }

  return {
    blob: new Blob([best as BlobPart], { type: "application/pdf" }),
    filename: file.name.replace(/\.pdf$/i, `_compressed.pdf`),
    outputType: "pdf",
    processedAt: Date.now(),
  };
}

// ─── PROTECT PDF ─────────────────────────────────────────────────────────────
/** Encrypts a PDF so that it only opens with the password. */
export async function protectPdf(file: File, password: string): Promise<ConversionResult> {
  if (!password) throw new Error("Enter a password first");
  await loadPdf(file); // reports damaged or already protected files
  const { PDFDocument: SecurePDF } = await import("@cantoo/pdf-lib");
  const pdf = await SecurePDF.load(await file.arrayBuffer());
  pdf.encrypt({ userPassword: password, ownerPassword: password });
  return {
    blob: new Blob([(await pdf.save()) as BlobPart], { type: "application/pdf" }),
    filename: file.name.replace(/\.pdf$/i, "_protected.pdf"),
    outputType: "pdf",
    processedAt: Date.now(),
  };
}

// ─── 7. PDF TO IMAGES ────────────────────────────────────────────────────────
export async function convertPdfToImages(
  file: File,
  format: "png" | "jpeg" = "jpeg",
  quality: number = 0.95
): Promise<ConversionResult> {
  const pdf = await openPdf(file);
  const ext = format === "png" ? "png" : "jpg";
  const stem = file.name.replace(/\.pdf$/i, "");
  const digits = String(pdf.numPages).length;
  const pages: { name: string; blob: Blob }[] = [];

  for (let i = 1; i <= pdf.numPages; i++) {
    const canvas = await renderPage(await pdf.getPage(i), 2); // Crisp 2x
    pages.push({
      name: `${stem}_page_${String(i).padStart(digits, "0")}.${ext}`,
      blob: await canvasToBlob(canvas, `image/${format}`, quality),
    });
  }

  if (pages.length === 1) {
    return { blob: pages[0].blob, filename: pages[0].name, outputType: ext, processedAt: Date.now() };
  }
  const JSZip = (await import("jszip")).default;
  const zip = new JSZip();
  pages.forEach((page) => zip.file(page.name, page.blob));
  return {
    blob: await zip.generateAsync({ type: "blob" }),
    filename: `${stem}_images.zip`,
    outputType: "zip",
    processedAt: Date.now(),
  };
}

// ─── 8. IMAGES TO PDF ────────────────────────────────────────────────────────
/**
 * Returns a real JPG or PNG that looks the way the browser shows it: applies the
 * camera's rotation and copes with files whose extension does not match.
 */
export async function normalizeImage(file: File): Promise<{ blob: Blob; type: "png" | "jpg"; width: number; height: number }> {
  const head = new Uint8Array(await file.slice(0, 4).arrayBuffer());
  const isPng = head[0] === 0x89 && head[1] === 0x50;
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  } catch {
    throw new Error(`"${file.name}" is not a readable image`);
  }
  const canvas = document.createElement("canvas");
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  canvas.getContext("2d")!.drawImage(bitmap, 0, 0);
  const blob = await canvasToBlob(canvas, isPng ? "image/png" : "image/jpeg", 0.95);
  return { blob, type: isPng ? "png" : "jpg", width: bitmap.width, height: bitmap.height };
}

export async function convertImagesToPdf(
  files: File[]
): Promise<ConversionResult> {
  const pdfDoc = await PDFDocument.create();

  for (const file of files) {
    const { blob, type, width: imgW, height: imgH } = await normalizeImage(file);
    const bytes = await blob.arrayBuffer();
    const image = type === "png" ? await pdfDoc.embedPng(bytes) : await pdfDoc.embedJpg(bytes);

    // A4, turned to match the picture
    const [pageWidth, pageHeight] = imgW > imgH ? [841.89, 595.28] : [595.28, 841.89];
    const page = pdfDoc.addPage([pageWidth, pageHeight]);
    const margin = 36;
    const scale = Math.min((pageWidth - margin * 2) / imgW, (pageHeight - margin * 2) / imgH);
    const drawW = imgW * scale;
    const drawH = imgH * scale;
    page.drawImage(image, {
      x: (pageWidth - drawW) / 2,
      y: (pageHeight - drawH) / 2,
      width: drawW,
      height: drawH,
    });
  }

  const pdfBytes = await pdfDoc.save();
  return {
    blob: new Blob([pdfBytes as BlobPart], { type: "application/pdf" }),
    filename: files.length === 1 ? files[0].name.replace(/\.[^/.]+$/, ".pdf") : "images_combined.pdf",
    outputType: "pdf",
    processedAt: Date.now(),
  };
}

// ─── 9. REMOVE PAGES ─────────────────────────────────────────────────────────
export async function removePagesPdf(
  file: File,
  pagesToRemove: number[]
): Promise<ConversionResult> {
  const sourcePdf = await loadPdf(file);
  const total = sourcePdf.getPageCount();

  const toRemoveSet = new Set(pagesToRemove.map((p) => p - 1));
  const keepIndices: number[] = [];

  for (let i = 0; i < total; i++) {
    if (!toRemoveSet.has(i)) {
      keepIndices.push(i);
    }
  }

  if (keepIndices.length === 0) {
    throw new Error("Cannot remove all pages from the PDF document");
  }

  const newPdf = await PDFDocument.create();
  const copied = await newPdf.copyPages(sourcePdf, keepIndices);
  copied.forEach((p) => newPdf.addPage(p));

  const pdfBytes = await newPdf.save();
  const blob = new Blob([pdfBytes as any], { type: "application/pdf" });

  return {
    blob,
    filename: file.name.replace(/\.pdf$/i, "_organized.pdf"),
    outputType: "pdf",
    processedAt: Date.now(),
  };
}
