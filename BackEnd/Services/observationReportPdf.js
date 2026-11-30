// The Observation Supervision Report as a PDF, laid out like the client's
// two-page Word template (Observation_Supervision_Report_Template.docx):
// US Letter, 0.75in margins, Times New Roman, the contact line at the top,
// the navy title with its rule, numbered section bars (blue; section 2 navy
// as in the template), grey label cells, checkboxes, ruled comment boxes,
// the orange signature row, and the confidentiality footer with page
// numbers. Sections 1-6 are page 1, 7-9 and the signature page 2; long
// comments carry on to further pages rather than being cut off.
//
// Built from the saved report every time, so the PDF always matches what
// was submitted.
const PDFDocument = require("pdfkit");
const { DATA_COLLECTION_OPTIONS, ETHICS_OPTIONS } = require("../Schema/ObservationReport");
const { REPORT_CONTACT_EMAIL, REPORT_WEBSITE } = require("../Config/observationReport");

const NAVY = "#1F3864";
const BLUE = "#4B9ABB";
const ORANGE = "#EC5923";
const GREY_FILL = "#F2F2F2";
const RULE = "#BFBFBF";
const MUTED = "#555555";
const FOOTER = "#808080";

const PAGE = { width: 612, height: 792 }; // Letter, points
const MARGIN = 54; // 0.75in
const WIDTH = PAGE.width - MARGIN * 2; // 504
const ROW = 20; // one ruled line in a comment box

// The built-in Times fonts cover Western European text (WinAnsi). Anything
// else would print as garbage, so it's replaced with "?" (noted in the docs).
const WIN_ANSI_EXTRA = "€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ";
function printable(value) {
  return String(value ?? "")
    .replace(/\r\n?/g, "\n")
    .replace(/[^\n\t\x20-\x7E\xA0-\xFF]/g, (c) => (WIN_ANSI_EXTRA.includes(c) ? c : "?"));
}

const longDate = (d) =>
  d
    ? new Date(d).toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric", timeZone: "UTC" })
    : "";

function time12(hhmm) {
  const [h, m] = String(hhmm || "").split(":").map(Number);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return "";
  const suffix = h < 12 ? "AM" : "PM";
  return `${((h + 11) % 12) + 1}:${String(m).padStart(2, "0")} ${suffix}`;
}

/** @returns {Promise<Buffer>} */
function buildObservationReportPdf(report) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({
      size: "LETTER",
      margins: { top: MARGIN, bottom: MARGIN, left: MARGIN, right: MARGIN },
      bufferPages: true,
      info: {
        Title: "Observation Supervision Report",
        Author: "ABA Virtual",
        Subject: "Fieldwork / Clinical Supervision Observation Form",
      },
    });
    const chunks = [];
    doc.on("data", (c) => chunks.push(c));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
    try {
      draw(doc, report);
      doc.end();
    } catch (err) {
      reject(err);
    }
  });
}

const bottom = (doc) => doc.page.height - doc.page.margins.bottom;

/** Starts a new page unless `height` fits below the current position. */
function ensureSpace(doc, height) {
  if (doc.y + height > bottom(doc)) doc.addPage();
}

function title(doc) {
  doc.font("Times-Bold").fontSize(17).fillColor(NAVY).text("OBSERVATION SUPERVISION REPORT", MARGIN, doc.y, {
    width: WIDTH,
    align: "center",
  });
  doc.moveDown(0.15);
  doc.font("Times-Roman").fontSize(10).fillColor(MUTED).text("Fieldwork / Clinical Supervision Observation Form", {
    width: WIDTH,
    align: "center",
  });
  const y = doc.y + 4;
  doc.moveTo(MARGIN, y).lineTo(MARGIN + WIDTH, y).lineWidth(1.5).strokeColor(NAVY).stroke();
  doc.y = y + 4;
}

function sectionBar(doc, text, fill = BLUE) {
  doc.y += 14;
  // Never leave a heading alone at the foot of a page: it keeps at least
  // the "Comments:" label and three ruled lines (or the first table) with it.
  ensureSpace(doc, 26 + 14 + 3 * ROW + 10);
  const h = 20;
  const y = doc.y;
  doc.rect(MARGIN, y, WIDTH, h).fill(fill);
  doc.font("Times-Bold").fontSize(12).fillColor("#FFFFFF").text(printable(text), MARGIN + 6, y + 4, {
    width: WIDTH - 12,
    lineBreak: false,
  });
  doc.y = y + h + 6;
}

/** A two-row table: bold labels on grey, then the values. */
function fieldTable(doc, columns, { headerFill = GREY_FILL, headerColor = "#000000", valueFont = "Times-Roman", valueSize = 11 } = {}) {
  const colW = WIDTH / columns.length;
  const pad = 5;
  const fontOf = (c) => [c.font || valueFont, c.size || valueSize];
  const valueH = Math.max(
    22,
    ...columns.map((c) => {
      doc.font(fontOf(c)[0]).fontSize(fontOf(c)[1]);
      return doc.heightOfString(printable(c.value) || " ", { width: colW - pad * 2 }) + pad * 2;
    }),
  );
  const labelH = 18;
  ensureSpace(doc, labelH + valueH);
  const y = doc.y;
  columns.forEach((c, i) => {
    const x = MARGIN + i * colW;
    doc.rect(x, y, colW, labelH).fill(headerFill);
    doc.font("Times-Bold").fontSize(10).fillColor(headerColor).text(printable(c.label), x + pad, y + 4, {
      width: colW - pad * 2,
      lineBreak: false,
    });
    doc.font(fontOf(c)[0]).fontSize(fontOf(c)[1]).fillColor("#000000").text(printable(c.value), x + pad, y + labelH + pad, {
      width: colW - pad * 2,
    });
    doc.rect(x, y, colW, labelH + valueH).lineWidth(0.5).strokeColor(RULE).stroke();
    doc.moveTo(x, y + labelH).lineTo(x + colW, y + labelH).lineWidth(0.5).strokeColor(RULE).stroke();
  });
  doc.y = y + labelH + valueH;
}

function checkboxes(doc, options, selected) {
  const chosen = new Set(selected || []);
  for (const [key, label] of Object.entries(options)) {
    ensureSpace(doc, 18);
    const y = doc.y + 2;
    const box = 9;
    doc.rect(MARGIN + 2, y + 1, box, box).lineWidth(0.8).strokeColor("#000000").stroke();
    if (chosen.has(key)) {
      // A drawn tick, so it prints the same in every PDF viewer.
      doc
        .moveTo(MARGIN + 3.8, y + 5.6)
        .lineTo(MARGIN + 6, y + 8.2)
        .lineTo(MARGIN + 10, y + 2.5)
        .lineWidth(1.4)
        .strokeColor(NAVY)
        .stroke();
    }
    doc.font(chosen.has(key) ? "Times-Bold" : "Times-Roman").fontSize(11).fillColor("#000000");
    doc.text(printable(label), MARGIN + 18, y, { width: WIDTH - 18 });
    doc.y = Math.max(doc.y, y + 14) + 2;
  }
}

/**
 * A ruled comment box at least `rows` lines tall. The text sits on the
 * lines; long text grows the box and, if it must, carries on to the next
 * page (each page's part gets its own border).
 */
function commentBox(doc, text, rows = 3, { label = true } = {}) {
  if (label) {
    ensureSpace(doc, 14 + ROW * Math.min(rows, 3));
    doc.font("Times-Roman").fontSize(10).fillColor(MUTED).text("Comments:", MARGIN, doc.y);
    doc.y += 3;
  }
  const body = printable(text).trim();
  const pad = 6;
  const textOpts = { width: WIDTH - pad * 2, lineGap: ROW - 13.3 };
  doc.font("Times-Roman").fontSize(11);
  const textH = body ? doc.heightOfString(body, textOpts) : 0;
  const minH = rows * ROW;
  const needed = Math.max(minH, textH + pad * 2);

  // Starts here if the empty box would fit; longer text then carries on
  // to the next page, so a heading is never left alone above a gap.
  if (doc.y + Math.min(needed, minH) > bottom(doc)) doc.addPage();

  const segments = [];
  let segTop = doc.y;
  let page = doc.bufferedPageRange().start + doc.bufferedPageRange().count - 1;
  const onPage = () => {
    // Called as the text moves to a new page: the box's part on the page
    // just filled ends at its foot, and the text on the new one starts a
    // little below the box's top edge.
    segments.push({ page, top: segTop, bottom: bottom(doc) });
    page += 1;
    segTop = MARGIN;
    doc.page.margins.top = MARGIN + pad;
    doc.y = MARGIN + pad;
  };
  doc.on("pageAdded", onPage);
  if (body) {
    doc.fillColor("#000000").text(body, MARGIN + pad, segTop + pad + 2, textOpts);
  }
  doc.removeListener("pageAdded", onPage);
  const end = Math.max(doc.y + pad, segTop + (segments.length ? 0 : minH));
  segments.push({ page, top: segTop, bottom: Math.min(end, bottom(doc)) });

  const current = page;
  const textEnd = doc.y;
  for (const s of segments) {
    doc.switchToPage(s.page);
    doc.rect(MARGIN, s.top, WIDTH, s.bottom - s.top).lineWidth(0.5).strokeColor(RULE).stroke();
    // Ruled lines like the template's rows, only where nothing is written:
    // the whole box when empty, else below the text on its last page.
    const firstFree = !body ? s.top : s.page === current ? textEnd : Infinity;
    for (let y = s.top + ROW; y < s.bottom - ROW / 2; y += ROW) {
      if (y > firstFree + 2) {
        doc.moveTo(MARGIN, y).lineTo(MARGIN + WIDTH, y).lineWidth(0.5).strokeColor(RULE).stroke();
      }
    }
  }
  doc.switchToPage(current);
  doc.y = segments[segments.length - 1].bottom;
  doc.x = MARGIN;
}

/** Contact line at the top and the confidentiality footer, on every page. */
function headerAndFooter(doc) {
  const range = doc.bufferedPageRange();
  for (let i = range.start; i < range.start + range.count; i++) {
    doc.switchToPage(i);
    const savedBottom = doc.page.margins.bottom;
    doc.page.margins.bottom = 0; // writing in the margins must not add pages
    const hy = 30;
    doc.font("Times-Bold").fontSize(8).fillColor("#000000").text("Contact: ", MARGIN, hy, { continued: true, lineBreak: false });
    doc.font("Times-Roman").text(printable(REPORT_CONTACT_EMAIL), { lineBreak: false });
    const site = printable(REPORT_WEBSITE);
    const siteW = doc.font("Times-Roman").widthOfString(site);
    const labelW = doc.font("Times-Bold").widthOfString("Website: ");
    doc.font("Times-Bold").text("Website: ", MARGIN + WIDTH - siteW - labelW, hy, { continued: true, lineBreak: false });
    doc.font("Times-Roman").text(site, { lineBreak: false });

    const fy = PAGE.height - 38;
    doc.moveTo(MARGIN, fy - 5).lineTo(MARGIN + WIDTH, fy - 5).lineWidth(0.5).strokeColor(RULE).stroke();
    doc.font("Times-Roman").fontSize(8).fillColor(FOOTER);
    doc.text("Confidential — For Supervision Purposes Only", MARGIN, fy, { lineBreak: false });
    const pageText = `Page ${i - range.start + 1} of ${range.count}`;
    doc.text(pageText, MARGIN + WIDTH - doc.widthOfString(pageText), fy, { lineBreak: false });
    doc.page.margins.bottom = savedBottom;
  }
}

function draw(doc, r) {
  // ---- Page 1
  title(doc);

  sectionBar(doc, "1. Credentials of the Supervisee");
  fieldTable(doc, [
    { label: "Full Name", value: r.superviseeName },
    { label: "Credential", value: r.credential },
    { label: "Number of Registry", value: r.registryNumber },
  ]);

  sectionBar(doc, "2. Observation Details", NAVY);
  fieldTable(doc, [
    { label: "Date of Observation", value: longDate(r.observationDate) },
    {
      label: "Time Span of Observation (Start – End)",
      value: r.startTime && r.endTime ? `${time12(r.startTime)} – ${time12(r.endTime)}` : "",
    },
  ]);

  sectionBar(doc, "3. Data");
  checkboxes(doc, DATA_COLLECTION_OPTIONS, r.dataCollection);

  sectionBar(doc, "4. Prompting");
  commentBox(doc, r.promptingComments);
  sectionBar(doc, "5. Reinforcing");
  commentBox(doc, r.reinforcingComments);
  sectionBar(doc, "6. Implementation of Programs");
  commentBox(doc, r.programImplementationComments);

  // ---- Page 2, as in the template
  doc.addPage();
  doc.y = MARGIN - 14; // the bar's top spacing lines it up with page 1's title
  sectionBar(doc, "7. Ethics and Client-Centered Practice");
  checkboxes(doc, ETHICS_OPTIONS, r.ethics);
  commentBox(doc, r.ethicsComments);
  sectionBar(doc, "8. Behavior Management & Skill Acquisition");
  commentBox(doc, r.behaviorManagementComments);
  sectionBar(doc, "9. Additional Comments");
  commentBox(doc, r.additionalComments, 6, { label: false });

  doc.y += 18;
  fieldTable(
    doc,
    [
      { label: "Supervisor Signature", value: r.supervisorSignature },
      { label: "Date", value: longDate(r.signatureDate), font: "Times-Roman", size: 11 },
    ],
    { headerFill: ORANGE, headerColor: "#FFFFFF", valueFont: "Times-Italic", valueSize: 14 },
  );

  headerAndFooter(doc);
}

module.exports = { buildObservationReportPdf, longDate, time12, printable };
