import { useStore } from "@/lib/store";
import { toast } from "@/components/ui/toast";
import type { ConversionOptions, ConversionResult, UploadedFile } from "@/types";
import * as convert from "@/lib/converters";
import {
  convertImageToTextWithOCR,
  convertImageToDocxWithOCR,
  convertPdfToTextWithOCR,
} from "@/lib/ocr/tesseract-worker";
import { getFileExtension } from "@/lib/utils";

type Converter = (file: File, language: string, onProgress: (p: number) => void) => Promise<ConversionResult>;

const fromImage: Record<string, Converter> = {
  pdf: convert.convertImageToPdf,
  pptx: convert.convertImageToPptx,
  docx: convertImageToDocxWithOCR,
  txt: convertImageToTextWithOCR,
};

const CONVERTERS: Record<string, Record<string, Converter>> = {
  jpg: fromImage,
  jpeg: fromImage,
  png: fromImage,
  pdf: { docx: convert.convertPdfToDocx, pptx: convert.convertPdfToPptx, txt: convertPdfToTextWithOCR },
  docx: { pdf: convert.convertDocxToPdf, pptx: convert.convertDocxToPptx, txt: convert.convertDocxToTxt },
  pptx: { pdf: convert.convertPptxToPdf, docx: convert.convertPptxToDocx, txt: convert.convertPptxToTxt },
  txt: { pdf: convert.convertTxtToPdf, docx: convert.convertTxtToDocx, pptx: convert.convertTxtToPptx },
};

export function useConversion() {
  const { files, updateFileStatus, setConversionResult, setError, setProcessing } = useStore();

  const convertFile = async (fileData: UploadedFile, options: ConversionOptions): Promise<ConversionResult> => {
    const source = getFileExtension(fileData.file.name);
    const run = CONVERTERS[source]?.[options.targetFormat];
    if (!run) throw new Error(`Cannot convert ${source.toUpperCase()} to ${options.targetFormat.toUpperCase()}`);
    return run(fileData.file, options.ocrLanguage ?? "eng", (progress) =>
      updateFileStatus(fileData.id, "processing", Math.round(progress * 100))
    );
  };

  const convertFiles = async (options: ConversionOptions) => {
    setProcessing(true);

    // Process ALL files in the list, allowing re-conversion.
    const filesToConvert = files;

    for (const file of filesToConvert) {
      try {
        if (getFileExtension(file.name) === options.targetFormat) {
          setError(file.id, `This file is already ${options.targetFormat.toUpperCase()} - choose another format`);
          continue;
        }

        updateFileStatus(file.id, "processing", 0);

        const result = await convertFile(file, options);

        setConversionResult(file.id, result);
        toast({
          variant: "success",
          title: "Conversion complete",
          description: `${file.name} converted successfully`,
        });
      } catch (error: any) {
        console.error("Conversion error:", error);
        setError(file.id, error.message || "Conversion failed");
        toast({
          variant: "destructive",
          title: "Conversion failed",
          description: `Failed to convert ${file.name}: ${error.message}`,
        });
      }
    }

    setProcessing(false);
  };

  return { convertFile, convertFiles };
}
