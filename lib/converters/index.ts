import type { ConversionResult } from "@/types";
import { elementsToPdf, withFrame } from "./dom-to-pdf";
import { readSlideTexts } from "./pptx-reader";
import { convertImagesToPdf, normalizeImage } from "./pdf-tools";

export { convertDocxToPdf } from "./docx-to-pdf";
export { convertPdfToDocx } from "./pdf-to-docx";
export { convertPptxToPdf } from "./pptx-to-pdf";
export { convertPdfToPptx } from "./pdf-to-pptx";
export {
  mergePdfs,
  splitPdf,
  rotatePdf,
  watermarkPdf,
  addPageNumbersPdf,
  compressPdf,
  protectPdf,
  convertPdfToImages,
  convertImagesToPdf,
  removePagesPdf,
} from "./pdf-tools";

const MIME = { txt: "text/plain;charset=utf-8" } as const;

function result(file: File, blob: Blob, outputType: ConversionResult["outputType"]): ConversionResult {
  return {
    blob,
    filename: file.name.replace(/\.[^/.]+$/, `.${outputType}`),
    outputType,
    processedAt: Date.now(),
  };
}

/** Reads text that may be UTF-8, UTF-16 or an older Windows encoding. */
async function readText(file: File): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let text: string;
  if (bytes[0] === 0xff && bytes[1] === 0xfe) text = new TextDecoder("utf-16le").decode(bytes);
  else if (bytes[0] === 0xfe && bytes[1] === 0xff) text = new TextDecoder("utf-16be").decode(bytes);
  else {
    try {
      text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    } catch {
      text = new TextDecoder("windows-1252").decode(bytes);
    }
  }
  return text.replace(/\r\n?/g, "\n");
}

const RTL = /[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufefc]/;
/** Right-to-left when the first letter is Arabic, Urdu, Hebrew... */
const isRtl = (text: string) => RTL.test(text.match(/\p{L}/u)?.[0] ?? "");

// ─── Slides ─────────────────────────────────────────────────────────────────
interface SlideBlock {
  text: string;
  bullet?: boolean;
}
interface SlideContent {
  title: string;
  blocks: SlideBlock[];
  images: string[];
}

const LINES_PER_SLIDE = 12;
const CHARS_PER_LINE = 85;

/** Builds a deck, continuing on another slide when the text would not fit. */
async function buildDeck(slides: SlideContent[]): Promise<Blob> {
  const PptxGenJS = (await import("pptxgenjs")).default;
  const pptx = new PptxGenJS();
  pptx.layout = "LAYOUT_16x9"; // 10 x 5.625 inches

  const add = (title: string, blocks: SlideBlock[]) => {
    const slide = pptx.addSlide();
    if (title) {
      slide.addText(title, {
        x: 0.5, y: 0.3, w: 9, h: 0.8, fontSize: title.length > 60 ? 20 : 28, bold: true, color: "1F2937",
        fontFace: "Arial", valign: "middle", rtlMode: isRtl(title), align: isRtl(title) ? "right" : "left",
      });
    }
    if (blocks.length) {
      slide.addText(
        blocks.map((block) => ({
          text: block.text,
          options: { bullet: block.bullet, breakLine: true, rtlMode: isRtl(block.text), align: isRtl(block.text) ? "right" as const : "left" as const },
        })),
        { x: 0.5, y: title ? 1.25 : 0.4, w: 9, h: title ? 4.1 : 4.9, fontSize: 16, color: "374151", fontFace: "Arial", valign: "top", fit: "shrink", paraSpaceAfter: 6 }
      );
    }
    return slide;
  };

  for (const { title, blocks, images } of slides) {
    const pages: SlideBlock[][] = [[]];
    let used = 0;
    for (const block of blocks.flatMap(splitLong)) {
      const lines = Math.ceil(block.text.length / CHARS_PER_LINE);
      if (used + lines > LINES_PER_SLIDE && used > 0) {
        pages.push([]);
        used = 0;
      }
      pages[pages.length - 1].push(block);
      used += lines;
    }
    pages.forEach((page, i) => {
      if (page.length || title) add(i ? `${title}${title ? " (continued)" : ""}` : title, page);
    });
    for (const data of images) {
      const size = await imageSize(data);
      const scale = Math.min(9 / size.width, 4.6 / size.height);
      const [w, h] = [size.width * scale, size.height * scale];
      pptx.addSlide().addImage({ data, x: (10 - w) / 2, y: (5.625 - h) / 2, w, h });
    }
  }
  return (await pptx.write({ outputType: "blob" })) as Blob;
}

/** Breaks a very long paragraph at sentence ends so it can span slides. */
function splitLong(block: SlideBlock): SlideBlock[] {
  const max = LINES_PER_SLIDE * CHARS_PER_LINE;
  if (block.text.length <= max) return [block];
  const parts: SlideBlock[] = [];
  let rest = block.text;
  while (rest.length > max) {
    const slice = rest.slice(0, max);
    const cut = Math.max(slice.lastIndexOf(". ") + 1, slice.lastIndexOf("۔") + 1) || slice.lastIndexOf(" ");
    const at = cut > max / 3 ? cut : max;
    parts.push({ ...block, text: rest.slice(0, at).trim() });
    rest = rest.slice(at).trim();
  }
  if (rest) parts.push({ ...block, text: rest });
  return parts;
}

async function imageSize(src: string) {
  const img = new Image();
  img.src = src;
  await img.decode();
  return { width: img.naturalWidth, height: img.naturalHeight };
}

// ─── PPTX → DOCX ────────────────────────────────────────────────────────────
export async function convertPptxToDocx(file: File): Promise<ConversionResult> {
  const { Document, Paragraph, TextRun, Packer, HeadingLevel } = await import("docx");
  const slides = await readSlideTexts(file);
  if (!slides.some((s) => s.length)) throw new Error("No text was found in this presentation");

  const children = slides.flatMap((texts, i) => [
    new Paragraph({ text: `Slide ${i + 1}`, heading: HeadingLevel.HEADING_1, spacing: { before: 240, after: 120 } }),
    ...texts.map((text) => new Paragraph({
      children: text.split("\n").map((line, n) => new TextRun({ text: line, break: n ? 1 : 0, rightToLeft: isRtl(text) || undefined })),
      bidirectional: isRtl(text) || undefined,
      spacing: { after: 120 },
    })),
  ]);
  return result(file, await Packer.toBlob(new Document({ sections: [{ children }] })), "docx");
}

// ─── DOCX → PPTX ────────────────────────────────────────────────────────────
/** Every heading starts a slide; paragraphs, bullets, table rows and pictures follow it. */
export async function convertDocxToPptx(file: File): Promise<ConversionResult> {
  const mammoth = await import("mammoth");
  const { value } = await mammoth.convertToHtml({ arrayBuffer: await file.arrayBuffer() });
  const body = new DOMParser().parseFromString(value, "text/html").body;

  const slides: SlideContent[] = [];
  const current = () => slides[slides.length - 1] ?? (slides.push({ title: "", blocks: [], images: [] }), slides[0]);
  const push = (text: string | null, bullet = false) => {
    const clean = text?.replace(/\s+/g, " ").trim();
    if (clean) current().blocks.push({ text: clean, bullet });
  };
  const visitList = (list: Element) => {
    for (const li of Array.from(list.children)) {
      const own = Array.from(li.childNodes).filter((n) => !/^(UL|OL)$/.test(n.nodeName)).map((n) => n.textContent).join("");
      push(own, true);
      Array.from(li.children).filter((c) => /^(UL|OL)$/.test(c.tagName)).forEach(visitList);
    }
  };
  for (const el of Array.from(body.children)) {
    if (/^H[1-6]$/.test(el.tagName)) slides.push({ title: el.textContent!.trim(), blocks: [], images: [] });
    else if (/^(UL|OL)$/.test(el.tagName)) visitList(el);
    else if (el.tagName === "TABLE") {
      el.querySelectorAll("tr").forEach((tr) => push(Array.from(tr.children, (td) => td.textContent!.trim()).join("  |  ")));
    } else push(el.textContent);
    el.querySelectorAll("img").forEach((img) => {
      if (/^data:image\/(png|jpe?g|gif|bmp|webp)/.test(img.src)) current().images.push(img.src);
    });
  }
  if (!slides.length) throw new Error("This Word document is empty");
  return result(file, await buildDeck(slides), "pptx");
}

// ─── Image → PDF / PPTX ─────────────────────────────────────────────────────
export const convertImageToPdf = (file: File): Promise<ConversionResult> => convertImagesToPdf([file]);

export async function convertImageToPptx(file: File): Promise<ConversionResult> {
  const { blob } = await normalizeImage(file);
  const data = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
  return result(file, await buildDeck([{ title: "", blocks: [], images: [data] }]), "pptx");
}

// ─── To plain text ──────────────────────────────────────────────────────────
export async function convertDocxToTxt(file: File): Promise<ConversionResult> {
  const mammoth = await import("mammoth");
  const { value } = await mammoth.extractRawText({ arrayBuffer: await file.arrayBuffer() });
  return result(file, new Blob([value.replace(/\n{3,}/g, "\n\n").trim()], { type: MIME.txt }), "txt");
}

export async function convertPptxToTxt(file: File): Promise<ConversionResult> {
  const slides = await readSlideTexts(file);
  const text = slides.map((lines, i) => `Slide ${i + 1}:\n${lines.join("\n")}`).join("\n\n");
  return result(file, new Blob([text], { type: MIME.txt }), "txt");
}

// ─── From plain text ────────────────────────────────────────────────────────
export async function convertTxtToPdf(file: File): Promise<ConversionResult> {
  const text = await readText(file);
  // A4 at 96 dpi. The browser lays out the text, so every language works.
  const [width, height, margin] = [794, 1123, 64];
  const blob = await withFrame(width, async (doc) => {
    const body = doc.createElement("div");
    body.style.cssText = `width:${width}px;box-sizing:border-box;padding:${margin}px;font:15px/1.5 "Segoe UI",Arial,"Noto Sans",sans-serif;color:#111;tab-size:4`;
    for (const line of text.split("\n")) {
      const p = doc.createElement("p");
      p.dir = "auto";
      p.style.cssText = "margin:0;white-space:pre-wrap;overflow-wrap:break-word;min-height:1.5em";
      p.textContent = line;
      body.append(p);
    }
    doc.body.append(body);
    return elementsToPdf([{ element: body, height, marginTop: margin, marginBottom: margin }]);
  });
  return result(file, blob, "pdf");
}

export async function convertTxtToDocx(file: File): Promise<ConversionResult> {
  const { Document, Paragraph, TextRun, Packer } = await import("docx");
  const children = (await readText(file)).split("\n").map((line) => {
    const rtl = isRtl(line) || undefined;
    return new Paragraph({ children: [new TextRun({ text: line, size: 24, rightToLeft: rtl })], bidirectional: rtl, spacing: { after: 60 } });
  });
  return result(file, await Packer.toBlob(new Document({ sections: [{ children }] })), "docx");
}

/** Blank lines separate slides; a short first line becomes the title. */
export async function convertTxtToPptx(file: File): Promise<ConversionResult> {
  const sections = (await readText(file)).split(/\n\s*\n/).map((s) => s.split("\n").map((l) => l.trim()).filter(Boolean)).filter((s) => s.length);
  if (!sections.length) throw new Error("This text file is empty");
  const slides = sections.map((lines) => {
    const titled = lines[0].length <= 70;
    return { title: titled ? lines[0] : "", blocks: (titled ? lines.slice(1) : lines).map((text) => ({ text })), images: [] };
  });
  return result(file, await buildDeck(slides), "pptx");
}
