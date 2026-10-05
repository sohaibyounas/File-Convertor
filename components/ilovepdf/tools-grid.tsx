"use client";

import { useState } from "react";
import { motion } from "framer-motion";
import {
  FileText,
  Files,
  Scissors,
  Minimize2,
  RotateCw,
  Stamp,
  Hash,
  Lock,
  Image as ImageIcon,
  FileType,
  Sparkles,
  ArrowRight,
  Presentation,
} from "lucide-react";
import { Card } from "@/components/ui/card";
import type { ILovePdfToolId } from "@/types";

export interface ToolItem {
  id: ILovePdfToolId;
  title: string;
  description: string;
  category: "convert-to" | "convert-from" | "organize" | "optimize-security";
  icon: any;
  color: string;
  bgGradient: string;
  badge?: string;
  acceptedTypes: string;
}

export const ILOVEPDF_TOOLS: ToolItem[] = [
  // Convert to PDF
  {
    id: "word-to-pdf",
    title: "Word to PDF",
    description: "Convert Word DOCX documents to PDF preserving all styling, bullets, tables & embedded images.",
    category: "convert-to",
    icon: FileText,
    color: "text-blue-500",
    bgGradient: "from-blue-500/10 to-indigo-500/10 hover:border-blue-500/50",
    badge: "High Fidelity",
    acceptedTypes: ".docx",
  },
  {
    id: "jpg-to-pdf",
    title: "JPG to PDF",
    description: "Convert JPG and PNG images to PDF. Automatically adjust orientation and margins.",
    category: "convert-to",
    icon: ImageIcon,
    color: "text-yellow-500",
    bgGradient: "from-yellow-500/10 to-amber-500/10 hover:border-yellow-500/50",
    acceptedTypes: ".jpg,.jpeg,.png",
  },
  {
    id: "pptx-to-pdf",
    title: "PowerPoint to PDF",
    description: "Convert PowerPoint slides into clean multi-page PDF presentations with graphics.",
    category: "convert-to",
    icon: Presentation,
    color: "text-orange-500",
    bgGradient: "from-orange-500/10 to-amber-600/10 hover:border-orange-500/50",
    acceptedTypes: ".pptx",
  },

  // Convert from PDF
  {
    id: "pdf-to-word",
    title: "PDF to Word",
    description: "Convert PDF to editable DOCX documents with retained headings, fonts, bullet lists & images.",
    category: "convert-from",
    icon: FileText,
    color: "text-blue-600",
    bgGradient: "from-blue-600/10 to-cyan-500/10 hover:border-blue-600/50",
    badge: "High Fidelity",
    acceptedTypes: ".pdf",
  },
  {
    id: "pdf-to-jpg",
    title: "PDF to JPG",
    description: "Extract images from PDF or convert every page into high-resolution JPG/PNG images.",
    category: "convert-from",
    icon: ImageIcon,
    color: "text-yellow-600",
    bgGradient: "from-yellow-600/10 to-amber-500/10 hover:border-yellow-600/50",
    acceptedTypes: ".pdf",
  },
  {
    id: "pdf-to-pptx",
    title: "PDF to PowerPoint",
    description: "Turn your PDF into high-resolution, editable PowerPoint presentation slides.",
    category: "convert-from",
    icon: Presentation,
    color: "text-red-500",
    bgGradient: "from-red-500/10 to-orange-500/10 hover:border-red-500/50",
    acceptedTypes: ".pdf",
  },

  // Organize PDF
  {
    id: "merge-pdf",
    title: "Merge PDF",
    description: "Combine multiple PDF files in any chosen sequence into one unified PDF document.",
    category: "organize",
    icon: Files,
    color: "text-red-500",
    bgGradient: "from-red-500/10 to-rose-500/10 hover:border-red-500/50",
    badge: "Multi-file",
    acceptedTypes: ".pdf",
  },
  {
    id: "split-pdf",
    title: "Split PDF",
    description: "Separate pages or extract specific page ranges (e.g. 1-3, 5) into standalone PDFs.",
    category: "organize",
    icon: Scissors,
    color: "text-purple-500",
    bgGradient: "from-purple-500/10 to-violet-500/10 hover:border-purple-500/50",
    acceptedTypes: ".pdf",
  },
  {
    id: "rotate-pdf",
    title: "Rotate PDF",
    description: "Rotate your PDF pages 90°, 180°, or 270° clockwise or counter-clockwise.",
    category: "organize",
    icon: RotateCw,
    color: "text-cyan-500",
    bgGradient: "from-cyan-500/10 to-sky-500/10 hover:border-cyan-500/50",
    acceptedTypes: ".pdf",
  },

  // Optimize & Security
  {
    id: "compress-pdf",
    title: "Compress PDF",
    description: "Reduce PDF file size significantly while retaining maximum visual clarity.",
    category: "optimize-security",
    icon: Minimize2,
    color: "text-green-500",
    bgGradient: "from-green-500/10 to-emerald-500/10 hover:border-green-500/50",
    acceptedTypes: ".pdf",
  },
  {
    id: "watermark-pdf",
    title: "Watermark PDF",
    description: "Stamp customized text watermark across your PDF pages with opacity & angle controls.",
    category: "optimize-security",
    icon: Stamp,
    color: "text-rose-500",
    bgGradient: "from-rose-500/10 to-pink-500/10 hover:border-rose-500/50",
    acceptedTypes: ".pdf",
  },
  {
    id: "page-numbers-pdf",
    title: "Page Numbers",
    description: "Add customized page numbering (Page 1 of N) with flexible positioning.",
    category: "optimize-security",
    icon: Hash,
    color: "text-indigo-500",
    bgGradient: "from-indigo-500/10 to-purple-500/10 hover:border-indigo-500/50",
    acceptedTypes: ".pdf",
  },
  {
    id: "protect-pdf",
    title: "Protect PDF",
    description: "Encrypt and secure your PDF document with a password to prevent unauthorized access.",
    category: "optimize-security",
    icon: Lock,
    color: "text-amber-500",
    bgGradient: "from-amber-500/10 to-yellow-500/10 hover:border-amber-500/50",
    acceptedTypes: ".pdf",
  },
  {
    id: "ocr-pdf",
    title: "OCR Text Extractor",
    description: "Extract clean, editable text from scanned documents and images in 6+ languages.",
    category: "optimize-security",
    icon: Sparkles,
    color: "text-emerald-500",
    bgGradient: "from-emerald-500/10 to-teal-500/10 hover:border-emerald-500/50",
    badge: "AI Powered",
    acceptedTypes: ".pdf,.png,.jpg,.jpeg",
  },
];

interface ToolsGridProps {
  activeTool: ILovePdfToolId | null;
  onSelectTool: (toolId: ILovePdfToolId) => void;
}

export function ToolsGrid({ activeTool, onSelectTool }: ToolsGridProps) {
  const [filter, setFilter] = useState<string>("all");

  const categories = [
    { id: "all", label: "All Tools" },
    { id: "convert-to", label: "Convert to PDF" },
    { id: "convert-from", label: "Convert from PDF" },
    { id: "organize", label: "Organize PDF" },
    { id: "optimize-security", label: "Optimize & Security" },
  ];

  const filteredTools =
    filter === "all"
      ? ILOVEPDF_TOOLS
      : ILOVEPDF_TOOLS.filter((tool) => tool.category === filter);

  return (
    <div className="space-y-8">
      {/* Category Tabs */}
      <div className="flex flex-wrap items-center justify-center gap-2 p-1.5 rounded-xl bg-muted/50 border max-w-2xl mx-auto">
        {categories.map((cat) => (
          <button
            key={cat.id}
            onClick={() => setFilter(cat.id)}
            className={`px-4 py-2 rounded-lg text-sm font-medium transition-all ${
              filter === cat.id
                ? "bg-background text-foreground shadow-sm font-semibold"
                : "text-muted-foreground hover:text-foreground hover:bg-muted"
            }`}
          >
            {cat.label}
          </button>
        ))}
      </div>

      {/* Tools Cards Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
        {filteredTools.map((tool) => {
          const Icon = tool.icon;
          const isSelected = activeTool === tool.id;

          return (
            <motion.div
              key={tool.id}
              whileHover={{ y: -4, transition: { duration: 0.2 } }}
              whileTap={{ scale: 0.98 }}
            >
              <Card
                onClick={() => onSelectTool(tool.id)}
                className={`relative h-full cursor-pointer overflow-hidden border-2 transition-all duration-300 p-5 ${
                  isSelected
                    ? "border-primary bg-primary/10 shadow-lg"
                    : `border-border/60 bg-linear-to-br ${tool.bgGradient} hover:shadow-md`
                }`}
              >
                {tool.badge && (
                  <span className="absolute top-3 right-3 text-[10px] font-semibold tracking-wide uppercase px-2 py-0.5 rounded-full bg-primary/15 text-primary border border-primary/20">
                    {tool.badge}
                  </span>
                )}

                <div className="flex items-start gap-4">
                  <div
                    className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-background border shadow-xs ${tool.color}`}
                  >
                    <Icon className="h-6 w-6" />
                  </div>

                  <div className="flex-1 min-w-0 pr-4">
                    <h3 className="font-semibold text-base mb-1 group-hover:text-primary transition-colors flex items-center gap-1.5">
                      {tool.title}
                    </h3>
                    <p className="text-xs text-muted-foreground line-clamp-2 leading-relaxed">
                      {tool.description}
                    </p>
                  </div>
                </div>

                <div className="mt-4 pt-3 border-t border-border/50 flex items-center justify-between text-xs font-medium text-muted-foreground">
                  <span>Supports {tool.acceptedTypes}</span>
                  <span className="flex items-center gap-1 text-primary">
                    Open <ArrowRight className="h-3.5 w-3.5" />
                  </span>
                </div>
              </Card>
            </motion.div>
          );
        })}
      </div>
    </div>
  );
}
