import type { ConversionResult, OCRResult } from "@/types";
import { canvasToBlob, openPdf, readLines, renderPage } from "@/lib/pdfjs";

type Progress = (progress: number) => void;

const LOAD_TIMEOUT = 45_000;
const BACKUP_LOAD_TIMEOUT = 120_000;
const BACKUP_CDN = "https://unpkg.com";

/** Recognizes text in one or more page images with a single worker. */
async function recognize(images: Blob[], language: string, onProgress?: Progress): Promise<OCRResult & { pages: string[] }> {
  const { createWorker } = await import("tesseract.js");
  let current = 0;
  const load = (source: { workerPath?: string; corePath?: string; langPath?: string } = {}, timeout = LOAD_TIMEOUT) =>
    new Promise<Awaited<ReturnType<typeof createWorker>>>((resolve, reject) => {
      // Tesseract reports a failed download only to errorHandler and never notices
      // a stalled one, so both need handling here or the page would wait forever.
      const failed = () => reject(new Error("Could not download the OCR engine or language data. Check your internet connection and try again."));
      const timer = setTimeout(failed, timeout);
      createWorker(language, 1, {
        ...source,
        logger: (m) => {
          if (m.status === "recognizing text") onProgress?.((current + m.progress) / images.length);
        },
        errorHandler: failed,
      })
        .then(resolve, failed)
        .finally(() => clearTimeout(timer));
    });
  // The default CDN is unreachable or very slow on some networks, so try a second one.
  const worker = await load().catch(() =>
    load({
      workerPath: `${BACKUP_CDN}/tesseract.js@7.0.0/dist/worker.min.js`,
      corePath: `${BACKUP_CDN}/tesseract.js-core@7.0.0`,
      langPath: `${BACKUP_CDN}/@tesseract.js-data/${language}@1.0.0/4.0.0_best_int`,
    }, BACKUP_LOAD_TIMEOUT)
  );
  try {
    const texts: string[] = [];
    let confidence = 0;
    for (const image of images) {
      const { data } = await worker.recognize(image);
      texts.push(data.text.trim());
      confidence += data.confidence / images.length;
      current++;
    }
    return { text: texts.join("\n\n").trim(), pages: texts, confidence, language };
  } finally {
    await worker.terminate();
  }
}

function textResult(file: File, ocr: OCRResult): ConversionResult {
  if (!ocr.text) throw new Error("No readable text was found. Try a sharper scan or another OCR language.");
  return {
    blob: new Blob([ocr.text], { type: "text/plain;charset=utf-8" }),
    filename: file.name.replace(/\.[^/.]+$/, ".txt"),
    outputType: "txt",
    processedAt: Date.now(),
    ocrData: ocr,
  };
}

export async function convertImageToTextWithOCR(file: File, language = "eng", onProgress?: Progress): Promise<ConversionResult> {
  return textResult(file, await recognize([file], language, onProgress));
}

export async function convertImageToDocxWithOCR(file: File, language = "eng", onProgress?: Progress): Promise<ConversionResult> {
  const { Document, Paragraph, Packer } = await import("docx");
  const ocr = await recognize([file], language, onProgress);
  if (!ocr.text) throw new Error("No readable text was found in this image. Try PDF or PPTX to keep it as a picture.");
  return {
    blob: await Packer.toBlob(new Document({ sections: [{ children: ocr.text.split("\n").map((line) => new Paragraph(line)) }] })),
    filename: file.name.replace(/\.[^/.]+$/, ".docx"),
    outputType: "docx",
    processedAt: Date.now(),
    ocrData: ocr,
  };
}

/** Extracts a PDF's own text and only falls back to OCR for scanned pages. */
export async function convertPdfToTextWithOCR(file: File, language = "eng", onProgress?: Progress): Promise<ConversionResult> {
  const pdf = await openPdf(file);
  const pages: string[] = [];
  const scans: { index: number; image: Blob }[] = [];
  for (let n = 1; n <= pdf.numPages; n++) {
    const page = await pdf.getPage(n);
    const text = (await readLines(page)).map((line) => line.text).join("\n");
    pages.push(text);
    if (!text) scans.push({ index: n - 1, image: await canvasToBlob(await renderPage(page, 200 / 72)) });
  }

  let ocr: OCRResult | undefined;
  if (scans.length) {
    const result = await recognize(scans.map((scan) => scan.image), language, onProgress);
    scans.forEach((scan, i) => (pages[scan.index] = result.pages[i]));
    ocr = result;
  }
  const text = pages.length > 1
    ? pages.map((page, i) => `--- Page ${i + 1} ---\n\n${page}`).join("\n\n")
    : pages[0];
  if (!pages.some((page) => page.trim())) throw new Error("No readable text was found. Try a sharper scan or another OCR language.");
  const result = textResult(file, { text, confidence: ocr?.confidence ?? 100, language });
  return { ...result, ocrData: ocr && { ...ocr, text } };
}

export const SUPPORTED_OCR_LANGUAGES = [
  { code: "eng", name: "English" },
  { code: "fra", name: "French" },
  { code: "deu", name: "German" },
  { code: "spa", name: "Spanish" },
  { code: "ita", name: "Italian" },
  { code: "por", name: "Portuguese" },
  { code: "rus", name: "Russian" },
  { code: "jpn", name: "Japanese" },
  { code: "chi_sim", name: "Chinese (Simplified)" },
  { code: "chi_tra", name: "Chinese (Traditional)" },
  { code: "ara", name: "Arabic" },
  { code: "hin", name: "Hindi" },
];
