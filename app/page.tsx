"use client";

import { useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { Header } from "@/components/layout/header";
import { Hero } from "@/components/sections/hero";
import { ConversionZone } from "@/components/converter/conversion-zone";
import { ToolsGrid } from "@/components/ilovepdf/tools-grid";
import { ToolWorkspace } from "@/components/ilovepdf/tool-workspace";
import { Features } from "@/components/sections/features";
import { Footer } from "@/components/layout/footer";
import type { ILovePdfToolId } from "@/types";

export default function HomePage() {
  const [selectedTool, setSelectedTool] = useState<ILovePdfToolId | null>(null);

  const handleSelectTool = (toolId: ILovePdfToolId) => {
    setSelectedTool(toolId);
    setTimeout(() => {
      const element = document.getElementById("tool-workspace");
      if (element) {
        element.scrollIntoView({ behavior: "smooth" });
      }
    }, 100);
  };

  return (
    <div className="min-h-screen bg-linear-to-br from-background via-background to-primary/5">
      <Header />

      <main className="relative">
        {/* Hero Section */}
        <Hero />

        {/* Dedicated iLovePDF Tools Suite Section */}
        <section id="tools" className="py-16 px-4">
          <div className="container mx-auto max-w-6xl">
            <div className="text-center mb-10">
              <span className="text-xs uppercase font-semibold tracking-wider text-primary px-3 py-1 rounded-full bg-primary/10 border border-primary/20">
                iLovePDF Features & Suite
              </span>
              <h2 className="text-3xl md:text-4xl font-bold mt-3 mb-3">
                All-in-One PDF & Document Tools
              </h2>
              <p className="text-muted-foreground max-w-2xl mx-auto text-sm md:text-base">
                Convert, merge, split, watermark, rotate, and protect documents with 100% formatting, bullet, table, and image preservation.
              </p>
            </div>

            <div id="tool-workspace">
              <AnimatePresence mode="wait">
                {selectedTool ? (
                  <motion.div
                    key="workspace"
                    initial={{ opacity: 0, y: 20 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -20 }}
                    transition={{ duration: 0.3 }}
                  >
                    <ToolWorkspace
                      toolId={selectedTool}
                      onBack={() => setSelectedTool(null)}
                    />
                  </motion.div>
                ) : (
                  <motion.div
                    key="grid"
                    initial={{ opacity: 0, y: 20 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -20 }}
                    transition={{ duration: 0.3 }}
                  >
                    <ToolsGrid
                      activeTool={selectedTool}
                      onSelectTool={handleSelectTool}
                    />
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          </div>
        </section>

        {/* Main Conversion Zone */}
        <section id="converter" className="py-16 px-4 bg-muted/20 border-t border-border/50">
          <div className="container mx-auto max-w-6xl">
            <div className="text-center mb-8">
              <span className="text-xs uppercase font-semibold tracking-wider text-muted-foreground px-3 py-1 rounded-full bg-muted border">
                Quick Batch Converter
              </span>
              <h3 className="text-2xl md:text-3xl font-bold mt-2">
                Universal Multi-File Converter
              </h3>
            </div>
            <motion.div
              initial={{ opacity: 0, y: 20 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true }}
              transition={{ duration: 0.6 }}
            >
              <ConversionZone />
            </motion.div>
          </div>
        </section>

        {/* Features Section */}
        <Features />

        {/* Background Gradient Orbs */}
        <div className="fixed inset-0 -z-10 overflow-hidden pointer-events-none">
          <motion.div
            className="absolute -top-1/2 -left-1/2 w-full h-full bg-primary/10 rounded-full blur-3xl"
            animate={{
              x: [0, 100, 0],
              y: [0, 50, 0],
              scale: [1, 1.1, 1],
            }}
            transition={{
              duration: 20,
              repeat: Infinity,
              ease: "linear",
            }}
          />
          <motion.div
            className="absolute -bottom-1/2 -right-1/2 w-full h-full bg-pink-500/10 rounded-full blur-3xl"
            animate={{
              x: [0, -100, 0],
              y: [0, -50, 0],
              scale: [1, 1.2, 1],
            }}
            transition={{
              duration: 25,
              repeat: Infinity,
              ease: "linear",
            }}
          />
        </div>
      </main>

      <Footer />
    </div>
  );
}
