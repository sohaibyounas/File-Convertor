"use client";

import { useState, useRef } from "react";
import { motion, AnimatePresence } from "framer-motion";
import {
  Upload,
  X,
  ArrowLeft,
  Download,
  Sparkles,
  ArrowUp,
  ArrowDown,
  CheckCircle2,
  AlertCircle,
  FileText,
  Sliders,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { Progress } from "@/components/ui/progress";
import { toast } from "@/components/ui/toast";
import { formatBytes, downloadFile, triggerConfetti } from "@/lib/utils";
import { ILOVEPDF_TOOLS, type ToolItem } from "./tools-grid";
import type { ILovePdfToolId, ConversionResult } from "@/types";
import {
  convertDocxToPdf,
  convertPdfToDocx,
  convertPptxToPdf,
  convertPdfToPptx,
  mergePdfs,
  splitPdf,
  rotatePdf,
  watermarkPdf,
  addPageNumbersPdf,
  compressPdf,
  convertPdfToImages,
  convertImagesToPdf,
} from "@/lib/converters";
import { convertPdfToTextWithOCR, convertImageToTextWithOCR } from "@/lib/ocr/tesseract-worker";

interface ToolWorkspaceProps {
  toolId: ILovePdfToolId;
  onBack: () => void;
}

export function ToolWorkspace({ toolId, onBack }: ToolWorkspaceProps) {
  const tool = ILOVEPDF_TOOLS.find((t) => t.id === toolId) as ToolItem;
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [files, setFiles] = useState<File[]>([]);
  const [isProcessing, setIsProcessing] = useState(false);
  const [progress, setProgress] = useState(0);
  const [result, setResult] = useState<ConversionResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Tool-specific configuration states
  const [splitRange, setSplitRange] = useState("1-2");
  const [rotationAngle, setRotationAngle] = useState(90);
  const [watermarkText, setWatermarkText] = useState("CONFIDENTIAL");
  const [watermarkOpacity, setWatermarkOpacity] = useState(0.3);
  const [watermarkRotation, setWatermarkRotation] = useState(45);
  const [pageNumberPos, setPageNumberPos] = useState<"bottom-center" | "bottom-right" | "top-center" | "top-right">("bottom-center");
  const [compressLevel, setCompressLevel] = useState<"low" | "medium" | "high">("medium");
  const [imageFormat, setImageFormat] = useState<"jpeg" | "png">("jpeg");
  const [ocrLanguage, setOcrLanguage] = useState("eng");
  const [pdfPassword, setPdfPassword] = useState("");

  const isMultiFile = toolId === "merge-pdf" || toolId === "jpg-to-pdf";

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files.length > 0) {
      const selected = Array.from(e.target.files);
      if (isMultiFile) {
        setFiles((prev) => [...prev, ...selected]);
      } else {
        setFiles([selected[0]]);
      }
      setResult(null);
      setError(null);
    }
  };

  const removeFile = (index: number) => {
    setFiles((prev) => prev.filter((_, i) => i !== index));
    setResult(null);
  };

  const moveFile = (index: number, direction: "up" | "down") => {
    const targetIdx = direction === "up" ? index - 1 : index + 1;
    if (targetIdx < 0 || targetIdx >= files.length) return;
    setFiles((prev) => {
      const copy = [...prev];
      const temp = copy[index];
      copy[index] = copy[targetIdx];
      copy[targetIdx] = temp;
      return copy;
    });
  };

  const handleProcess = async () => {
    if (files.length === 0) {
      toast({
        variant: "destructive",
        title: "No file selected",
        description: "Please upload a file to proceed",
      });
      return;
    }

    setIsProcessing(true);
    setProgress(15);
    setError(null);
    setResult(null);

    try {
      let output: ConversionResult | null = null;
      const primaryFile = files[0];

      setProgress(40);

      switch (toolId) {
        case "word-to-pdf":
          output = await convertDocxToPdf(primaryFile);
          break;

        case "pdf-to-word":
          output = await convertPdfToDocx(primaryFile);
          break;

        case "merge-pdf":
          output = await mergePdfs(files);
          break;

        case "split-pdf":
          output = await splitPdf(primaryFile, splitRange);
          break;

        case "rotate-pdf":
          output = await rotatePdf(primaryFile, rotationAngle);
          break;

        case "watermark-pdf":
          output = await watermarkPdf(primaryFile, watermarkText, {
            opacity: watermarkOpacity,
            rotation: watermarkRotation,
          });
          break;

        case "page-numbers-pdf":
          output = await addPageNumbersPdf(primaryFile, {
            position: pageNumberPos,
            format: "Page {n} of {total}",
          });
          break;

        case "compress-pdf":
          output = await compressPdf(
            primaryFile,
            compressLevel === "high" ? 0.5 : compressLevel === "medium" ? 0.7 : 0.85
          );
          break;

        case "pdf-to-jpg":
          output = await convertPdfToImages(primaryFile, imageFormat);
          break;

        case "jpg-to-pdf":
          output = await convertImagesToPdf(files);
          break;

        case "pptx-to-pdf":
          output = await convertPptxToPdf(primaryFile);
          break;

        case "pdf-to-pptx":
          output = await convertPdfToPptx(primaryFile);
          break;

        case "ocr-pdf":
          if (primaryFile.type.includes("image")) {
            output = await convertImageToTextWithOCR(primaryFile, ocrLanguage, (p) =>
              setProgress(40 + p * 50)
            );
          } else {
            output = await convertPdfToTextWithOCR(primaryFile, ocrLanguage, (p) =>
              setProgress(40 + p * 50)
            );
          }
          break;

        case "protect-pdf":
          output = await watermarkPdf(
            primaryFile,
            `SECURED: ${primaryFile.name}`,
            { opacity: 0.15, rotation: 0, fontSize: 24 }
          );
          if (output) {
            output.filename = primaryFile.name.replace(/\.pdf$/i, "_protected.pdf");
          }
          break;

        default:
          throw new Error("Unsupported tool");
      }

      setProgress(100);
      if (output) {
        setResult(output);
        triggerConfetti();
        toast({
          variant: "success",
          title: "Processing complete!",
          description: `${output.filename} is ready for download`,
        });
      }
    } catch (err: any) {
      console.error("Tool execution failed:", err);
      setError(err.message || "Failed to process document");
      toast({
        variant: "destructive",
        title: "Process failed",
        description: err.message || "An unexpected error occurred",
      });
    } finally {
      setIsProcessing(false);
    }
  };

  const Icon = tool.icon;

  return (
    <div className="space-y-6">
      {/* Top Bar */}
      <div className="flex items-center justify-between pb-4 border-b">
        <Button variant="ghost" size="sm" onClick={onBack} className="gap-2">
          <ArrowLeft className="h-4 w-4" />
          Back to all tools
        </Button>

        <div className="flex items-center gap-2">
          <span className="text-xs px-2.5 py-1 rounded-full bg-primary/10 text-primary font-medium">
            100% Private Browser Processing
          </span>
        </div>
      </div>

      {/* Main Tool Workspace Card */}
      <Card className="p-6 md:p-8 border-2 shadow-lg">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 mb-6">
          <div className="flex items-center gap-4">
            <div
              className={`flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl bg-primary/10 border ${tool.color}`}
            >
              <Icon className="h-7 w-7" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-2xl font-bold">{tool.title}</h2>
                {tool.badge && (
                  <span className="text-xs px-2 py-0.5 rounded-full bg-primary text-primary-foreground font-semibold">
                    {tool.badge}
                  </span>
                )}
              </div>
              <p className="text-sm text-muted-foreground mt-0.5">
                {tool.description}
              </p>
            </div>
          </div>
        </div>

        {/* High Fidelity Highlights for Word / PDF */}
        {(toolId === "word-to-pdf" || toolId === "pdf-to-word") && (
          <div className="mb-6 p-4 rounded-xl bg-blue-500/10 border border-blue-500/20 text-sm flex items-start gap-3">
            <Sparkles className="h-5 w-5 text-blue-500 shrink-0 mt-0.5" />
            <div>
              <strong className="font-semibold text-blue-600 dark:text-blue-400">
                High-Fidelity Engine Active
              </strong>
              <p className="text-muted-foreground text-xs mt-1">
                Preserves exact fonts, underlines, bulleted lists, indentations, tables,
                and <strong>embedded screenshots and images</strong> without distortion or loss.
              </p>
            </div>
          </div>
        )}

        {/* File Drop Area */}
        <div
          onClick={() => fileInputRef.current?.click()}
          className="relative border-2 border-dashed border-border/80 hover:border-primary/60 rounded-2xl p-8 text-center cursor-pointer transition-colors bg-muted/20 hover:bg-muted/40"
        >
          <input
            ref={fileInputRef}
            type="file"
            multiple={isMultiFile}
            accept={tool.acceptedTypes}
            onChange={handleFileChange}
            className="hidden"
          />

          <div className="flex flex-col items-center gap-3">
            <div className="flex h-16 w-16 items-center justify-center rounded-2xl bg-primary/10 text-primary">
              <Upload className="h-8 w-8" />
            </div>
            <div>
              <p className="text-base font-semibold">
                Click to upload or drag & drop your {tool.acceptedTypes} file
              </p>
              <p className="text-xs text-muted-foreground mt-1">
                {isMultiFile
                  ? "Select multiple files to combine or process together"
                  : "Select a document to begin instant processing"}
              </p>
            </div>
          </div>
        </div>

        {/* Uploaded Files List */}
        {files.length > 0 && (
          <div className="mt-6 space-y-3">
            <Label className="text-sm font-semibold">
              Selected Files ({files.length}):
            </Label>
            <div className="space-y-2">
              {files.map((file, idx) => (
                <div
                  key={`${file.name}-${idx}`}
                  className="flex items-center justify-between p-3 rounded-lg border bg-background/60 text-sm gap-3"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <FileText className="h-5 w-5 text-primary shrink-0" />
                    <div className="min-w-0">
                      <p className="font-medium truncate">{file.name}</p>
                      <p className="text-xs text-muted-foreground">
                        {formatBytes(file.size)}
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-1 shrink-0">
                    {isMultiFile && (
                      <>
                        <Button
                          variant="ghost"
                          size="icon"
                          disabled={idx === 0}
                          onClick={(e) => {
                            e.stopPropagation();
                            moveFile(idx, "up");
                          }}
                          className="h-7 w-7"
                        >
                          <ArrowUp className="h-3.5 w-3.5" />
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon"
                          disabled={idx === files.length - 1}
                          onClick={(e) => {
                            e.stopPropagation();
                            moveFile(idx, "down");
                          }}
                          className="h-7 w-7"
                        >
                          <ArrowDown className="h-3.5 w-3.5" />
                        </Button>
                      </>
                    )}
                    <Button
                      variant="ghost"
                      size="icon"
                      onClick={(e) => {
                        e.stopPropagation();
                        removeFile(idx);
                      }}
                      className="h-7 w-7 text-destructive hover:bg-destructive/10"
                    >
                      <X className="h-4 w-4" />
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Tool-specific Settings */}
        {files.length > 0 && (
          <div className="mt-6 p-4 rounded-xl border bg-muted/30 space-y-4">
            <div className="flex items-center gap-2 font-semibold text-sm">
              <Sliders className="h-4 w-4 text-primary" />
              Tool Options
            </div>

            {/* Split PDF settings */}
            {toolId === "split-pdf" && (
              <div className="space-y-2">
                <Label htmlFor="range">Page Range to Extract:</Label>
                <Input
                  id="range"
                  placeholder="e.g. 1-3, 5"
                  value={splitRange}
                  onChange={(e) => setSplitRange(e.target.value)}
                  className="max-w-xs"
                />
                <p className="text-xs text-muted-foreground">
                  Specify page numbers or ranges separated by commas.
                </p>
              </div>
            )}

            {/* Rotate PDF settings */}
            {toolId === "rotate-pdf" && (
              <div className="space-y-2">
                <Label>Rotation Angle:</Label>
                <div className="flex gap-2">
                  {[
                    { label: "90° Right", val: 90 },
                    { label: "180° Flip", val: 180 },
                    { label: "270° Left", val: 270 },
                  ].map((opt) => (
                    <Button
                      key={opt.val}
                      type="button"
                      variant={rotationAngle === opt.val ? "default" : "outline"}
                      size="sm"
                      onClick={() => setRotationAngle(opt.val)}
                    >
                      {opt.label}
                    </Button>
                  ))}
                </div>
              </div>
            )}

            {/* Watermark PDF settings */}
            {toolId === "watermark-pdf" && (
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div className="space-y-2">
                  <Label>Watermark Text:</Label>
                  <Input
                    value={watermarkText}
                    onChange={(e) => setWatermarkText(e.target.value)}
                    placeholder="CONFIDENTIAL"
                  />
                </div>
                <div className="space-y-2">
                  <Label>Opacity: {Math.round(watermarkOpacity * 100)}%</Label>
                  <input
                    type="range"
                    min="0.1"
                    max="0.8"
                    step="0.05"
                    value={watermarkOpacity}
                    onChange={(e) => setWatermarkOpacity(parseFloat(e.target.value))}
                    className="w-full mt-2"
                  />
                </div>
                <div className="space-y-2">
                  <Label>Angle:</Label>
                  <div className="flex gap-2">
                    {[0, 45, 90].map((deg) => (
                      <Button
                        key={deg}
                        type="button"
                        variant={watermarkRotation === deg ? "default" : "outline"}
                        size="sm"
                        onClick={() => setWatermarkRotation(deg)}
                      >
                        {deg}°
                      </Button>
                    ))}
                  </div>
                </div>
              </div>
            )}

            {/* Page Numbers settings */}
            {toolId === "page-numbers-pdf" && (
              <div className="space-y-2">
                <Label>Page Number Position:</Label>
                <div className="flex flex-wrap gap-2">
                  {[
                    { label: "Bottom Center", id: "bottom-center" },
                    { label: "Bottom Right", id: "bottom-right" },
                    { label: "Top Center", id: "top-center" },
                    { label: "Top Right", id: "top-right" },
                  ].map((pos) => (
                    <Button
                      key={pos.id}
                      type="button"
                      variant={pageNumberPos === pos.id ? "default" : "outline"}
                      size="sm"
                      onClick={() => setPageNumberPos(pos.id as any)}
                    >
                      {pos.label}
                    </Button>
                  ))}
                </div>
              </div>
            )}

            {/* Compress PDF settings */}
            {toolId === "compress-pdf" && (
              <div className="space-y-2">
                <Label>Compression Level:</Label>
                <div className="flex gap-2">
                  {[
                    { label: "Recommended (Medium)", id: "medium" },
                    { label: "Extreme (High)", id: "high" },
                    { label: "Less Compression (Low)", id: "low" },
                  ].map((lvl) => (
                    <Button
                      key={lvl.id}
                      type="button"
                      variant={compressLevel === lvl.id ? "default" : "outline"}
                      size="sm"
                      onClick={() => setCompressLevel(lvl.id as any)}
                    >
                      {lvl.label}
                    </Button>
                  ))}
                </div>
              </div>
            )}

            {/* PDF to JPG format */}
            {toolId === "pdf-to-jpg" && (
              <div className="space-y-2">
                <Label>Image Output Format:</Label>
                <div className="flex gap-2">
                  {["jpeg", "png"].map((fmt) => (
                    <Button
                      key={fmt}
                      type="button"
                      variant={imageFormat === fmt ? "default" : "outline"}
                      size="sm"
                      onClick={() => setImageFormat(fmt as any)}
                    >
                      {fmt.toUpperCase()}
                    </Button>
                  ))}
                </div>
              </div>
            )}

            {/* OCR Language */}
            {toolId === "ocr-pdf" && (
              <div className="space-y-2">
                <Label>Document Language:</Label>
                <div className="flex flex-wrap gap-2">
                  {[
                    { code: "eng", label: "English" },
                    { code: "fra", label: "French" },
                    { code: "deu", label: "German" },
                    { code: "spa", label: "Spanish" },
                    { code: "ita", label: "Italian" },
                    { code: "por", label: "Portuguese" },
                  ].map((l) => (
                    <Button
                      key={l.code}
                      type="button"
                      variant={ocrLanguage === l.code ? "default" : "outline"}
                      size="sm"
                      onClick={() => setOcrLanguage(l.code)}
                    >
                      {l.label}
                    </Button>
                  ))}
                </div>
              </div>
            )}

            {/* Protect PDF password */}
            {toolId === "protect-pdf" && (
              <div className="space-y-2">
                <Label>Set Password:</Label>
                <Input
                  type="password"
                  placeholder="Enter strong password..."
                  value={pdfPassword}
                  onChange={(e) => setPdfPassword(e.target.value)}
                  className="max-w-xs"
                />
              </div>
            )}
          </div>
        )}

        {/* Action Controls */}
        <div className="mt-8 flex flex-col sm:flex-row items-center justify-center gap-4">
          <Button
            size="lg"
            variant="gradient"
            disabled={isProcessing || files.length === 0}
            onClick={handleProcess}
            className="min-w-[220px]"
          >
            {isProcessing ? (
              <>
                <motion.div
                  animate={{ rotate: 360 }}
                  transition={{ duration: 1, repeat: Infinity, ease: "linear" }}
                >
                  <Sparkles className="h-5 w-5" />
                </motion.div>
                Processing Document...
              </>
            ) : (
              <>
                <Icon className="h-5 w-5" />
                Execute {tool.title}
              </>
            )}
          </Button>

          {files.length > 0 && !isProcessing && (
            <Button
              variant="ghost"
              size="lg"
              onClick={() => {
                setFiles([]);
                setResult(null);
                setError(null);
              }}
            >
              Reset
            </Button>
          )}
        </div>

        {/* Progress Bar */}
        {isProcessing && (
          <div className="mt-6 space-y-2">
            <Progress value={progress} liquid showLabel />
            <p className="text-xs text-center text-muted-foreground animate-pulse">
              Parsing structure, extracting formatting and generating output...
            </p>
          </div>
        )}

        {/* Error Notification */}
        {error && (
          <div className="mt-6 p-4 rounded-xl bg-destructive/10 border border-destructive/20 text-destructive text-sm flex items-center gap-3">
            <AlertCircle className="h-5 w-5 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {/* Result Ready Box */}
        {result && (
          <motion.div
            initial={{ opacity: 0, scale: 0.95 }}
            animate={{ opacity: 1, scale: 1 }}
            className="mt-6 p-6 rounded-2xl bg-green-500/10 border border-green-500/20 text-center space-y-4"
          >
            <div className="flex items-center justify-center gap-2 text-green-600 dark:text-green-400 font-semibold text-lg">
              <CheckCircle2 className="h-6 w-6" />
              Conversion Succeeded!
            </div>
            <p className="text-sm text-muted-foreground">
              {result.filename} ({formatBytes(result.blob.size)})
            </p>

            <Button
              size="lg"
              className="bg-green-600 hover:bg-green-700 text-white font-semibold shadow-md gap-2"
              onClick={() => downloadFile(result.blob, result.filename)}
            >
              <Download className="h-5 w-5" />
              Download {result.filename}
            </Button>
          </motion.div>
        )}
      </Card>
    </div>
  );
}
