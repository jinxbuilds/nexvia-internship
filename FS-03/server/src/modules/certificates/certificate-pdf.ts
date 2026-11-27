import { PDFDocument, rgb, StandardFonts, type PDFFont } from "pdf-lib";

export interface CertificateContent {
  studentName: string;
  courseTitle: string;
  instructorName: string;
  issuedAt: Date;
  code: string;
  /** Where the code can be checked, e.g. https://example.com/verify/FS3-XXXX-XXXX-XXXX. */
  verifyUrl: string | null;
}

const PAGE = { width: 842, height: 595 }; // A4 landscape, in points
const INK = rgb(0.1, 0.12, 0.2);
const ACCENT = rgb(0.31, 0.27, 0.9);
const MUTED = rgb(0.4, 0.43, 0.5);

/** The standard PDF fonts only draw WinAnsi characters; anything else is replaced so a name never makes drawing fail. */
function drawable(font: PDFFont, text: string): string {
  const supported = font.getCharacterSet();
  return Array.from(text.normalize("NFC"))
    .map((ch) => (supported.includes(ch.codePointAt(0)!) ? ch : "?"))
    .join("");
}

function centered(page: ReturnType<PDFDocument["addPage"]>, font: PDFFont, raw: string, y: number, size: number, maxWidth: number, color = INK) {
  const text = drawable(font, raw);
  // Long names and titles shrink to fit the page instead of running off it.
  let fitted = size;
  while (fitted > 10 && font.widthOfTextAtSize(text, fitted) > maxWidth) fitted -= 1;
  page.drawText(text, { x: (PAGE.width - font.widthOfTextAtSize(text, fitted)) / 2, y, size: fitted, font, color });
}

const formatDate = (d: Date) => d.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });

/** Renders the certificate as a one-page PDF. */
export async function renderCertificate(content: CertificateContent): Promise<Buffer> {
  const pdf = await PDFDocument.create();
  pdf.setTitle(`Certificate of completion: ${drawable(await pdf.embedFont(StandardFonts.Helvetica), content.courseTitle)}`);
  pdf.setProducer("FS-03 Learn");
  const page = pdf.addPage([PAGE.width, PAGE.height]);
  const regular = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const italic = await pdf.embedFont(StandardFonts.HelveticaOblique);
  const textWidth = PAGE.width - 160;

  page.drawRectangle({ x: 24, y: 24, width: PAGE.width - 48, height: PAGE.height - 48, borderColor: ACCENT, borderWidth: 3 });
  page.drawRectangle({ x: 34, y: 34, width: PAGE.width - 68, height: PAGE.height - 68, borderColor: ACCENT, borderWidth: 0.75 });

  centered(page, bold, "FS-03 LEARN", 500, 14, textWidth, ACCENT);
  centered(page, bold, "Certificate of Completion", 450, 36, textWidth);
  centered(page, regular, "This certifies that", 400, 14, textWidth, MUTED);
  centered(page, bold, content.studentName, 345, 34, textWidth, ACCENT);
  centered(page, regular, "has successfully completed the course", 300, 14, textWidth, MUTED);
  centered(page, bold, content.courseTitle, 255, 26, textWidth);
  centered(page, italic, `Instructor: ${content.instructorName}`, 205, 14, textWidth);
  centered(page, regular, `Issued on ${formatDate(content.issuedAt)}`, 180, 14, textWidth);

  centered(page, bold, `Verification code: ${content.code}`, 110, 13, textWidth);
  centered(
    page,
    regular,
    content.verifyUrl ? `Verify this certificate at ${content.verifyUrl}` : "Verify this certificate with its code on the FS-03 Learn verification page.",
    88,
    10,
    textWidth,
    MUTED,
  );

  return Buffer.from(await pdf.save());
}
