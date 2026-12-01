/**
 * Stand-in for jsPDF's optional dependencies (html2canvas, dompurify, canvg). jsPDF only
 * imports them from doc.html() and addSvgAsImage(), which the exports never call (diagrams go
 * through svg2pdf.js as vectors). Aliased in vite.config.ts so ~380 KB of chunks stay out of the
 * build and the offline precache. If a future export needs doc.html(), remove the alias.
 */
const unavailable = () => {
  throw new Error('This jsPDF feature is not bundled (see src/playbook/jspdfOptional.ts).')
}
export default unavailable
export const sanitize = unavailable
export const Canvg = { from: unavailable, fromString: unavailable }
