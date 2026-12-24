import type { ConversionResult } from "@/types";
import { canvasToBlob, openPdf, readLines, readPictures, renderPage, type PdfLine } from "@/lib/pdfjs";

const TWIPS = 20; // per point
const BULLET = /^[•\u25E6\u2023\u25AA\u25CF\u00B7\u2043]\s*|^[-*]\s+/;
const NUMBERED = /^(\d{1,3}|[a-zA-Z])[.)]\s+/;

/** Whether `line` carries on the paragraph that `prev` belongs to. */
function continues(prev: PdfLine, line: PdfLine, rightEdge: number): boolean {
  return (
    Math.abs(prev.size - line.size) < 0.6 &&
    prev.runs[0].bold === line.runs[0].bold &&
    line.y - prev.y < prev.size * 1.7 &&
    // A line that stops short of the margin ends its paragraph.
    (prev.rtl ? true : prev.right > rightEdge - prev.size * 6) &&
    (prev.rtl === line.rtl) &&
    !hasColumns(prev) && !hasColumns(line) &&
    !BULLET.test(line.text) && !NUMBERED.test(line.text)
  );
}

const gapBefore = (line: PdfLine, i: number) =>
  line.rtl ? 0 : line.runs[i].x - (line.runs[i - 1].x + line.runs[i - 1].width);
/** Wide gaps mean table-like columns. */
const hasColumns = (line: PdfLine) => line.runs.some((run, i) => i > 0 && gapBefore(line, i) > run.size * 1.8);

/**
 * Converts a PDF to an editable Word document. Each page keeps its own size;
 * text keeps its styling and order, and pictures stay where they were.
 */
export async function convertPdfToDocx(file: File): Promise<ConversionResult> {
  const { Document, Paragraph, TextRun, ImageRun, HeadingLevel, AlignmentType, PageOrientation, Packer } = await import("docx");
  const pdf = await openPdf(file);
  const pages: { width: number; height: number; lines: PdfLine[]; pictures: Awaited<ReturnType<typeof readPictures>> }[] = [];

  for (let n = 1; n <= pdf.numPages; n++) {
    const page = await pdf.getPage(n);
    const { width, height } = page.getViewport({ scale: 1 });
    const lines = await readLines(page);
    let pictures = await readPictures(page);
    if (!lines.length && !pictures.length) {
      // Nothing extractable (vector drawing): keep the page as a picture.
      const blob = await canvasToBlob(await renderPage(page, 2));
      pictures = [{ data: new Uint8Array(await blob.arrayBuffer()), x: 0, y: 0, width, height }];
    }
    pages.push({ width, height, lines, pictures });
  }

  // The most common size is body text; headings are judged against it.
  const usage = new Map<number, number>();
  for (const line of pages.flatMap((p) => p.lines)) {
    const size = Math.round(line.size);
    usage.set(size, (usage.get(size) ?? 0) + line.text.length);
  }
  const bodySize = [...usage].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 11;

  const sections = pages.map(({ width, height, lines, pictures }) => {
    const leftEdge = Math.min(...lines.map((l) => l.x), 72);
    const rightEdge = Math.max(...lines.map((l) => l.right), 0);
    const margin = Math.max(24, Math.min(leftEdge, 72));
    const usable = width - margin * 2;
    const blocks: { y: number; node: InstanceType<typeof Paragraph> }[] = [];

    const groups: PdfLine[][] = [];
    for (const line of lines) {
      const group = groups[groups.length - 1];
      if (group && continues(group[group.length - 1], line, rightEdge)) group.push(line);
      else groups.push([line]);
    }

    groups.forEach((group, index) => {
      const line = group[0];
      const bullet = BULLET.test(line.text);
      const ratio = line.size / bodySize;
      const isHeading = !bullet && group.length < 3 && line.text.length < 120 && ratio >= 1.15;
      const centered = !bullet && !hasColumns(line) && group.every((l) => Math.abs((l.x + l.right) / 2 - width / 2) < 12) && line.x > margin + 24;
      const tabStops: { type: "left"; position: number }[] = [];

      const children = group.flatMap((l, li) =>
        l.runs.map((run, i) => {
          let text = run.text;
          if (bullet && li === 0 && i === 0) text = text.replace(BULLET, "");
          if (i > 0 && gapBefore(l, i) > run.size * 1.8) {
            tabStops.push({ type: "left", position: Math.round((run.x - margin) * TWIPS) });
            text = "\t" + text;
          }
          if (li < group.length - 1 && i === l.runs.length - 1 && !/\s$/.test(text)) text += " ";
          return new TextRun({
            text,
            size: Math.max(2, Math.round(run.size * 2)),
            bold: run.bold,
            italics: run.italic,
            rightToLeft: run.rtl || undefined,
            color: isHeading ? "000000" : undefined,
          });
        })
      );

      const previous = groups[index - 1]?.at(-1);
      const gap = previous ? line.y - previous.y - line.size * 1.2 : 0;
      const indent = line.rtl || centered ? 0 : Math.max(0, line.x - margin);
      blocks.push({
        y: line.y,
        node: new Paragraph({
          children,
          bullet: bullet ? { level: 0 } : undefined,
          heading: isHeading ? (ratio >= 1.7 ? HeadingLevel.HEADING_1 : ratio >= 1.35 ? HeadingLevel.HEADING_2 : HeadingLevel.HEADING_3) : undefined,
          alignment: centered ? AlignmentType.CENTER : AlignmentType.START,
          bidirectional: line.rtl || undefined,
          indent: !bullet && indent > 6 ? { left: Math.round(indent * TWIPS) } : undefined,
          tabStops: tabStops.length ? tabStops : undefined,
          spacing: { before: Math.round(Math.min(Math.max(gap, 0), 48) * TWIPS), after: 0 },
        }),
      });
    });

    for (const picture of pictures) {
      const scale = Math.min(1, usable / picture.width, (height - margin * 2 - 10) / picture.height);
      blocks.push({
        y: picture.y + 1,
        node: new Paragraph({
          indent: picture.x > margin + 6 && scale === 1 ? { left: Math.round((picture.x - margin) * TWIPS) } : undefined,
          spacing: { before: 120, after: 120 },
          children: [
            new ImageRun({
              type: "png",
              data: picture.data,
              transformation: { width: (picture.width * scale * 96) / 72, height: (picture.height * scale * 96) / 72 },
            }),
          ],
        }),
      });
    }

    const landscape = width > height;
    return {
      properties: {
        page: {
          // docx swaps the two sides itself for landscape pages.
          size: {
            width: Math.round(Math.min(width, height) * TWIPS),
            height: Math.round(Math.max(width, height) * TWIPS),
            orientation: landscape ? PageOrientation.LANDSCAPE : PageOrientation.PORTRAIT,
          },
          margin: { top: margin * TWIPS, bottom: 24 * TWIPS, left: margin * TWIPS, right: margin * TWIPS },
        },
      },
      children: blocks.sort((a, b) => a.y - b.y).map((block) => block.node),
    };
  });

  return {
    blob: await Packer.toBlob(new Document({ sections })),
    filename: file.name.replace(/\.[^/.]+$/, ".docx"),
    outputType: "docx",
    processedAt: Date.now(),
  };
}
