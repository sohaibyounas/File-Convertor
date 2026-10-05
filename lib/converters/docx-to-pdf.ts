import type { ConversionResult } from "@/types";

/**
 * Converts a Word DOCX file into a high-fidelity PDF.
 * - Primary engine: `docx-preview` renders the exact document layout, fonts, alignments,
 *   styles, tables, headers, footers, bullets, and embedded images onto DOM elements.
 *   `html2canvas` and `jspdf` then capture each page into a crisp PDF.
 * - Secondary fallback: `mammoth` with full base64 image extraction and rich HTML styling
 *   container rasterized via `html2canvas` and `jspdf`.
 */
export async function convertDocxToPdf(file: File): Promise<ConversionResult> {
  const arrayBuffer = await file.arrayBuffer();

  // Try high-fidelity rendering via docx-preview first
  try {
    const { renderAsync } = await import("docx-preview");
    const html2canvas = (await import("html2canvas")).default;
    const { jsPDF } = await import("jspdf");

    if (typeof window !== "undefined" && typeof document !== "undefined") {
      const container = document.createElement("div");
      container.style.position = "fixed";
      container.style.left = "-99999px";
      container.style.top = "0";
      container.style.width = "850px";
      container.style.opacity = "0";
      container.style.pointerEvents = "none";
      container.style.zIndex = "-9999";
      container.style.backgroundColor = "#ffffff";
      document.body.appendChild(container);

      try {
        await renderAsync(arrayBuffer, container, undefined, {
          className: "docx-page",
          inWrapper: true,
          ignoreWidth: false,
          ignoreHeight: false,
          ignoreFonts: false,
          breakPages: true,
          useBase64URL: true,
          renderHeaders: true,
          renderFooters: true,
          renderFootnotes: true,
          renderEndnotes: true,
        });

        // Allow any images and fonts inside the preview to complete layout
        await new Promise((resolve) => setTimeout(resolve, 350));

        // Find rendered page sections
        const pageSections = container.querySelectorAll<HTMLElement>("section.docx-page, .docx-wrapper > section");
        const pagesToRender: HTMLElement[] =
          pageSections.length > 0 ? Array.from(pageSections) : [container];

        let pdfDoc: any = null;

        for (let i = 0; i < pagesToRender.length; i++) {
          const pageEl = pagesToRender[i];
          const canvas = await html2canvas(pageEl, {
            scale: 2, // 2x high resolution for sharp text and crisp images
            useCORS: true,
            allowTaint: true,
            logging: false,
            backgroundColor: "#ffffff",
            windowWidth: 1000,
          });

          const imgData = canvas.toDataURL("image/jpeg", 0.95);
          const pdfWidth = 595.28; // Standard A4 width in pt
          const pdfHeight = (canvas.height * pdfWidth) / canvas.width;
          const orientation = pdfWidth > pdfHeight ? "landscape" : "portrait";

          if (!pdfDoc) {
            pdfDoc = new jsPDF({
              orientation,
              unit: "pt",
              format: [pdfWidth, pdfHeight],
            });
            pdfDoc.addImage(imgData, "JPEG", 0, 0, pdfWidth, pdfHeight, undefined, "FAST");
          } else {
            pdfDoc.addPage([pdfWidth, pdfHeight], orientation);
            pdfDoc.addImage(imgData, "JPEG", 0, 0, pdfWidth, pdfHeight, undefined, "FAST");
          }
        }

        if (pdfDoc) {
          const pdfBlob = pdfDoc.output("blob");
          return {
            blob: pdfBlob,
            filename: file.name.replace(/\.[^/.]+$/, ".pdf"),
            outputType: "pdf",
            processedAt: Date.now(),
          };
        }
      } finally {
        if (container.parentNode) {
          document.body.removeChild(container);
        }
      }
    }
  } catch (error) {
    console.warn("docx-preview rendering failed, falling back to rich Mammoth extractor:", error);
  }

  // Fallback engine: Mammoth with base64 image extraction and styled HTML container
  return await convertDocxToPdfWithMammoth(arrayBuffer, file.name);
}

/**
 * Fallback converter using Mammoth with embedded image preservation and rich styling
 */
async function convertDocxToPdfWithMammoth(
  arrayBuffer: ArrayBuffer,
  fileName: string
): Promise<ConversionResult> {
  const mammoth = await import("mammoth");
  const html2canvas = (await import("html2canvas")).default;
  const { jsPDF } = await import("jspdf");

  // Enable full image extraction so images are retained as base64 data URIs
  const options = {
    convertImage: mammoth.images.imgElement((image: any) => {
      return image.read("base64").then((imageBuffer: string) => {
        return {
          src: `data:${image.contentType};base64,${imageBuffer}`,
        };
      });
    }),
  };

  const htmlResult = await mammoth.convertToHtml({ arrayBuffer }, options);
  const htmlContent = htmlResult.value;

  const container = document.createElement("div");
  container.style.position = "fixed";
  container.style.left = "-99999px";
  container.style.top = "0";
  container.style.width = "794px"; // A4 width at 96 DPI
  container.style.minHeight = "1123px";
  container.style.padding = "48px 56px";
  container.style.backgroundColor = "#ffffff";
  container.style.color = "#1f2937";
  container.style.fontFamily = "Calibri, 'Segoe UI', Arial, sans-serif";
  container.style.fontSize = "14px";
  container.style.lineHeight = "1.6";
  container.style.boxSizing = "border-box";
  container.style.zIndex = "-9999";

  container.innerHTML = `
    <style>
      .docx-fallback-doc h1 { font-size: 22px; font-weight: bold; margin: 18px 0 10px; color: #111827; }
      .docx-fallback-doc h2 { font-size: 18px; font-weight: bold; margin: 16px 0 8px; color: #1f2937; }
      .docx-fallback-doc h3 { font-size: 15px; font-weight: bold; margin: 12px 0 6px; color: #374151; }
      .docx-fallback-doc p { margin: 0 0 10px; }
      .docx-fallback-doc strong, .docx-fallback-doc b { font-weight: 700; color: #111827; }
      .docx-fallback-doc em, .docx-fallback-doc i { font-style: italic; }
      .docx-fallback-doc u { text-decoration: underline; }
      .docx-fallback-doc ul { list-style-type: disc !important; margin: 0 0 12px 28px !important; padding: 0 !important; }
      .docx-fallback-doc ol { list-style-type: decimal !important; margin: 0 0 12px 28px !important; padding: 0 !important; }
      .docx-fallback-doc li { margin-bottom: 6px !important; line-height: 1.5 !important; }
      .docx-fallback-doc table { border-collapse: collapse; width: 100%; margin: 16px 0; }
      .docx-fallback-doc th, .docx-fallback-doc td { border: 1px solid #d1d5db; padding: 8px 12px; }
      .docx-fallback-doc img { max-width: 100%; height: auto; display: block; margin: 16px auto; border-radius: 4px; box-shadow: 0 1px 3px rgba(0,0,0,0.1); }
    </style>
    <div class="docx-fallback-doc">${htmlContent}</div>
  `;

  document.body.appendChild(container);

  try {
    // Wait for all images in the HTML to load
    const images = Array.from(container.querySelectorAll("img"));
    await Promise.all(
      images.map(
        (img) =>
          new Promise((resolve) => {
            if (img.complete) resolve(null);
            else {
              img.onload = () => resolve(null);
              img.onerror = () => resolve(null);
            }
          })
      )
    );

    const canvas = await html2canvas(container, {
      scale: 2,
      useCORS: true,
      allowTaint: true,
      logging: false,
      backgroundColor: "#ffffff",
      windowWidth: 850,
    });

    const imgData = canvas.toDataURL("image/jpeg", 0.95);
    const pdf = new jsPDF({
      orientation: "portrait",
      unit: "pt",
      format: "a4",
    });

    const pageWidth = 595.28;
    const pageHeight = 841.89;
    const totalImgHeight = (canvas.height * pageWidth) / canvas.width;

    let heightLeft = totalImgHeight;
    let position = 0;

    pdf.addImage(imgData, "JPEG", 0, position, pageWidth, totalImgHeight, undefined, "FAST");
    heightLeft -= pageHeight;

    while (heightLeft > 0) {
      position -= pageHeight;
      pdf.addPage("a4", "portrait");
      pdf.addImage(imgData, "JPEG", 0, position, pageWidth, totalImgHeight, undefined, "FAST");
      heightLeft -= pageHeight;
    }

    return {
      blob: pdf.output("blob"),
      filename: fileName.replace(/\.[^/.]+$/, ".pdf"),
      outputType: "pdf",
      processedAt: Date.now(),
    };
  } finally {
    if (container.parentNode) {
      document.body.removeChild(container);
    }
  }
}
