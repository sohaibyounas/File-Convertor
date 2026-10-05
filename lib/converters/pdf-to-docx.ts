import type { ConversionResult } from "@/types";

// Helper to initialize PDF Worker
async function initPdfWorker() {
  const pdfjs = await import("pdfjs-dist");
  if (!pdfjs.GlobalWorkerOptions.workerSrc) {
    pdfjs.GlobalWorkerOptions.workerSrc = `//unpkg.com/pdfjs-dist@${pdfjs.version}/build/pdf.worker.min.mjs`;
  }
  return pdfjs;
}

interface ParsedPdfLine {
  y: number;
  minX: number;
  maxX: number;
  avgFontSize: number;
  isHeading: boolean;
  headingLevel?: number;
  isBullet: boolean;
  bulletText?: string;
  isCentered: boolean;
  runs: Array<{
    text: string;
    fontSize: number;
    bold: boolean;
    italic: boolean;
    color?: string;
  }>;
}

/**
 * Converts a PDF file into a formatted Word DOCX document.
 * Retains headings, font sizes, bold, italic, bullet lists, alignments, and embedded images!
 */
export async function convertPdfToDocx(file: File): Promise<ConversionResult> {
  const {
    Document,
    Paragraph,
    TextRun,
    ImageRun,
    HeadingLevel,
    AlignmentType,
    PageBreak,
    Packer,
  } = await import("docx");
  const { getDocument } = await initPdfWorker();

  const arrayBuffer = await file.arrayBuffer();
  const loadingTask = getDocument({ data: arrayBuffer });
  const pdf = await loadingTask.promise;

  const docChildren: any[] = [];

  for (let pageNum = 1; pageNum <= pdf.numPages; pageNum++) {
    const page = await pdf.getPage(pageNum);
    const viewport = page.getViewport({ scale: 1 });
    const pageWidth = viewport.width;

    // 1. Extract and structure text content
    const textContent = await page.getTextContent();
    const lineTolerance = 5;
    const linesMap = new Map<number, any[]>();

    for (const item of textContent.items as any[]) {
      if (!item.str || item.str.trim() === "") continue;
      const y = item.transform[5];
      const matchedY = Array.from(linesMap.keys()).find(
        (key) => Math.abs(key - y) < lineTolerance
      );

      if (matchedY === undefined) {
        linesMap.set(y, [item]);
      } else {
        linesMap.get(matchedY)!.push(item);
      }
    }

    // Sort lines top-to-bottom
    const sortedY = Array.from(linesMap.keys()).sort((a, b) => b - a);
    const parsedLines: ParsedPdfLine[] = [];

    for (const y of sortedY) {
      const lineItems = linesMap
        .get(y)!
        .sort((a: any, b: any) => a.transform[4] - b.transform[4]);

      const runs: ParsedPdfLine["runs"] = [];
      let minX = Infinity;
      let maxX = -Infinity;
      let totalFontSize = 0;
      let fullLineText = "";

      for (const item of lineItems) {
        const x = item.transform[4];
        const rawFontSize = Math.hypot(item.transform[0], item.transform[1]) || 12;
        const fontSize = Math.round(rawFontSize);
        const itemWidth = item.width || item.str.length * (fontSize * 0.5);

        if (x < minX) minX = x;
        if (x + itemWidth > maxX) maxX = x + itemWidth;
        totalFontSize += fontSize;
        fullLineText += (fullLineText ? " " : "") + item.str;

        const fontName = (item.fontName || "").toLowerCase();
        const bold = /bold|black|heavy|700|semibold/i.test(fontName);
        const italic = /italic|oblique/i.test(fontName);

        runs.push({
          text: item.str,
          fontSize,
          bold,
          italic,
        });
      }

      const avgFontSize = Math.round(totalFontSize / (lineItems.length || 1));
      const trimmedText = fullLineText.trim();

      // Detect bullet points
      const bulletRegex = /^([•\-\*\u2022\u25E6\u2023\u25AA\u25CF]|(\d+[\.\)]))\s+(.*)$/;
      const bulletMatch = trimmedText.match(bulletRegex);
      const isBullet = !!bulletMatch;
      const bulletText = bulletMatch ? bulletMatch[3] : undefined;

      // Detect headings
      const isHeading = avgFontSize >= 15 && trimmedText.length < 120;
      let headingLevel: number | undefined;
      if (avgFontSize >= 20) headingLevel = 1;
      else if (avgFontSize >= 16) headingLevel = 2;
      else if (avgFontSize >= 14 && isHeading) headingLevel = 3;

      // Detect center alignment
      const lineWidth = maxX - minX;
      const lineCenter = minX + lineWidth / 2;
      const pageCenter = pageWidth / 2;
      const isCentered =
        Math.abs(lineCenter - pageCenter) < 40 &&
        lineWidth < pageWidth * 0.75 &&
        !isBullet;

      parsedLines.push({
        y,
        minX,
        maxX,
        avgFontSize,
        isHeading,
        headingLevel,
        isBullet,
        bulletText,
        isCentered,
        runs,
      });
    }

    // 2. Extract images from page operator list
    const pageImages: Uint8Array[] = [];
    try {
      const ops = await page.getOperatorList();
      const pdfjs = await import("pdfjs-dist");
      const imageOpCodes = [
        pdfjs.OPS.paintImageXObject,
        pdfjs.OPS.paintInlineImageXObject,
      ];

      for (let i = 0; i < ops.fnArray.length; i++) {
        const fn = ops.fnArray[i];
        if (imageOpCodes.includes(fn)) {
          const imgName = ops.argsArray[i][0];
          try {
            const imgObj = await page.objs.get(imgName);
            if (imgObj && imgObj.data && imgObj.width && imgObj.height) {
              const canvas = document.createElement("canvas");
              canvas.width = imgObj.width;
              canvas.height = imgObj.height;
              const ctx = canvas.getContext("2d");
              if (ctx) {
                const imgData = ctx.createImageData(imgObj.width, imgObj.height);
                // Copy image RGBA / RGB data
                if (imgObj.data.length === imgObj.width * imgObj.height * 4) {
                  imgData.data.set(imgObj.data);
                } else if (imgObj.data.length === imgObj.width * imgObj.height * 3) {
                  let srcIdx = 0;
                  let destIdx = 0;
                  while (srcIdx < imgObj.data.length) {
                    imgData.data[destIdx] = imgObj.data[srcIdx];
                    imgData.data[destIdx + 1] = imgObj.data[srcIdx + 1];
                    imgData.data[destIdx + 2] = imgObj.data[srcIdx + 2];
                    imgData.data[destIdx + 3] = 255;
                    srcIdx += 3;
                    destIdx += 4;
                  }
                }
                ctx.putImageData(imgData, 0, 0);
                const blob = await new Promise<Blob | null>((resolve) =>
                  canvas.toBlob(resolve, "image/png")
                );
                if (blob) {
                  const buffer = await blob.arrayBuffer();
                  pageImages.push(new Uint8Array(buffer));
                }
              }
            }
          } catch (imgErr) {
            // Ignore individual image extraction failures
          }
        }
      }
    } catch (opsErr) {
      console.warn("Could not extract image operators for page:", pageNum, opsErr);
    }

    // If PDF page has NO text (scanned PDF page), render page as image so content is preserved
    if (parsedLines.length === 0) {
      try {
        const canvas = document.createElement("canvas");
        const scale = 1.5;
        const pageViewport = page.getViewport({ scale });
        canvas.width = pageViewport.width;
        canvas.height = pageViewport.height;
        const ctx = canvas.getContext("2d");
        if (ctx) {
          await page.render({ canvasContext: ctx as any, viewport: pageViewport, canvas: canvas as any } as any).promise;
          const blob = await new Promise<Blob | null>((resolve) =>
            canvas.toBlob(resolve, "image/jpeg", 0.9)
          );
          if (blob) {
            const buffer = await blob.arrayBuffer();
            pageImages.push(new Uint8Array(buffer));
          }
        }
      } catch (renderErr) {
        console.warn("Failed rendering scanned PDF page:", renderErr);
      }
    }

    // 3. Build DOCX paragraphs for this page
    for (const line of parsedLines) {
      const textRunChildren: any[] = [];

      if (line.isBullet && line.bulletText) {
        // Bullet item: format title if bold, plus body text
        const firstRun = line.runs[0];
        textRunChildren.push(
          new TextRun({
            text: line.bulletText,
            size: line.avgFontSize * 2,
            bold: firstRun?.bold ?? false,
            italics: firstRun?.italic ?? false,
          })
        );

        docChildren.push(
          new Paragraph({
            bullet: { level: 0 },
            children: textRunChildren,
            spacing: { before: 60, after: 80, line: 280 },
          })
        );
      } else {
        for (const run of line.runs) {
          textRunChildren.push(
            new TextRun({
              text: run.text + " ",
              size: run.fontSize * 2,
              bold: run.bold,
              italics: run.italic,
            })
          );
        }

        let heading: any = undefined;
        if (line.headingLevel === 1) heading = HeadingLevel.HEADING_1;
        else if (line.headingLevel === 2) heading = HeadingLevel.HEADING_2;
        else if (line.headingLevel === 3) heading = HeadingLevel.HEADING_3;

        const alignment = line.isCentered
          ? AlignmentType.CENTER
          : AlignmentType.START;

        docChildren.push(
          new Paragraph({
            children: textRunChildren,
            heading,
            alignment,
            spacing: {
              before: line.isHeading ? 180 : 40,
              after: line.isHeading ? 100 : 80,
              line: 280,
            },
          })
        );
      }
    }

    // 4. Append extracted page images
    for (const imgBytes of pageImages) {
      docChildren.push(
        new Paragraph({
          children: [
            new ImageRun({
              data: imgBytes,
              transformation: {
                width: 500,
                height: 320,
              },
              type: "png",
            }),
          ],
          alignment: AlignmentType.CENTER,
          spacing: { before: 180, after: 180 },
        })
      );
    }

    // 5. Add page break between pages
    if (pageNum < pdf.numPages) {
      docChildren.push(
        new Paragraph({
          children: [new PageBreak()],
        })
      );
    }
  }

  const doc = new Document({
    sections: [
      {
        properties: {
          page: {
            margin: {
              top: 1440, // 1 inch in dxa
              right: 1440,
              bottom: 1440,
              left: 1440,
            },
          },
        },
        children: docChildren,
      },
    ],
  });

  const blob = await Packer.toBlob(doc);

  return {
    blob,
    filename: file.name.replace(/\.[^/.]+$/, ".docx"),
    outputType: "docx",
    processedAt: Date.now(),
  };
}
