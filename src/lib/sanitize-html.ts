const ALLOWED_TAGS = new Set([
  "p",
  "br",
  "hr",
  "ruby",
  "rb",
  "rp",
  "rt",
  "rtc",
  "em",
  "strong",
  "b",
  "i",
  "u",
  "s",
  "span",
  "sub",
  "sup",
  "div",
  "blockquote",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "ul",
  "ol",
  "li",
  "img",
]);

const STRIP_ENTIRELY = new Set([
  "script",
  "style",
  "iframe",
  "object",
  "embed",
  "svg",
  "noscript",
  "form",
  "input",
  "button",
  "textarea",
  "select",
  "meta",
  "link",
  "head",
  "title",
]);

/**
 * Sanitizes chapter HTML in the browser using DOMParser so imported EPUBs and
 * downloaded web novel chapters cannot execute scripts or inject unsafe URLs.
 */
export function sanitizeChapterHtml(rawHtml: string): string {
  if (!rawHtml) return "";
  if (typeof window === "undefined" || typeof DOMParser === "undefined") {
    return rawHtml;
  }

  const parser = new DOMParser();
  const doc = parser.parseFromString(`<div>${rawHtml}</div>`, "text/html");
  const root = doc.body.firstElementChild;
  if (!root) return "";

  const cleanNode = (node: Node): Node | null => {
    if (node.nodeType === Node.TEXT_NODE) {
      return doc.createTextNode(node.textContent || "");
    }
    if (node.nodeType !== Node.ELEMENT_NODE) {
      return null;
    }

    const el = node as HTMLElement;
    const tag = el.tagName.toLowerCase();

    if (STRIP_ENTIRELY.has(tag)) {
      return null;
    }

    if (!ALLOWED_TAGS.has(tag)) {
      const frag = doc.createDocumentFragment();
      el.childNodes.forEach((child) => {
        const cleaned = cleanNode(child);
        if (cleaned) frag.appendChild(cleaned);
      });
      return frag;
    }

    const out = doc.createElement(tag);

    if (tag === "em" || tag === "span" || tag === "hr" || tag === "p" || tag === "div") {
      const cls = el.getAttribute("class");
      if (cls) {
        const safeClasses = cls
          .split(/\s+/)
          .filter((c) => c === "emphasisDots" || c === "section-break");
        if (safeClasses.length > 0) {
          out.setAttribute("class", safeClasses.join(" "));
        }
      }
    }

    if (tag === "img") {
      const src = (el.getAttribute("src") || "").trim();
      const alt = (el.getAttribute("alt") || "").slice(0, 200);
      if (/^(https?:\/\/|data:image\/(png|jpeg|jpg|gif|webp);base64,)/i.test(src)) {
        out.setAttribute("src", src);
        out.setAttribute("alt", alt);
        out.setAttribute("loading", "lazy");
      } else {
        return null;
      }
    }

    el.childNodes.forEach((child) => {
      const cleaned = cleanNode(child);
      if (cleaned) out.appendChild(cleaned);
    });

    return out;
  };

  const container = doc.createElement("div");
  root.childNodes.forEach((child) => {
    const cleaned = cleanNode(child);
    if (cleaned) container.appendChild(cleaned);
  });

  return container.innerHTML;
}
