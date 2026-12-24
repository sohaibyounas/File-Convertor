import type { ConversionResult } from "@/types";
import { openPdf, readLines, renderPage, type PdfLine } from "@/lib/pdfjs";

const SCALE = 2;

/**
 * Finds a line's colour by comparing the page with and without its text.
 * Null means the text is not separately visible (drawn as shapes, or hidden).
 */
function textColor(line: PdfLine, full: CanvasRenderingContext2D, bare: CanvasRenderingContext2D): string | null {
  const x = Math.max(0, Math.floor(line.x * SCALE));
  const y = Math.max(0, Math.floor((line.y - line.size * 0.75) * SCALE));
  const w = Math.max(1, Math.ceil(Math.min(line.right - line.x, line.size * 12) * SCALE));
  const h = Math.max(1, Math.ceil(line.size * 0.75 * SCALE));
  const a = full.getImageData(x, y, w, h).data;
  const b = bare.getImageData(x, y, w, h).data;
  let best = 0;
  let color: string | null = null;
  for (let i = 0; i < a.length; i += 4) {
    const difference = Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]);
    if (difference > best) {
      best = difference;
      color = [a[i], a[i + 1], a[i + 2]].map((c) => c.toString(16).padStart(2, "0")).join("").toUpperCase();
    }
  }
  return best > 30 ? color : null;
}

/**
 * Converts a PDF into an editable presentation: each page becomes a slide with
 * its graphics as the background and its text in real text boxes on top.
 */
export async function convertPdfToPptx(file: File): Promise<ConversionResult> {
  const PptxGenJS = (await import("pptxgenjs")).default;
  const pdf = await openPdf(file);
  const pptx = new PptxGenJS();

  // PowerPoint has one slide size, so use the first page's and fit the others in.
  const first = (await pdf.getPage(1)).getViewport({ scale: 1 });
  const slideW = first.width / 72;
  const slideH = first.height / 72;
  pptx.defineLayout({ name: "PDF", width: slideW, height: slideH });
  pptx.layout = "PDF";

  for (let i = 1; i <= pdf.numPages; i++) {
    const page = await pdf.getPage(i);
    const view = page.getViewport({ scale: 1 });
    const lines = await readLines(page);
    const slide = pptx.addSlide();
    const fit = Math.min(slideW / view.width, slideH / view.height); // inches per point
    const left = (slideW - view.width * fit) / 2;
    const top = (slideH - view.height * fit) / 2;

    // Text at an angle cannot become a plain text box, so those pages stay a picture.
    const editable = lines.length > 0 && !lines.some((line) => line.runs.some((run) => run.angled));
    const full = await renderPage(page, SCALE);
    const background = editable ? await renderPage(page, SCALE, false) : full;
    slide.addImage({ data: background.toDataURL("image/png"), x: left, y: top, w: view.width * fit, h: view.height * fit });

    for (const line of editable ? lines : []) {
      const color = textColor(line, full.getContext("2d")!, background.getContext("2d")!);
      if (!color) continue;
      const size = line.size * fit * 72;
      slide.addText(
        line.runs.map((run) => ({
          text: run.text,
          options: { bold: run.bold, italic: run.italic, fontSize: Math.max(1, Math.round(run.size * fit * 72 * 10) / 10) },
        })),
        {
          x: left + line.x * fit,
          y: top + (line.y - line.size * 0.95) * fit,
          w: Math.max(0.2, (line.right - line.x) * fit * 1.08 + size / 72),
          h: line.size * 1.25 * fit,
          margin: 0,
          fontFace: "Arial",
          color,
          valign: "middle",
          align: line.rtl ? "right" : "left",
          rtlMode: line.rtl,
          wrap: false,
        }
      );
    }
  }

  return {
    blob: (await pptx.write({ outputType: "blob" })) as Blob,
    filename: file.name.replace(/\.[^/.]+$/, ".pptx"),
    outputType: "pptx",
    processedAt: Date.now(),
  };
}
