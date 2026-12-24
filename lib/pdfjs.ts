type PdfJs = typeof import("pdfjs-dist");

async function loadPdfJs(): Promise<PdfJs> {
  const pdfjs = await import("pdfjs-dist");
  if (!pdfjs.GlobalWorkerOptions.workerSrc) {
    pdfjs.GlobalWorkerOptions.workerSrc = new URL("pdfjs-dist/build/pdf.worker.min.mjs", import.meta.url).toString();
  }
  return pdfjs;
}

/** Opens a PDF for reading, with the font data needed for CJK and non-embedded fonts. */
export async function openPdf(file: Blob) {
  const pdfjs = await loadPdfJs();
  const assets = `https://unpkg.com/pdfjs-dist@${pdfjs.version}`;
  try {
    return await pdfjs.getDocument({
      data: new Uint8Array(await file.arrayBuffer()),
      cMapUrl: `${assets}/cmaps/`,
      cMapPacked: true,
      standardFontDataUrl: `${assets}/standard_fonts/`,
      wasmUrl: `${assets}/wasm/`,
    }).promise;
  } catch (error: any) {
    if (error?.name === "PasswordException") throw new Error("This PDF is password protected. Unlock it first, then try again.");
    throw new Error("This PDF could not be opened. It may be damaged.");
  }
}

export type PdfDoc = Awaited<ReturnType<typeof openPdf>>;
export type PdfPage = Awaited<ReturnType<PdfDoc["getPage"]>>;

export async function renderPage(page: PdfPage, scale: number, withText = true): Promise<HTMLCanvasElement> {
  const viewport = page.getViewport({ scale });
  const canvas = document.createElement("canvas");
  canvas.width = Math.ceil(viewport.width);
  canvas.height = Math.ceil(viewport.height);
  const ctx = canvas.getContext("2d")!;
  if (!withText) {
    ctx.fillText = () => undefined;
    ctx.strokeText = () => undefined;
  }
  await page.render({ canvas, canvasContext: ctx, viewport }).promise;
  return canvas;
}

export function canvasToBlob(canvas: HTMLCanvasElement, type = "image/png", quality?: number): Promise<Blob> {
  return new Promise((resolve, reject) =>
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("The page is too large to draw in this browser"))), type, quality)
  );
}

export interface PdfRun {
  text: string;
  x: number;
  /** Baseline, measured from the top of the page as displayed. */
  y: number;
  width: number;
  size: number;
  bold: boolean;
  italic: boolean;
  rtl: boolean;
  /** Not written left to right on the page as displayed. */
  angled: boolean;
}

export interface PdfLine {
  runs: PdfRun[];
  text: string;
  x: number;
  right: number;
  y: number;
  size: number;
  rtl: boolean;
}

/** Text lines of a page in reading order, in points from the top left corner. */
export async function readLines(page: PdfPage): Promise<PdfLine[]> {
  // Real font names (needed for bold/italic) only exist once the page is parsed.
  await page.getOperatorList();
  const [a, b, c, d, e, f] = page.getViewport({ scale: 1 }).transform;
  const { items } = await page.getTextContent();
  const fonts = new Map<string, { name?: string; bold?: boolean; black?: boolean; italic?: boolean } | null>();
  for (const item of items) {
    if (!("str" in item) || fonts.has(item.fontName)) continue;
    // Fonts arrive slightly after the page is parsed; never wait on a broken one.
    fonts.set(item.fontName, await Promise.race([
      new Promise<any>((resolve) => page.commonObjs.get(item.fontName, resolve)),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), 3000)),
    ]));
  }
  const runs: PdfRun[] = [];
  for (const item of items) {
    if (!("str" in item) || !item.str.trim()) continue;
    const m = item.transform;
    const font = fonts.get(item.fontName);
    const fontName = font?.name ?? "";
    runs.push({
      text: item.str,
      x: a * m[4] + c * m[5] + e,
      y: b * m[4] + d * m[5] + f,
      width: item.width,
      size: Math.hypot(m[2], m[3]) || item.height || 12,
      bold: !!(font?.bold || font?.black) || /bold|black|heavy|semibold|demi/i.test(fontName),
      italic: !!font?.italic || /italic|oblique/i.test(fontName),
      rtl: item.dir === "rtl",
      angled: Math.abs(b * m[0] + d * m[1]) > 0.1 * Math.abs(a * m[0] + c * m[1]) || a * m[0] + c * m[1] < 0,
    });
  }

  const rows: PdfRun[][] = [];
  for (const run of runs.sort((p, q) => p.y - q.y)) {
    const row = rows[rows.length - 1];
    if (row && Math.abs(row[0].y - run.y) < Math.max(2, run.size * 0.35)) row.push(run);
    else rows.push([run]);
  }

  return rows.map((row) => {
    const rtl = row.filter((r) => r.rtl).length > row.length / 2;
    row.sort((p, q) => (rtl ? q.x - p.x : p.x - q.x));
    row.forEach((run, i) => {
      const prev = row[i - 1];
      if (!prev) return;
      const gap = rtl ? prev.x - (run.x + run.width) : run.x - (prev.x + prev.width);
      if (gap > run.size * 0.12 && !/\s$/.test(prev.text) && !/^\s/.test(run.text)) prev.text += " ";
    });
    return {
      runs: row,
      text: row.map((r) => r.text).join("").trim(),
      x: Math.min(...row.map((r) => r.x)),
      right: Math.max(...row.map((r) => r.x + r.width)),
      y: row[0].y,
      size: Math.max(...row.map((r) => r.size)),
      rtl,
    };
  });
}

export interface PdfPicture {
  data: Uint8Array;
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Pictures placed on a page, with their displayed position and size. */
export async function readPictures(page: PdfPage): Promise<PdfPicture[]> {
  const { OPS, Util } = await loadPdfJs();
  const { fnArray, argsArray } = await page.getOperatorList();
  const pictures: PdfPicture[] = [];
  const stack: number[][] = [];
  let matrix: number[] = [...page.getViewport({ scale: 1 }).transform];

  for (let i = 0; i < fnArray.length; i++) {
    const fn = fnArray[i];
    const args = argsArray[i];
    if (fn === OPS.save) stack.push(matrix);
    else if (fn === OPS.restore) matrix = stack.pop() ?? matrix;
    else if (fn === OPS.transform) matrix = Util.transform(matrix, args as any);
    else if (fn === OPS.paintFormXObjectBegin) {
      stack.push(matrix);
      if (args[0]) matrix = Util.transform(matrix, args[0]);
    } else if (fn === OPS.paintFormXObjectEnd) matrix = stack.pop() ?? matrix;
    else if (fn === OPS.paintImageXObject || fn === OPS.paintInlineImageXObject) {
      const image: any = fn === OPS.paintInlineImageXObject
        ? args[0]
        : await new Promise((resolve) => (args[0].startsWith("g_") ? page.commonObjs : page.objs).get(args[0], resolve));
      const canvas = image && drawImageObject(image);
      if (!canvas) continue;
      const xs = [matrix[4], matrix[4] + matrix[0], matrix[4] + matrix[2], matrix[4] + matrix[0] + matrix[2]];
      const ys = [matrix[5], matrix[5] + matrix[1], matrix[5] + matrix[3], matrix[5] + matrix[1] + matrix[3]];
      const [x, y] = [Math.min(...xs), Math.min(...ys)];
      const [width, height] = [Math.max(...xs) - x, Math.max(...ys) - y];
      if (width < 4 || height < 4) continue;
      pictures.push({ data: new Uint8Array(await (await canvasToBlob(canvas)).arrayBuffer()), x, y, width, height });
    }
  }
  return pictures;
}

function drawImageObject(image: any): HTMLCanvasElement | null {
  const { width, height, bitmap, data } = image;
  if (!width || !height) return null;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d")!;
  if (bitmap) {
    ctx.drawImage(bitmap, 0, 0);
    return canvas;
  }
  if (!data) return null;
  const pixels = ctx.createImageData(width, height);
  const channels = data.length / (width * height);
  if (channels === 4) pixels.data.set(data);
  else if (channels === 3) {
    for (let s = 0, t = 0; s < data.length; s += 3, t += 4) {
      pixels.data[t] = data[s];
      pixels.data[t + 1] = data[s + 1];
      pixels.data[t + 2] = data[s + 2];
      pixels.data[t + 3] = 255;
    }
  } else return null;
  ctx.putImageData(pixels, 0, 0);
  return canvas;
}
