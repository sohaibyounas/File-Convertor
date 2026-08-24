"use client";

import { Heart } from "lucide-react";

export function Footer() {
  const currentYear = new Date().getFullYear();

  return (
    <footer className="border-t bg-background/50 backdrop-blur-sm mt-20">
      <div className="container mx-auto px-4 py-12">
        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-8">
          {/* Brand */}
          <div className="space-y-4">
            <h3 className="text-lg font-bold bg-linear-to-r from-primary to-pink-500 bg-clip-text text-transparent">
              FileConvert Pro
            </h3>
            <p className="text-sm text-muted-foreground">
              Professional file conversion with OCR support. Fast, secure, and
              free.
            </p>
          </div>

          {/* Links */}
          <div className="space-y-4">
            <h4 className="font-semibold">Quick Links</h4>
            <ul className="space-y-2 text-sm text-muted-foreground">
              <li>
                <a
                  href="#converter"
                  className="hover:text-foreground transition-colors"
                >
                  Converter
                </a>
              </li>
              <li>
                <a
                  href="#features"
                  className="hover:text-foreground transition-colors"
                >
                  Features
                </a>
              </li>
            </ul>
          </div>
        </div>

        {/* Bottom */}
        <div className="mt-8 pt-8 border-t text-center text-sm text-muted-foreground">
          <div className="flex flex-wrap items-center justify-center gap-x-2 gap-y-1">
            <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
              Made with <Heart className="h-4 w-4 text-red-500 fill-red-500 shrink-0 inline-block" /> by FileConvert Pro
            </span>
            <span className="hidden sm:inline text-muted-foreground/60">•</span>
            <span className="whitespace-nowrap">© {currentYear} All rights reserved.</span>
          </div>
        </div>
      </div>
    </footer>
  );
}
