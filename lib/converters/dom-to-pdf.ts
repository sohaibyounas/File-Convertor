import { canvasToBlob } from "@/lib/pdfjs";

/**
 * Lays content out in a separate frame. The site's own CSS must not reach it:
 * Tailwind's reset shifts text baselines in html2canvas and restyles documents.
 */
export async function withFrame<T>(width: number, use: (doc: Document) => Promise<T>): Promise<T> {
  const frame = document.createElement("iframe");
  frame.style.cssText = `position:fixed;left:-20000px;top:0;width:${width}px;height:1200px;border:0;`;
  document.body.appendChild(frame);
  try {
    const doc = frame.contentDocument!;
    doc.open();
    doc.write('<!DOCTYPE html><html><head><meta charset="utf-8"><style>body{margin:0;background:#fff;color:#000}</style></head><body></body></html>');
    doc.close();
    return await use(doc);
  } finally {
    frame.remove();
  }
}

export interface Sheet {
  element: HTMLElement;
  /** Paper height in CSS pixels. */
  height: number;
  /** White space kept at the top and bottom when content runs onto more pages. */
  marginTop?: number;
  marginBottom?: number;
}

/**
 * html2canvas measures text baselines with an image it adds to our page, where
 * Tailwind makes images `display: block`. That pushes all text down, so undo it.
 */
async function withCorrectBaselines<T>(run: () => Promise<T>): Promise<T> {
  const style = document.createElement("style");
  style.textContent = "body > div > img { display: inline !important; }";
  document.head.append(style);
  try {
    return await run();
  } finally {
    style.remove();
  }
}

/**
 * Draws each element on its own sheet, continuing on further pages when it is
 * taller. Pages are pictures (so every language looks right) with invisible
 * Latin text on top that can be searched and copied.
 */
export async function elementsToPdf(sheets: Sheet[]): Promise<Blob> {
  const { default: html2canvas } = await import("html2canvas");
  const { PDFDocument, StandardFonts } = await import("pdf-lib");
  const pt = 72 / 96;
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);

  for (const { element, height, marginTop = 0, marginBottom = 0 } of sheets) {
    const doc = element.ownerDocument;
    await Promise.all(Array.from(element.querySelectorAll("img"), (img) => img.decode().catch(() => undefined)));
    await doc.fonts?.ready;

    const box = element.getBoundingClientRect();
    const { words, breaks } = measure(element, box);
    const fits = box.height <= height + 2;
    const end = fits ? box.height : box.height - marginBottom;

    for (let top = 0; top < end; ) {
      // The first page shows the element's own top margin; later ones add it back.
      const offset = top ? marginTop : 0;
      const limit = top + height - offset - marginBottom;
      let bottom = end;
      if (!fits && end > limit) bottom = breaks.filter((y) => y > top + height * 0.4 && y <= limit).pop() ?? limit;

      const canvas = await withCorrectBaselines(() =>
        html2canvas(element, {
          scale: 2, logging: false, backgroundColor: "#ffffff",
          x: 0, y: top, width: box.width, height: bottom - top,
          windowWidth: doc.documentElement.clientWidth,
        })
      );
      const jpg = await canvasToBlob(canvas, "image/jpeg", 0.93);
      const image = await pdf.embedJpg(await jpg.arrayBuffer());
      const page = pdf.addPage([box.width * pt, height * pt]);
      const start = (height - offset) * pt; // PDF coordinates grow upwards
      page.drawImage(image, { x: 0, y: start - (bottom - top) * pt, width: box.width * pt, height: (bottom - top) * pt });

      for (const word of words) {
        if (word.y < top - 1 || word.y >= bottom - 1) continue;
        page.drawText(word.text, {
          x: word.x * pt,
          y: start - (word.y - top + word.height * 0.78) * pt,
          size: Math.max(1, (10 * word.width * pt) / font.widthOfTextAtSize(word.text, 10)),
          font,
          opacity: 0,
        });
      }
      top = bottom;
    }
  }
  return new Blob([(await pdf.save()) as BlobPart], { type: "application/pdf" });
}

function measure(element: HTMLElement, box: DOMRect) {
  const doc = element.ownerDocument;
  const words: { text: string; x: number; y: number; width: number; height: number }[] = [];
  const breaks = new Set<number>();
  element.querySelectorAll("tr,img,p,li,h1,h2,h3,h4").forEach((el) => breaks.add(Math.floor(el.getBoundingClientRect().top - box.top)));

  const range = doc.createRange();
  const walker = doc.createTreeWalker(element, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const node = walker.currentNode as Text;
    if (!node.data.trim() || node.parentElement?.closest("style")) continue;
    // A page may end above any text line that is not inside a table row.
    if (!node.parentElement?.closest("tr")) {
      range.selectNodeContents(node);
      for (const rect of range.getClientRects()) breaks.add(Math.floor(rect.top - box.top));
    }
    for (const match of node.data.matchAll(/[\x21-\x7e\xa1-\xff]+/g)) {
      range.setStart(node, match.index);
      range.setEnd(node, match.index + match[0].length);
      const rect = range.getClientRects()[0];
      if (rect?.width) words.push({ text: match[0], x: rect.left - box.left, y: rect.top - box.top, width: rect.width, height: rect.height });
    }
  }
  return { words, breaks: [...breaks].sort((a, b) => a - b) };
}
