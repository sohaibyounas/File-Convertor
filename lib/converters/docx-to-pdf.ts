import type { ConversionResult } from "@/types";
import { elementsToPdf, withFrame } from "./dom-to-pdf";

/** Converts Word DOCX to PDF, keeping page sizes, styles, tables, headers and pictures. */
export async function convertDocxToPdf(file: File): Promise<ConversionResult> {
  const { renderAsync } = await import("docx-preview");

  const blob = await withFrame(1700, async (doc) => {
    try {
      await renderAsync(await file.arrayBuffer(), doc.body, doc.head, {
        className: "docx",
        inWrapper: false,
        breakPages: true,
        // Word stores where its own pages ended; following that keeps the same pagination.
        ignoreLastRenderedPageBreak: false,
        useBase64URL: true,
        renderAltChunks: false,
      });
    } catch {
      throw new Error("This Word file could not be opened. Only .docx files are supported (not .doc).");
    }
    const pages = Array.from(doc.querySelectorAll<HTMLElement>("section.docx"));
    if (!pages.length) throw new Error("This Word document is empty");
    for (const page of pages) page.style.margin = "0";
    return elementsToPdf(
      pages.map((element) => {
        // A section is at least one sheet tall and grows when text overflows.
        const style = doc.defaultView!.getComputedStyle(element);
        return {
          element,
          height: parseFloat(style.minHeight) || 1123,
          marginTop: parseFloat(style.paddingTop) || 0,
          marginBottom: parseFloat(style.paddingBottom) || 0,
        };
      })
    );
  });

  return {
    blob,
    filename: file.name.replace(/\.[^/.]+$/, ".pdf"),
    outputType: "pdf",
    processedAt: Date.now(),
  };
}
