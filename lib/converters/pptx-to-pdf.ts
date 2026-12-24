import type { ConversionResult } from "@/types";
import { elementsToPdf, withFrame } from "./dom-to-pdf";
import { all, child, openPptx, path, type Part, type Presentation } from "./pptx-reader";

const EMU = 9525; // English Metric Units per CSS pixel
const PT = 96 / 72;
const num = (el: Element | null | undefined, name: string, fallback = 0) => {
  const value = el?.getAttribute(name);
  return value == null || value === "" ? fallback : Number(value);
};

/** Slide -> layout -> master, plus the theme, which supply inherited styling. */
interface Chain {
  slide: Part;
  layout: Part | null;
  master: Part | null;
  colors: Map<string, string>;
  fonts: { major: string; minor: string };
}

async function buildChain(deck: Presentation, slide: Part): Promise<Chain> {
  const linked = (part: Part | null, type: string) => {
    const rel = part && Array.from(part.rels.values()).find((r) => r.type === type);
    return rel ? deck.part(rel.target) : Promise.resolve(null);
  };
  const layout = await linked(slide, "slideLayout");
  const master = await linked(layout, "slideMaster");
  const theme = await linked(master, "theme");
  const colors = new Map<string, string>();
  const scheme = theme && all(theme.xml, "clrScheme")[0];
  for (const entry of Array.from(scheme?.children ?? [])) {
    const value = entry.firstElementChild;
    colors.set(entry.localName, value?.getAttribute("lastClr") ?? value?.getAttribute("val") ?? "000000");
  }
  const map = master && all(master.xml, "clrMap")[0];
  for (const name of ["bg1", "tx1", "bg2", "tx2"]) {
    const target = map?.getAttribute(name) ?? { bg1: "lt1", tx1: "dk1", bg2: "lt2", tx2: "dk2" }[name]!;
    colors.set(name, colors.get(target) ?? (name.startsWith("bg") ? "FFFFFF" : "000000"));
  }
  const face = (kind: string) => (theme && path(all(theme.xml, kind)[0], "latin")?.getAttribute("typeface")) || "Calibri";
  return { slide, layout, master, colors, fonts: { major: face("majorFont"), minor: face("minorFont") } };
}

/** Reads the colour inside a fill or outline element. */
function color(holder: Element | null | undefined, chain: Chain): string | null {
  const el = holder && Array.from(holder.children).find((c) => /Clr$/.test(c.localName));
  if (!el) return null;
  const name = el.getAttribute("val") ?? "";
  let hex = el.localName === "schemeClr" ? chain.colors.get(name) ?? "000000" : el.getAttribute("lastClr") ?? name;
  if (el.localName === "prstClr") hex = { white: "FFFFFF", black: "000000", red: "FF0000", blue: "0000FF", green: "008000", yellow: "FFFF00" }[name] ?? "808080";
  if (!/^[0-9a-f]{6}$/i.test(hex)) return null;
  let rgb = [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16));
  let alpha = 1;
  for (const mod of Array.from(el.children)) {
    const v = num(mod, "val") / 100000;
    if (mod.localName === "lumMod" || mod.localName === "shade") rgb = rgb.map((c) => c * v);
    else if (mod.localName === "lumOff") rgb = rgb.map((c) => c + 255 * v);
    else if (mod.localName === "tint") rgb = rgb.map((c) => 255 - (255 - c) * v);
    else if (mod.localName === "alpha") alpha = v;
  }
  return `rgba(${rgb.map((c) => Math.round(Math.min(255, Math.max(0, c)))).join(",")},${alpha})`;
}

/** CSS background for a shape or slide; null when nothing is specified. */
async function fill(props: Element | null, part: Part, chain: Chain, deck: Presentation): Promise<string | null> {
  if (!props) return null;
  if (child(props, "noFill")) return "transparent";
  const solid = child(props, "solidFill");
  if (solid) return color(solid, chain);
  const gradient = child(props, "gradFill");
  if (gradient) {
    const stops = all(gradient, "gs").map((gs) => `${color(gs, chain) ?? "transparent"} ${num(gs, "pos") / 1000}%`);
    if (stops.length > 1) return `linear-gradient(${90 + num(child(gradient, "lin"), "ang") / 60000}deg, ${stops.join(", ")})`;
  }
  const picture = child(props, "blipFill");
  const url = picture && (await blipUrl(picture, part, deck));
  return url ? `center / 100% 100% no-repeat url("${url}")` : null;
}

async function blipUrl(holder: Element, part: Part, deck: Presentation): Promise<string | null> {
  const blip = all(holder, "blip")[0];
  const id = blip?.getAttributeNS("http://schemas.openxmlformats.org/officeDocument/2006/relationships", "embed");
  const target = id && part.rels.get(id)?.target;
  const entry = target && deck.zip.file(target);
  if (!entry) return null;
  const ext = target.split(".").pop()!.toLowerCase();
  const type = { png: "png", jpg: "jpeg", jpeg: "jpeg", gif: "gif", bmp: "bmp", svg: "svg+xml", webp: "webp" }[ext];
  return type ? `data:image/${type};base64,${await entry.async("base64")}` : null;
}

/** The layout and master shapes a placeholder inherits from. */
function inherited(shape: Element, chain: Chain): Element[] {
  const ph = all(shape, "ph")[0];
  if (!ph) return [];
  const type = ph.getAttribute("type") ?? "body";
  const idx = ph.getAttribute("idx");
  const same = (a: string, b: string) => a === b || (/title/i.test(a) && /title/i.test(b));
  const find = (part: Part | null, byIdx: boolean) => {
    const shapes = part ? all(part.xml, "sp") : [];
    const hit = (test: (el: Element) => boolean) => shapes.find((sp) => { const p = all(sp, "ph")[0]; return p && test(p); });
    return (byIdx && idx ? hit((p) => p.getAttribute("idx") === idx) : undefined) ?? hit((p) => same(p.getAttribute("type") ?? "body", type));
  };
  return [find(chain.layout, true), find(chain.master, false)].filter((el): el is Element => !!el);
}

interface Transform { x: number; y: number; sx: number; sy: number }

function place(el: HTMLElement, xfrm: Element | null, t: Transform) {
  const off = child(xfrm, "off");
  const ext = child(xfrm, "ext");
  el.style.position = "absolute";
  el.style.left = `${(t.x + num(off, "x") * t.sx) / EMU}px`;
  el.style.top = `${(t.y + num(off, "y") * t.sy) / EMU}px`;
  el.style.width = `${(num(ext, "cx") * t.sx) / EMU}px`;
  el.style.height = `${(num(ext, "cy") * t.sy) / EMU}px`;
  const transforms = [];
  if (num(xfrm, "rot")) transforms.push(`rotate(${num(xfrm, "rot") / 60000}deg)`);
  if (xfrm?.getAttribute("flipH") === "1") transforms.push("scaleX(-1)");
  if (xfrm?.getAttribute("flipV") === "1") transforms.push("scaleY(-1)");
  el.style.transform = transforms.join(" ");
}

function border(ln: Element | null, chain: Chain): string {
  if (!ln || child(ln, "noFill")) return "";
  const stroke = color(child(ln, "solidFill"), chain);
  return stroke ? `${Math.max(1, num(ln, "w", 9525) / EMU)}px solid ${stroke}` : "";
}

/** Fills `box` with paragraphs. `styles` lists list-style elements, most specific first. */
function renderText(box: HTMLElement, body: Element, styles: Element[], chain: Chain, defaults: { color: string; heading: boolean }) {
  const doc = box.ownerDocument;
  const shrink = num(path(body, "bodyPr", "normAutofit"), "fontScale", 100000) / 100000;
  const counters: number[] = [];

  for (const p of Array.from(body.children).filter((el) => el.localName === "p")) {
    const pPr = child(p, "pPr");
    const level = num(pPr, "lvl");
    const levels = styles.map((s) => child(s, `lvl${level + 1}pPr`)).filter((el): el is Element => !!el);
    const sources = [pPr, ...levels].filter((el): el is Element => !!el);
    const attr = (name: string) => sources.find((s) => s.hasAttribute(name))?.getAttribute(name) ?? null;
    const bullet = sources.map((s) => Array.from(s.children).find((c) => /^bu(None|Char|AutoNum)$/.test(c.localName))).find(Boolean);

    const line = doc.createElement("p");
    const rtl = attr("rtl") === "1";
    line.dir = rtl ? "rtl" : "auto";
    line.style.cssText = "margin:0;white-space:pre-wrap;overflow-wrap:break-word;unicode-bidi:plaintext;";
    line.style.textAlign = { ctr: "center", r: "right", just: "justify", l: "left" }[attr("algn") ?? ""] ?? "start";
    const left = Number(attr("marL") ?? 0) / EMU;
    const spacing = (name: string) => {
      const el = sources.map((s) => child(s, name)).find(Boolean);
      return { points: num(child(el, "spcPts"), "val") / 100, percent: num(child(el, "spcPct"), "val") / 100000 };
    };
    line.style.lineHeight = String(1.2 * (spacing("lnSpc").percent || 1));

    const runStyle = (rPr: Element | null) => {
      const chainOf = [rPr, ...levels.map((l) => child(l, "defRPr"))].filter((el): el is Element => !!el);
      const get = (name: string) => chainOf.find((s) => s.hasAttribute(name))?.getAttribute(name);
      const face = chainOf.map((s) => child(s, "latin")?.getAttribute("typeface")).find(Boolean) ?? (defaults.heading ? "+mj-lt" : "+mn-lt");
      return {
        size: (Number(get("sz") ?? 1800) / 100) * PT * shrink,
        bold: get("b") === "1",
        italic: get("i") === "1",
        underline: !!get("u") && get("u") !== "none",
        strike: !!get("strike") && get("strike") !== "noStrike",
        baseline: Number(get("baseline") ?? 0),
        color: chainOf.map((s) => color(child(s, "solidFill"), chain)).find(Boolean) ?? defaults.color,
        font: face.startsWith("+mj") ? chain.fonts.major : face.startsWith("+mn") ? chain.fonts.minor : face,
      };
    };
    const apply = (el: HTMLElement, s: ReturnType<typeof runStyle>) => {
      el.style.fontSize = `${s.baseline ? s.size * 0.65 : s.size}px`;
      el.style.fontWeight = s.bold ? "700" : "400";
      el.style.fontStyle = s.italic ? "italic" : "normal";
      el.style.textDecoration = [s.underline && "underline", s.strike && "line-through"].filter(Boolean).join(" ") || "none";
      el.style.color = s.color;
      el.style.fontFamily = `"${s.font.replace(/["\\]/g, "")}", Calibri, "Segoe UI", Arial, sans-serif`;
      if (s.baseline) el.style.verticalAlign = s.baseline > 0 ? "super" : "sub";
    };

    const runs = Array.from(p.children).filter((el) => ["r", "br", "fld"].includes(el.localName));
    const base = runStyle(child(runs[0], "rPr") ?? child(p, "endParaRPr"));
    apply(line, { ...base, underline: false, strike: false, baseline: 0 });
    line.style.verticalAlign = "";
    const before = spacing("spcBef");
    const after = spacing("spcAft");
    line.style.marginTop = `${before.points * PT + before.percent * base.size}px`;
    line.style.marginBottom = `${after.points * PT + after.percent * base.size}px`;

    const hasText = runs.some((r) => r.localName !== "br" && child(r, "t")?.textContent);
    counters.length = Math.min(counters.length, level + 1);
    if (hasText && bullet && bullet.localName !== "buNone") {
      let mark = bullet.getAttribute("char") ?? "•";
      if (bullet.localName === "buAutoNum") {
        counters[level] = (counters[level] ?? num(bullet, "startAt", 1) - 1) + 1;
        const n = counters[level];
        const type = bullet.getAttribute("type") ?? "";
        mark = (/alpha/i.test(type) ? String.fromCharCode((/Uc/.test(type) ? 64 : 96) + ((n - 1) % 26) + 1) : String(n)) + (/Paren/.test(type) ? ")" : ".");
      } else if (mark.charCodeAt(0) > 0xf000 || /[§vqØü]/.test(mark)) mark = "•"; // Wingdings glyphs
      const gutter = Math.max(-Number(attr("indent") ?? 0) / EMU, base.size * 0.9);
      line.style.position = "relative";
      line.style.paddingInlineStart = `${Math.max(left, gutter)}px`;
      const dot = doc.createElement("span");
      dot.textContent = mark;
      dot.style.cssText = `position:absolute;top:0;${rtl ? "right" : "left"}:${Math.max(0, left - gutter)}px;`;
      line.append(dot);
    } else {
      line.style.paddingInlineStart = `${left}px`;
      line.style.textIndent = `${Math.max(0, Number(attr("indent") ?? 0)) / EMU}px`;
    }

    for (const run of runs) {
      if (run.localName === "br") {
        line.append(doc.createElement("br"));
        continue;
      }
      const span = doc.createElement("span");
      span.textContent = child(run, "t")?.textContent ?? "";
      apply(span, runStyle(child(run, "rPr")));
      line.append(span);
    }
    if (!hasText) line.append(doc.createElement("br"));
    box.append(line);
  }
}

async function renderShape(shape: Element, part: Part, chain: Chain, deck: Presentation, t: Transform, parent: HTMLElement) {
  const doc = parent.ownerDocument;
  const parents = inherited(shape, chain);
  const spPr = child(shape, "spPr");
  const xfrm = [shape, ...parents].map((s) => path(s, "spPr", "xfrm")).find(Boolean) ?? null;
  if (!xfrm) return;

  const box = doc.createElement("div");
  place(box, xfrm, t);
  box.style.boxSizing = "border-box";
  const style = child(shape, "style");
  let background = await fill(spPr, part, chain, deck);
  for (const p of parents) background ??= await fill(child(p, "spPr"), part, chain, deck);
  background ??= color(child(style, "fillRef"), chain);
  const line = child(spPr, "ln");
  const outline = border(line, chain) || (!line && num(child(style, "lnRef"), "idx") ? `1px solid ${color(child(style, "lnRef"), chain)}` : "");
  const geometry = child(spPr, "prstGeom")?.getAttribute("prst") ?? "rect";

  if (shape.localName === "cxnSp" || geometry === "line") {
    // Lines are drawn corner to corner.
    const w = parseFloat(box.style.width);
    const h = parseFloat(box.style.height);
    if (outline) {
      const stroke = doc.createElement("div");
      stroke.style.cssText = `position:absolute;left:0;top:0;width:${Math.hypot(w, h)}px;border-top:${outline};transform-origin:0 0;transform:rotate(${Math.atan2(h, w)}rad)`;
      box.append(stroke);
      parent.append(box);
    }
    return;
  }
  if (background) box.style.background = background;
  if (outline) box.style.border = outline;
  if (geometry === "ellipse") box.style.borderRadius = "50%";
  else if (/^round/.test(geometry)) box.style.borderRadius = `${Math.min(parseFloat(box.style.width), parseFloat(box.style.height)) * 0.1667}px`;

  const body = child(shape, "txBody");
  if (body) {
    const bodyPrs = [shape, ...parents].map((s) => path(s, "txBody", "bodyPr")).filter((el): el is Element => !!el);
    const attr = (name: string, fallback: string) => bodyPrs.find((b) => b.hasAttribute(name))?.getAttribute(name) ?? fallback;
    const type = all(shape, "ph")[0]?.getAttribute("type") ?? (all(shape, "ph")[0] ? "body" : null);
    const heading = /title/i.test(type ?? "");
    const masterStyles = chain.master && all(chain.master.xml, "txStyles")[0];
    const styles = [
      child(body, "lstStyle"),
      ...parents.map((p) => path(p, "txBody", "lstStyle")),
      type ? child(masterStyles, heading ? "titleStyle" : "bodyStyle") : child(masterStyles, "otherStyle"),
    ].filter((el): el is Element => !!el);
    box.style.display = "flex";
    box.style.flexDirection = "column";
    box.style.justifyContent = { ctr: "center", b: "flex-end" }[attr("anchor", "t")] ?? "flex-start";
    box.style.padding = `${Number(attr("tIns", "45720")) / EMU}px ${Number(attr("rIns", "91440")) / EMU}px ${Number(attr("bIns", "45720")) / EMU}px ${Number(attr("lIns", "91440")) / EMU}px`;
    renderText(box, body, styles, chain, {
      color: color(child(style, "fontRef"), chain) ?? `#${chain.colors.get("tx1")}`,
      heading,
    });
  }
  parent.append(box);
}

async function renderPicture(pic: Element, part: Part, chain: Chain, deck: Presentation, t: Transform, parent: HTMLElement) {
  const holder = child(pic, "blipFill");
  const url = holder && (await blipUrl(holder, part, deck));
  const xfrm = [pic, ...inherited(pic, chain)].map((s) => path(s, "spPr", "xfrm")).find(Boolean) ?? null;
  if (!url || !xfrm) return;
  const doc = parent.ownerDocument;
  const box = doc.createElement("div");
  place(box, xfrm, t);
  box.style.overflow = "hidden";
  const crop = child(holder, "srcRect");
  const [l, top, r, b] = ["l", "t", "r", "b"].map((side) => num(crop, side) / 100000);
  const img = doc.createElement("img");
  img.src = url;
  img.style.cssText = `position:absolute;width:${100 / (1 - l - r)}%;height:${100 / (1 - top - b)}%;left:${(-l * 100) / (1 - l - r)}%;top:${(-top * 100) / (1 - top - b)}%`;
  box.append(img);
  parent.append(box);
}

async function renderTable(frame: Element, part: Part, chain: Chain, deck: Presentation, t: Transform, parent: HTMLElement) {
  const tbl = all(frame, "tbl")[0];
  if (!tbl) return;
  const doc = parent.ownerDocument;
  const table = doc.createElement("table");
  place(table, child(frame, "xfrm"), t);
  table.style.borderCollapse = "collapse";
  table.style.tableLayout = "fixed";
  const cols = doc.createElement("colgroup");
  for (const col of all(tbl, "gridCol")) {
    const el = doc.createElement("col");
    el.style.width = `${(num(col, "w") * t.sx) / EMU}px`;
    cols.append(el);
  }
  table.append(cols);
  const otherStyle = chain.master && path(all(chain.master.xml, "txStyles")[0], "otherStyle");
  const styled = child(tbl, "tblPr");
  for (const [rowIndex, tr] of Array.from(tbl.children).filter((el) => el.localName === "tr").entries()) {
    const row = doc.createElement("tr");
    row.style.height = `${(num(tr, "h") * t.sy) / EMU}px`;
    for (const tc of Array.from(tr.children).filter((el) => el.localName === "tc")) {
      if (tc.getAttribute("hMerge") === "1" || tc.getAttribute("vMerge") === "1") continue;
      const cell = doc.createElement("td");
      cell.colSpan = num(tc, "gridSpan", 1);
      cell.rowSpan = num(tc, "rowSpan", 1);
      const tcPr = child(tc, "tcPr");
      cell.style.padding = "5px 10px";
      cell.style.verticalAlign = { ctr: "middle", b: "bottom" }[tcPr?.getAttribute("anchor") ?? ""] ?? "top";
      const own = await fill(tcPr, part, chain, deck);
      // Built-in table styles live outside the file; approximate the default one.
      const themed = !!child(styled, "tableStyleId");
      const header = themed && !own && rowIndex === 0 && styled?.getAttribute("firstRow") === "1";
      const accent = `#${chain.colors.get("accent1") ?? "4472C4"}`;
      cell.style.background = own ?? (header ? accent : themed && styled?.getAttribute("bandRow") === "1" && rowIndex % 2 ? "#e9ecf5" : "transparent");
      for (const [tag, side] of [["lnL", "Left"], ["lnR", "Right"], ["lnT", "Top"], ["lnB", "Bottom"]] as const) {
        const value = border(child(tcPr, tag), chain) || (themed ? "1px solid #ffffff" : "");
        if (value) cell.style[`border${side}`] = value;
      }
      const body = child(tc, "txBody");
      if (body) renderText(cell, body, otherStyle ? [otherStyle] : [], chain, { color: header ? "#ffffff" : `#${chain.colors.get("tx1")}`, heading: false });
      row.append(cell);
    }
    table.append(row);
  }
  parent.append(table);
}

async function renderTree(tree: Element, part: Part, chain: Chain, deck: Presentation, t: Transform, parent: HTMLElement, skipPlaceholders: boolean) {
  for (const node of Array.from(tree.children)) {
    if (skipPlaceholders && all(node, "ph").length) continue;
    if (node.localName === "sp" || node.localName === "cxnSp") await renderShape(node, part, chain, deck, t, parent);
    else if (node.localName === "pic") await renderPicture(node, part, chain, deck, t, parent);
    else if (node.localName === "graphicFrame") await renderTable(node, part, chain, deck, t, parent);
    else if (node.localName === "AlternateContent") {
      const fallback = child(node, "Fallback") ?? child(node, "Choice");
      if (fallback) await renderTree(fallback, part, chain, deck, t, parent, skipPlaceholders);
    } else if (node.localName === "grpSp") {
      const xfrm = path(node, "grpSpPr", "xfrm");
      const [off, ext, chOff, chExt] = ["off", "ext", "chOff", "chExt"].map((n) => child(xfrm, n));
      const sx = t.sx * (num(ext, "cx", 1) / (num(chExt, "cx") || num(ext, "cx", 1)));
      const sy = t.sy * (num(ext, "cy", 1) / (num(chExt, "cy") || num(ext, "cy", 1)));
      await renderTree(node, part, chain, deck, {
        x: t.x + num(off, "x") * t.sx - num(chOff, "x") * sx,
        y: t.y + num(off, "y") * t.sy - num(chOff, "y") * sy,
        sx, sy,
      }, parent, skipPlaceholders);
    }
  }
}

/** Converts PowerPoint PPTX to PDF, keeping positions, backgrounds, text styles, tables and pictures. */
export async function convertPptxToPdf(file: File): Promise<ConversionResult> {
  const deck = await openPptx(file);
  const width = deck.width / EMU;
  const height = deck.height / EMU;

  const blob = await withFrame(Math.ceil(width), async (doc) => {
    const pages: HTMLElement[] = [];
    for (const slide of deck.slides) {
      const chain = await buildChain(deck, slide);
      const page = doc.createElement("div");
      page.style.cssText = `position:relative;overflow:hidden;width:${width}px;height:${height}px;background:#fff`;
      const layers = [chain.master, chain.layout, slide].filter((p): p is Part => !!p);
      for (const part of [...layers].reverse()) {
        const bg = all(part.xml, "bg")[0];
        const css = bg && ((await fill(child(bg, "bgPr"), part, chain, deck)) ?? color(child(bg, "bgRef"), chain));
        if (css) {
          page.style.background = css;
          break;
        }
      }
      const showMaster = [slide, chain.layout].every((p) => p?.xml.documentElement.getAttribute("showMasterSp") !== "0");
      for (const part of layers) {
        const tree = all(part.xml, "spTree")[0];
        if (!tree || (part === chain.master && !showMaster)) continue;
        await renderTree(tree, part, chain, deck, { x: 0, y: 0, sx: 1, sy: 1 }, page, part !== slide);
      }
      doc.body.append(page);
      pages.push(page);
    }
    return elementsToPdf(pages.map((element) => ({ element, height })));
  });

  return {
    blob,
    filename: file.name.replace(/\.[^/.]+$/, ".pdf"),
    outputType: "pdf",
    processedAt: Date.now(),
  };
}
