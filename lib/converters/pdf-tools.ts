import { PDFDocument, degrees, rgb, StandardFonts } from "pdf-lib";
import type { ConversionResult } from "@/types";

async function initPdfWorker() {
  const pdfjs = await import("pdfjs-dist");
  if (!pdfjs.GlobalWorkerOptions.workerSrc) {
    pdfjs.GlobalWorkerOptions.workerSrc = `//unpkg.com/pdfjs-dist@${pdfjs.version}/build/pdf.worker.min.mjs`;
  }
  return pdfjs;
}

// ─── 1. MERGE PDF ────────────────────────────────────────────────────────────
export async function mergePdfs(files: File[]): Promise<ConversionResult> {
  if (files.length === 0) {
    throw new Error("No PDF files selected to merge");
  }

  const mergedPdf = await PDFDocument.create();

  for (const file of files) {
    const bytes = await file.arrayBuffer();
    const sourcePdf = await PDFDocument.load(bytes, { ignoreEncryption: true });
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
    filename: `merged_${files[0].name.replace(/\.pdf$/i, "")}_and_more.pdf`,
    outputType: "pdf",
    processedAt: Date.now(),
  };
}

// ─── 2. SPLIT PDF ────────────────────────────────────────────────────────────
export async function splitPdf(
  file: File,
  rangeStr: string
): Promise<ConversionResult> {
  const bytes = await file.arrayBuffer();
  const sourcePdf = await PDFDocument.load(bytes, { ignoreEncryption: true });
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
  const bytes = await file.arrayBuffer();
  const pdfDoc = await PDFDocument.load(bytes, { ignoreEncryption: true });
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
    color?: string;
  }
): Promise<ConversionResult> {
  const bytes = await file.arrayBuffer();
  const pdfDoc = await PDFDocument.load(bytes, { ignoreEncryption: true });
  const font = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const pages = pdfDoc.getPages();

  const opacity = options?.opacity ?? 0.3;
  const rotation = options?.rotation ?? 45;
  const fontSize = options?.fontSize ?? 50;

  for (const page of pages) {
    const { width, height } = page.getSize();
    const textWidth = font.widthOfTextAtSize(watermarkText, fontSize);
    const textHeight = font.heightAtSize(fontSize);

    page.drawText(watermarkText, {
      x: (width - textWidth) / 2,
      y: (height - textHeight) / 2,
      size: fontSize,
      font,
      color: rgb(0.6, 0.6, 0.6),
      opacity,
      rotate: degrees(rotation),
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
  const bytes = await file.arrayBuffer();
  const pdfDoc = await PDFDocument.load(bytes, { ignoreEncryption: true });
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
    const { width, height } = page.getSize();
    const pageNum = startNum + i;

    const label = formatTemplate
      .replace("{n}", pageNum.toString())
      .replace("{total}", total.toString());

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
      x,
      y,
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
export async function compressPdf(
  file: File,
  quality: number = 0.7
): Promise<ConversionResult> {
  const { getDocument } = await initPdfWorker();
  const arrayBuffer = await file.arrayBuffer();
  const loadingTask = getDocument({ data: arrayBuffer });
  const pdf = await loadingTask.promise;

  const newPdf = await PDFDocument.create();

  for (let i = 1; i <= pdf.numPages; i++) {
    const page = await pdf.getPage(i);
    const scale = quality < 0.6 ? 1.0 : 1.3;
    const viewport = page.getViewport({ scale });

    if (typeof document !== "undefined") {
      const canvas = document.createElement("canvas");
      canvas.width = viewport.width;
      canvas.height = viewport.height;
      const ctx = canvas.getContext("2d");

      if (ctx) {
        await page.render({ canvasContext: ctx as any, viewport, canvas: canvas as any } as any).promise;
        const imgBlob = await new Promise<Blob | null>((resolve) =>
          canvas.toBlob(resolve, "image/jpeg", quality)
        );

        if (imgBlob) {
          const imgBytes = await imgBlob.arrayBuffer();
          const embeddedImage = await newPdf.embedJpg(imgBytes);

          const newPage = newPdf.addPage([page.view[2] || 595, page.view[3] || 842]);
          newPage.drawImage(embeddedImage, {
            x: 0,
            y: 0,
            width: newPage.getWidth(),
            height: newPage.getHeight(),
          });
        }
      }
    }
  }

  const pdfBytes = await newPdf.save();
  const blob = new Blob([pdfBytes as any], { type: "application/pdf" });

  return {
    blob,
    filename: file.name.replace(/\.pdf$/i, `_compressed.pdf`),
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
  const { getDocument } = await initPdfWorker();
  const JSZip = (await import("jszip")).default;

  const arrayBuffer = await file.arrayBuffer();
  const loadingTask = getDocument({ data: arrayBuffer });
  const pdf = await loadingTask.promise;

  const zip = new JSZip();
  let firstBlob: Blob | null = null;

  for (let i = 1; i <= pdf.numPages; i++) {
    const page = await pdf.getPage(i);
    const viewport = page.getViewport({ scale: 2 }); // Crisp 2x

    const canvas = document.createElement("canvas");
    canvas.width = viewport.width;
    canvas.height = viewport.height;
    const ctx = canvas.getContext("2d");

    if (ctx) {
      await page.render({ canvasContext: ctx as any, viewport, canvas: canvas as any } as any).promise;
      const mime = format === "png" ? "image/png" : "image/jpeg";
      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob(resolve, mime, quality)
      );

      if (blob) {
        if (i === 1) firstBlob = blob;
        const ext = format === "png" ? "png" : "jpg";
        const pageFileName = `page_${i}.${ext}`;
        zip.file(pageFileName, blob);
      }
    }
  }

  if (pdf.numPages === 1 && firstBlob) {
    const ext = format === "png" ? "png" : "jpg";
    return {
      blob: firstBlob,
      filename: file.name.replace(/\.pdf$/i, `_page_1.${ext}`),
      outputType: ext as any,
      processedAt: Date.now(),
    };
  }

  const zipBlob = await zip.generateAsync({ type: "blob" });
  return {
    blob: zipBlob,
    filename: file.name.replace(/\.pdf$/i, "_images.zip"),
    outputType: "jpg" as any,
    processedAt: Date.now(),
  };
}

// ─── 8. IMAGES TO PDF ────────────────────────────────────────────────────────
export async function convertImagesToPdf(
  files: File[]
): Promise<ConversionResult> {
  const pdfDoc = await PDFDocument.create();

  for (const file of files) {
    const bytes = await file.arrayBuffer();
    const isPng = file.type === "image/png" || file.name.toLowerCase().endsWith(".png");
    const image = isPng
      ? await pdfDoc.embedPng(bytes)
      : await pdfDoc.embedJpg(bytes);

    const { width: imgW, height: imgH } = image;
    const pageWidth = 595.28;
    const pageHeight = 841.89;

    const page = pdfDoc.addPage([pageWidth, pageHeight]);

    const margin = 36;
    const availableW = pageWidth - margin * 2;
    const availableH = pageHeight - margin * 2;
    const scale = Math.min(availableW / imgW, availableH / imgH);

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
  const blob = new Blob([pdfBytes as any], { type: "application/pdf" });

  return {
    blob,
    filename: files.length === 1
      ? files[0].name.replace(/\.[^/.]+$/, ".pdf")
      : "images_combined.pdf",
    outputType: "pdf",
    processedAt: Date.now(),
  };
}

// ─── 9. REMOVE PAGES ─────────────────────────────────────────────────────────
export async function removePagesPdf(
  file: File,
  pagesToRemove: number[]
): Promise<ConversionResult> {
  const bytes = await file.arrayBuffer();
  const sourcePdf = await PDFDocument.load(bytes, { ignoreEncryption: true });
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
