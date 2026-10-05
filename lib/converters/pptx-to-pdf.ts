import type { ConversionResult } from "@/types";

/**
 * Converts a PowerPoint PPTX file into a clean, formatted multi-page PDF presentation.
 * Extracts slide text, bold/italic styles, bullet points, and embedded images from the PPTX package.
 */
export async function convertPptxToPdf(file: File): Promise<ConversionResult> {
  const JSZip = (await import("jszip")).default;
  const { jsPDF } = await import("jspdf");

  const zip = await JSZip.loadAsync(file);

  // Find slide files
  const slideFiles = Object.keys(zip.files)
    .filter((name) => name.startsWith("ppt/slides/slide") && name.endsWith(".xml"))
    .sort((a, b) => {
      const numA = parseInt(a.match(/slide(\d+)/)?.[1] || "0");
      const numB = parseInt(b.match(/slide(\d+)/)?.[1] || "0");
      return numA - numB;
    });

  // Presentation slide dimensions: 16:9 widescreen (720pt x 405pt)
  const slideWidth = 720;
  const slideHeight = 405;

  const pdf = new jsPDF({
    orientation: "landscape",
    unit: "pt",
    format: [slideWidth, slideHeight],
  });

  let isFirstSlide = true;

  for (let sIdx = 0; sIdx < slideFiles.length; sIdx++) {
    const slidePath = slideFiles[sIdx];
    const slideXml = await zip.files[slidePath].async("string");

    if (!isFirstSlide) {
      pdf.addPage([slideWidth, slideHeight], "landscape");
    }
    isFirstSlide = false;

    // Draw clean slide background
    pdf.setFillColor(250, 250, 252);
    pdf.rect(0, 0, slideWidth, slideHeight, "F");

    // Slide header bar
    pdf.setFillColor(240, 242, 245);
    pdf.rect(0, 0, slideWidth, 54, "F");

    // Slide number
    pdf.setFontSize(10);
    pdf.setTextColor(140, 140, 150);
    pdf.text(`Slide ${sIdx + 1} of ${slideFiles.length}`, slideWidth - 90, 32);

    // Look for relationships file to find embedded images
    const slideNumber = slidePath.match(/slide(\d+)\.xml/)?.[1] || `${sIdx + 1}`;
    const relsPath = `ppt/slides/_rels/slide${slideNumber}.xml.rels`;
    const imageMap: { [rId: string]: string } = {};

    if (zip.files[relsPath]) {
      const relsXml = await zip.files[relsPath].async("string");
      const relMatches = relsXml.match(/<Relationship[^>]+>/g) || [];
      for (const rel of relMatches) {
        const idMatch = rel.match(/Id="([^"]+)"/);
        const targetMatch = rel.match(/Target="([^"]+)"/);
        const typeMatch = rel.match(/Type="([^"]+)"/);
        if (idMatch && targetMatch && typeMatch && typeMatch[1].includes("image")) {
          let target = targetMatch[1].replace(/^\.\.\//, "ppt/");
          if (!target.startsWith("ppt/")) target = "ppt/" + target;
          imageMap[idMatch[1]] = target;
        }
      }
    }

    // Extract slide text paragraphs
    const paragraphs = slideXml.match(/<a:p>[\s\S]*?<\/a:p>/g) || [];
    let currentY = 85;
    let titleDrawn = false;

    for (const p of paragraphs) {
      const isBullet = /<a:buChar|<a:buAutoNum/i.test(p);
      const runMatches = p.match(/<a:r>[\s\S]*?<\/a:r>/g) || [];
      let paragraphText = "";
      let isBold = false;
      let fontSizePt = 14;

      if (runMatches.length > 0) {
        for (const r of runMatches) {
          const textMatch = r.match(/<a:t>([^<]*)<\/a:t>/);
          if (textMatch) {
            paragraphText += textMatch[1];
          }
          if (/<a:rPr[^>]*b="1"/i.test(r)) {
            isBold = true;
          }
          const szMatch = r.match(/sz="(\d+)"/);
          if (szMatch) {
            fontSizePt = Math.max(11, Math.round(parseInt(szMatch[1]) / 100));
          }
        }
      } else {
        const directTextMatches = p.match(/<a:t>([^<]*)<\/a:t>/g) || [];
        paragraphText = directTextMatches
          .map((m) => m.replace(/<\/?a:t>/g, ""))
          .join("");
      }

      paragraphText = paragraphText.trim();
      if (!paragraphText) continue;

      if (!titleDrawn && (fontSizePt >= 18 || paragraphText.length < 50)) {
        pdf.setFont("helvetica", "bold");
        pdf.setFontSize(Math.min(22, fontSizePt));
        pdf.setTextColor(30, 41, 59);
        pdf.text(paragraphText, 50, 36);
        titleDrawn = true;
      } else {
        const startX = isBullet ? 65 : 50;
        pdf.setFont("helvetica", isBold ? "bold" : "normal");
        pdf.setFontSize(Math.min(16, fontSizePt));
        pdf.setTextColor(51, 65, 85);

        if (isBullet) {
          pdf.setFont("helvetica", "bold");
          pdf.text("•", 50, currentY);
          pdf.setFont("helvetica", isBold ? "bold" : "normal");
        }

        const maxTextWidth = slideWidth - startX - 50;
        const lines = pdf.splitTextToSize(paragraphText, maxTextWidth);

        for (const line of lines) {
          if (currentY < slideHeight - 30) {
            pdf.text(line, startX, currentY);
            currentY += fontSizePt * 1.35;
          }
        }
        currentY += 8;
      }
    }

    // Extract and embed slide images
    const blipMatches = slideXml.match(/<a:blip[^>]+r:embed="([^"]+)"/g) || [];
    let imgCount = 0;
    for (const blip of blipMatches) {
      const rId = blip.match(/r:embed="([^"]+)"/)?.[1];
      if (rId && imageMap[rId] && zip.files[imageMap[rId]]) {
        try {
          const imgBuffer = await zip.files[imageMap[rId]].async("base64");
          const ext = imageMap[rId].endsWith(".png") ? "PNG" : "JPEG";
          const dataUrl = `data:image/${ext.toLowerCase()};base64,${imgBuffer}`;

          const imgWidth = 220;
          const imgHeight = 150;
          const imgX = slideWidth - imgWidth - 50 - imgCount * 20;
          const imgY = Math.max(70, currentY - 100);

          if (imgY + imgHeight < slideHeight - 20) {
            pdf.addImage(dataUrl, ext, imgX, imgY, imgWidth, imgHeight);
            imgCount++;
          }
        } catch (imgErr) {
          console.warn("Could not embed PPTX slide image:", imgErr);
        }
      }
    }
  }

  const blob = pdf.output("blob");

  return {
    blob,
    filename: file.name.replace(/\.[^/.]+$/, ".pdf"),
    outputType: "pdf",
    processedAt: Date.now(),
  };
}
