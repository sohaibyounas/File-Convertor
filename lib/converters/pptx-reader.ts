import type JSZipType from "jszip";

const parse = (xml: string) => new DOMParser().parseFromString(xml, "application/xml");

/** Finds elements by local name, ignoring namespace prefixes. */
export const all = (root: Element | Document, name: string) => Array.from(root.getElementsByTagNameNS("*", name));
export const child = (root: Element | null | undefined, name: string) =>
  root ? Array.from(root.children).find((el) => el.localName === name) ?? null : null;
export const path = (root: Element | null | undefined, ...names: string[]) =>
  names.reduce<Element | null>((el, name) => child(el, name), root ?? null);

export interface Part {
  path: string;
  xml: Document;
  rels: Map<string, { target: string; type: string }>;
}

export interface Presentation {
  zip: JSZipType;
  width: number;
  height: number;
  slides: Part[];
  part: (path: string) => Promise<Part | null>;
}

function resolve(base: string, target: string) {
  if (target.startsWith("/")) return target.slice(1);
  const parts = base.split("/").slice(0, -1);
  for (const piece of target.split("/")) {
    if (piece === "..") parts.pop();
    else if (piece !== ".") parts.push(piece);
  }
  return parts.join("/");
}

/** Opens a PPTX and lists its visible slides in presentation order. */
export async function openPptx(file: File): Promise<Presentation> {
  const JSZip = (await import("jszip")).default;
  let zip: JSZipType;
  try {
    zip = await JSZip.loadAsync(file);
  } catch {
    throw new Error("This PowerPoint file could not be opened. Only .pptx files are supported (not .ppt).");
  }
  const cache = new Map<string, Part | null>();
  const part = async (name: string): Promise<Part | null> => {
    if (cache.has(name)) return cache.get(name)!;
    const entry = zip.file(name);
    let result: Part | null = null;
    if (entry) {
      const rels: Part["rels"] = new Map();
      const relsXml = await zip.file(name.replace(/([^/]+)$/, "_rels/$1.rels"))?.async("string");
      if (relsXml) {
        for (const rel of all(parse(relsXml), "Relationship")) {
          const target = rel.getAttribute("Target") ?? "";
          rels.set(rel.getAttribute("Id")!, {
            target: rel.getAttribute("TargetMode") === "External" ? target : resolve(name, target),
            type: (rel.getAttribute("Type") ?? "").split("/").pop()!,
          });
        }
      }
      result = { path: name, xml: parse(await entry.async("string")), rels };
    }
    cache.set(name, result);
    return result;
  };

  const main = await part("ppt/presentation.xml");
  if (!main) throw new Error("This file is not a PowerPoint presentation");
  const size = all(main.xml, "sldSz")[0];
  const slides: Part[] = [];
  for (const id of all(main.xml, "sldId")) {
    const rel = main.rels.get(id.getAttributeNS("http://schemas.openxmlformats.org/officeDocument/2006/relationships", "id") ?? "");
    const slide = rel && (await part(rel.target));
    if (slide && slide.xml.documentElement.getAttribute("show") !== "0") slides.push(slide);
  }
  if (!slides.length) throw new Error("This presentation has no slides");
  return {
    zip,
    part,
    slides,
    width: Number(size?.getAttribute("cx") ?? 12192000),
    height: Number(size?.getAttribute("cy") ?? 6858000),
  };
}

export const paragraphText = (p: Element) =>
  Array.from(p.children)
    .map((el) => (el.localName === "br" ? "\n" : el.localName === "r" || el.localName === "fld" ? child(el, "t")?.textContent ?? "" : ""))
    .join("");

/** The text of every slide, one entry per non-empty paragraph. */
export async function readSlideTexts(file: File): Promise<string[][]> {
  const { slides } = await openPptx(file);
  return slides.map((slide) => all(slide.xml, "p").map((p) => paragraphText(p).trim()).filter(Boolean));
}
