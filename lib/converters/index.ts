import { PDFDocument, rgb, StandardFonts } from "pdf-lib";
import type { ConversionResult } from "@/types";

// Helper to initialize PDF Worker
async function initPdfWorker() {
  const pdfjs = await import("pdfjs-dist");
  if (!pdfjs.GlobalWorkerOptions.workerSrc) {
    pdfjs.GlobalWorkerOptions.workerSrc = `//unpkg.com/pdfjs-dist@${pdfjs.version}/build/pdf.worker.min.mjs`;
  }
  return pdfjs;
}

// Helper: extract lines from PDF page preserving line breaks using Y-coordinates
async function extractLinesFromPdfPage(page: any): Promise<string[]> {
  const textContent = await page.getTextContent();
  const tolerance = 5;
  const linesMap = new Map<number, any[]>();

  for (const item of textContent.items as any[]) {
    if (!item.str) continue;
    const y = item.transform[5];
    const matchedY = Array.from(linesMap.keys()).find(
      (key) => Math.abs(key - y) < tolerance
    );

    if (matchedY === undefined) {
      linesMap.set(y, [item]);
    } else {
      linesMap.get(matchedY)!.push(item);
    }
  }

  // Sort top-to-bottom (higher Y = higher on page)
  const sortedY = Array.from(linesMap.keys()).sort((a, b) => b - a);
  const lines: string[] = [];

  for (const y of sortedY) {
    const lineItems = linesMap
      .get(y)!
      .sort((a: any, b: any) => a.transform[4] - b.transform[4]);

    let lineText = "";
    let lastX: number | null = null;
    let lastWidth: number | null = null;

    for (const item of lineItems) {
      if (lastX !== null && lastWidth !== null) {
        const expectedNextX = lastX + lastWidth;
        const gap = item.transform[4] - expectedNextX;
        if (gap > 5 && !lineText.endsWith(" ")) {
          lineText += " ";
        }
      }
      lineText += item.str;
      lastX = item.transform[4];
      lastWidth = item.width || item.str.length * 5;
    }

    const cleanText = lineText.trim();
    if (cleanText) {
      lines.push(cleanText);
    }
  }

  return lines;
}

// Helper: draw wrapped text lines onto a PDF page
function drawTextOnPdf(
  text: string,
  pdfDoc: any,
  font: any,
  fontSize: number,
  margin: number,
  lineHeight: number
) {
  let page = pdfDoc.addPage();
  const { width, height } = page.getSize();
  let y = height - margin;

  const lines = text.split("\n");
  for (const line of lines) {
    // Empty line = paragraph break
    if (!line.trim()) {
      y -= lineHeight;
      if (y < margin + lineHeight) {
        page = pdfDoc.addPage();
        y = height - margin;
      }
      continue;
    }

    const words = line.split(" ");
    let currentLine = "";

    for (const word of words) {
      const testLine = currentLine + word + " ";
      const textWidth = font.widthOfTextAtSize(testLine, fontSize);

      if (textWidth > width - 2 * margin && currentLine !== "") {
        page.drawText(currentLine.trim(), {
          x: margin,
          y,
          size: fontSize,
          font,
          color: rgb(0, 0, 0),
        });
        y -= lineHeight;
        currentLine = word + " ";

        if (y < margin + lineHeight) {
          page = pdfDoc.addPage();
          y = height - margin;
        }
      } else {
        currentLine = testLine;
      }
    }

    if (currentLine.trim()) {
      page.drawText(currentLine.trim(), {
        x: margin,
        y,
        size: fontSize,
        font,
        color: rgb(0, 0, 0),
      });
      y -= lineHeight;
    }
  }
}

// ─── DOCX → PDF ──────────────────────────────────────────────────────────────
export async function convertDocxToPdf(file: File): Promise<ConversionResult> {
  const mammoth = await import("mammoth");
  const arrayBuffer = await file.arrayBuffer();

  // Use convertToHtml so we can detect paragraphs and headings
  const htmlResult = await mammoth.convertToHtml({ arrayBuffer });
  const html = htmlResult.value;

  // Parse HTML to extract structured text
  const parser = new DOMParser();
  const doc = parser.parseFromString(html, "text/html");
  const elements = doc.body.children;

  const pdfDoc = await PDFDocument.create();
  const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const margin = 50;

  let page = pdfDoc.addPage();
  const { width, height } = page.getSize();
  let y = height - margin;

  for (let i = 0; i < elements.length; i++) {
    const el = elements[i];
    const tag = el.tagName.toLowerCase();
    const text = el.textContent?.trim() || "";
    if (!text) continue;

    // Determine font size and style based on tag
    let fontSize = 12;
    let font = fontRegular;
    let extraSpacing = 0;

    if (tag === "h1") {
      fontSize = 20;
      font = fontBold;
      extraSpacing = 8;
    } else if (tag === "h2") {
      fontSize = 16;
      font = fontBold;
      extraSpacing = 6;
    } else if (tag === "h3") {
      fontSize = 14;
      font = fontBold;
      extraSpacing = 4;
    }

    const lineHeight = fontSize * 1.4;

    // Add extra spacing before headings
    if (extraSpacing > 0) {
      y -= extraSpacing;
    }

    // Word-wrap and draw
    const words = text.split(" ");
    let currentLine = "";

    for (const word of words) {
      const testLine = currentLine + word + " ";
      const textWidth = font.widthOfTextAtSize(testLine, fontSize);

      if (textWidth > width - 2 * margin && currentLine !== "") {
        if (y < margin + lineHeight) {
          page = pdfDoc.addPage();
          y = height - margin;
        }
        page.drawText(currentLine.trim(), {
          x: margin,
          y,
          size: fontSize,
          font,
          color: rgb(0, 0, 0),
        });
        y -= lineHeight;
        currentLine = word + " ";
      } else {
        currentLine = testLine;
      }
    }

    if (currentLine.trim()) {
      if (y < margin + lineHeight) {
        page = pdfDoc.addPage();
        y = height - margin;
      }
      page.drawText(currentLine.trim(), {
        x: margin,
        y,
        size: fontSize,
        font,
        color: rgb(0, 0, 0),
      });
      y -= lineHeight;
    }

    // Add paragraph spacing
    y -= fontSize * 0.4;
  }

  const pdfBytes = await pdfDoc.save();
  const blob = new Blob([pdfBytes as any], { type: "application/pdf" });

  return {
    blob,
    filename: file.name.replace(/\.[^/.]+$/, ".pdf"),
    outputType: "pdf",
    processedAt: Date.now(),
  };
}

// ─── PDF → DOCX ──────────────────────────────────────────────────────────────
export async function convertPdfToDocx(file: File): Promise<ConversionResult> {
  const { Document, Paragraph, TextRun, Packer, PageBreak } = await import("docx");
  const { getDocument } = await initPdfWorker();

  const arrayBuffer = await file.arrayBuffer();
  const loadingTask = getDocument({ data: arrayBuffer });
  const pdf = await loadingTask.promise;

  const paragraphs: any[] = [];

  for (let i = 1; i <= pdf.numPages; i++) {
    const page = await pdf.getPage(i);
    const lines = await extractLinesFromPdfPage(page);

    for (const line of lines) {
      paragraphs.push(
        new Paragraph({
          children: [new TextRun({ text: line, size: 24 })],
          spacing: { after: 120 },
        })
      );
    }

    // Page break between pages
    if (i < pdf.numPages) {
      paragraphs.push(
        new Paragraph({
          children: [new PageBreak()],
        })
      );
    }
  }

  const doc = new Document({
    sections: [
      {
        properties: {},
        children: paragraphs,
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

// ─── PPTX → DOCX ────────────────────────────────────────────────────────────
export async function convertPptxToDocx(file: File): Promise<ConversionResult> {
  const { Document, Paragraph, TextRun, Packer, HeadingLevel } = await import("docx");
  const JSZip = (await import("jszip")).default;

  const zip = await JSZip.loadAsync(file);
  const slideFiles = Object.keys(zip.files)
    .filter(
      (name) =>
        name.startsWith("ppt/slides/slide") && name.endsWith(".xml")
    )
    .sort((a, b) => {
      const numA = parseInt(a.match(/slide(\d+)/)?.[1] || "0");
      const numB = parseInt(b.match(/slide(\d+)/)?.[1] || "0");
      return numA - numB;
    });

  const paragraphs: any[] = [];

  for (let i = 0; i < slideFiles.length; i++) {
    const slideContent = await zip.files[slideFiles[i]].async("string");

    // Extract text preserving paragraph structure
    const paragraphMatches = slideContent.match(/<a:p>[\s\S]*?<\/a:p>/g) || [];
    const slideTexts: string[] = [];

    for (const pMatch of paragraphMatches) {
      const textMatches = pMatch.match(/<a:t>([^<]*)<\/a:t>/g) || [];
      const paraText = textMatches
        .map((m) => m.replace(/<\/?a:t>/g, ""))
        .join("");
      if (paraText.trim()) {
        slideTexts.push(paraText.trim());
      }
    }

    if (slideTexts.length > 0) {
      // Slide heading
      paragraphs.push(
        new Paragraph({
          text: `Slide ${i + 1}`,
          heading: HeadingLevel.HEADING_1,
          spacing: { before: 240, after: 120 },
        })
      );

      // Each text block as its own paragraph
      for (const text of slideTexts) {
        paragraphs.push(
          new Paragraph({
            children: [new TextRun(text)],
            spacing: { after: 120 },
          })
        );
      }

      // Add spacing between slides
      paragraphs.push(new Paragraph({ children: [] }));
    }
  }

  const doc = new Document({
    sections: [{ properties: {}, children: paragraphs }],
  });

  const blob = await Packer.toBlob(doc);

  return {
    blob,
    filename: file.name.replace(/\.[^/.]+$/, ".docx"),
    outputType: "docx",
    processedAt: Date.now(),
  };
}

// ─── DOCX → PPTX ────────────────────────────────────────────────────────────
export async function convertDocxToPptx(file: File): Promise<ConversionResult> {
  const PptxGenJS = (await import("pptxgenjs")).default;
  const mammoth = await import("mammoth");

  const arrayBuffer = await file.arrayBuffer();
  const result = await mammoth.extractRawText({ arrayBuffer });
  const text = result.value;

  const pptx = new PptxGenJS();

  // Split text into slides by double newline (paragraphs)
  const sections = text.split("\n\n").filter((s) => s.trim());

  if (sections.length === 0 && text.trim()) {
    sections.push(text);
  }

  sections.forEach((section, index) => {
    const slide = pptx.addSlide();

    // Add title
    slide.addText(`Slide ${index + 1}`, {
      x: 0.5,
      y: 0.3,
      w: "90%",
      h: 0.6,
      fontSize: 22,
      bold: true,
      color: "333333",
      fontFace: "Arial",
    });

    // Add content with line breaks preserved
    const lines = section.split("\n").filter((l) => l.trim());
    const formattedText = lines.map((line) => ({
      text: line + "\n",
      options: { fontSize: 13, color: "555555", fontFace: "Arial" as const },
    }));

    slide.addText(formattedText, {
      x: 0.5,
      y: 1.2,
      w: "90%",
      h: 4.2,
      valign: "top",
    });
  });

  const blob = (await pptx.write({ outputType: "blob" })) as Blob;

  return {
    blob,
    filename: file.name.replace(/\.[^/.]+$/, ".pptx"),
    outputType: "pptx",
    processedAt: Date.now(),
  };
}

// ─── Image → PDF ─────────────────────────────────────────────────────────────
export async function convertImageToPdf(file: File): Promise<ConversionResult> {
  const pdfDoc = await PDFDocument.create();

  const imageBytes = await file.arrayBuffer();
  let image;

  if (file.type === "image/png") {
    image = await pdfDoc.embedPng(imageBytes);
  } else {
    image = await pdfDoc.embedJpg(imageBytes);
  }

  const page = pdfDoc.addPage();
  const { width, height } = page.getSize();

  // Scale image to fit page with margins
  const imgWidth = image.width;
  const imgHeight = image.height;
  const scale = Math.min(width / imgWidth, height / imgHeight) * 0.9;

  const scaledWidth = imgWidth * scale;
  const scaledHeight = imgHeight * scale;

  page.drawImage(image, {
    x: (width - scaledWidth) / 2,
    y: (height - scaledHeight) / 2,
    width: scaledWidth,
    height: scaledHeight,
  });

  const pdfBytes = await pdfDoc.save();
  const blob = new Blob([pdfBytes as any], { type: "application/pdf" });

  return {
    blob,
    filename: file.name.replace(/\.[^/.]+$/, ".pdf"),
    outputType: "pdf",
    processedAt: Date.now(),
  };
}

// ─── PDF → TXT ───────────────────────────────────────────────────────────────
export async function convertPdfToTxt(file: File): Promise<ConversionResult> {
  const { getDocument } = await initPdfWorker();

  const arrayBuffer = await file.arrayBuffer();
  const loadingTask = getDocument({ data: arrayBuffer });
  const pdf = await loadingTask.promise;

  let text = "";

  for (let i = 1; i <= pdf.numPages; i++) {
    const page = await pdf.getPage(i);
    const lines = await extractLinesFromPdfPage(page);

    if (pdf.numPages > 1) {
      text += `--- Page ${i} ---\n\n`;
    }
    text += lines.join("\n") + "\n\n";
  }

  const blob = new Blob([text.trim()], { type: "text/plain" });

  return {
    blob,
    filename: file.name.replace(/\.[^/.]+$/, ".txt"),
    outputType: "txt",
    processedAt: Date.now(),
  };
}

// ─── PDF → PPTX ─────────────────────────────────────────────────────────────
export async function convertPdfToPptx(file: File): Promise<ConversionResult> {
  const { getDocument } = await initPdfWorker();
  const PptxGenJS = (await import("pptxgenjs")).default;

  const arrayBuffer = await file.arrayBuffer();
  const loadingTask = getDocument({ data: arrayBuffer });
  const pdf = await loadingTask.promise;

  const pptx = new PptxGenJS();

  for (let i = 1; i <= pdf.numPages; i++) {
    const page = await pdf.getPage(i);
    const lines = await extractLinesFromPdfPage(page);

    const slide = pptx.addSlide();

    // Add page number title
    slide.addText(`Page ${i}`, {
      x: 0.5,
      y: 0.3,
      w: "90%",
      h: 0.5,
      fontSize: 18,
      bold: true,
      color: "333333",
      fontFace: "Arial",
    });

    // Add content preserving line breaks
    if (lines.length > 0) {
      const formattedText = lines.map((line) => ({
        text: line + "\n",
        options: { fontSize: 12, color: "555555", fontFace: "Arial" as const },
      }));

      slide.addText(formattedText, {
        x: 0.5,
        y: 1.0,
        w: "90%",
        h: 4.5,
        valign: "top",
      });
    }
  }

  const blob = (await pptx.write({ outputType: "blob" })) as Blob;

  return {
    blob,
    filename: file.name.replace(/\.[^/.]+$/, ".pptx"),
    outputType: "pptx",
    processedAt: Date.now(),
  };
}

// ─── DOCX → TXT ─────────────────────────────────────────────────────────────
export async function convertDocxToTxt(file: File): Promise<ConversionResult> {
  const mammoth = await import("mammoth");
  const arrayBuffer = await file.arrayBuffer();
  const result = await mammoth.extractRawText({ arrayBuffer });

  const blob = new Blob([result.value], { type: "text/plain" });

  return {
    blob,
    filename: file.name.replace(/\.[^/.]+$/, ".txt"),
    outputType: "txt",
    processedAt: Date.now(),
  };
}

// ─── PPTX → TXT ─────────────────────────────────────────────────────────────
export async function convertPptxToTxt(file: File): Promise<ConversionResult> {
  const JSZip = (await import("jszip")).default;
  const zip = await JSZip.loadAsync(file);
  const slideFiles = Object.keys(zip.files)
    .filter(
      (name) =>
        name.startsWith("ppt/slides/slide") && name.endsWith(".xml")
    )
    .sort((a, b) => {
      const numA = parseInt(a.match(/slide(\d+)/)?.[1] || "0");
      const numB = parseInt(b.match(/slide(\d+)/)?.[1] || "0");
      return numA - numB;
    });

  let fullText = "";

  for (let i = 0; i < slideFiles.length; i++) {
    const slideContent = await zip.files[slideFiles[i]].async("string");

    // Extract text preserving paragraph breaks
    const paragraphMatches = slideContent.match(/<a:p>[\s\S]*?<\/a:p>/g) || [];
    const slideLines: string[] = [];

    for (const pMatch of paragraphMatches) {
      const textMatches = pMatch.match(/<a:t>([^<]*)<\/a:t>/g) || [];
      const paraText = textMatches
        .map((m) => m.replace(/<\/?a:t>/g, ""))
        .join("");
      if (paraText.trim()) {
        slideLines.push(paraText.trim());
      }
    }

    if (slideLines.length > 0) {
      fullText += `Slide ${i + 1}:\n${slideLines.join("\n")}\n\n`;
    }
  }

  const blob = new Blob([fullText.trim()], { type: "text/plain" });

  return {
    blob,
    filename: file.name.replace(/\.[^/.]+$/, ".txt"),
    outputType: "txt",
    processedAt: Date.now(),
  };
}

// ─── TXT → PDF ───────────────────────────────────────────────────────────────
export async function convertTxtToPdf(file: File): Promise<ConversionResult> {
  const text = await file.text();
  const pdfDoc = await PDFDocument.create();
  const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const fontSize = 12;
  const margin = 50;
  const lineHeight = fontSize * 1.4;

  drawTextOnPdf(text, pdfDoc, font, fontSize, margin, lineHeight);

  const pdfBytes = await pdfDoc.save();
  const blob = new Blob([pdfBytes as any], { type: "application/pdf" });

  return {
    blob,
    filename: file.name.replace(/\.[^/.]+$/, ".pdf"),
    outputType: "pdf",
    processedAt: Date.now(),
  };
}

// ─── TXT → DOCX ─────────────────────────────────────────────────────────────
export async function convertTxtToDocx(file: File): Promise<ConversionResult> {
  const { Document, Paragraph, TextRun, Packer } = await import("docx");
  const text = await file.text();

  const paragraphs = text.split("\n").map(
    (line) =>
      new Paragraph({
        children: [new TextRun({ text: line, size: 24 })],
        spacing: { after: 120 },
      })
  );

  const doc = new Document({
    sections: [
      {
        properties: {},
        children: paragraphs,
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

// ─── TXT → PPTX ─────────────────────────────────────────────────────────────
export async function convertTxtToPptx(file: File): Promise<ConversionResult> {
  const PptxGenJS = (await import("pptxgenjs")).default;
  const text = await file.text();
  const pptx = new PptxGenJS();

  // Split by double newline to create new slides
  const sections = text.split("\n\n").filter((s) => s.trim());

  if (sections.length === 0 && text.trim()) {
    sections.push(text);
  }

  sections.forEach((section, index) => {
    const slide = pptx.addSlide();
    slide.addText(`Slide ${index + 1}`, {
      x: 0.5,
      y: 0.3,
      w: "90%",
      h: 0.5,
      fontSize: 18,
      bold: true,
      color: "333333",
      fontFace: "Arial",
    });

    // Preserve line breaks within section
    const lines = section.split("\n").filter((l) => l.trim());
    const formattedText = lines.map((line) => ({
      text: line + "\n",
      options: { fontSize: 12, color: "555555", fontFace: "Arial" as const },
    }));

    slide.addText(formattedText, {
      x: 0.5,
      y: 1.0,
      w: "90%",
      h: 4.5,
      valign: "top",
    });
  });

  const blob = (await pptx.write({ outputType: "blob" })) as Blob;

  return {
    blob,
    filename: file.name.replace(/\.[^/.]+$/, ".pptx"),
    outputType: "pptx",
    processedAt: Date.now(),
  };
}
