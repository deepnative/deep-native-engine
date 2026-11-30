import { inflateSync } from "node:zlib";

// #877: read the text a PDF actually draws, independently of the code that
// wrote it. It inflates each content stream and decodes the strings of its
// text-showing operators (Tj, TJ) as WinAnsi, the encoding of the PDF
// standard fonts. Enough for the standard-font invoices; not a general parser.
const WIN_ANSI_HIGH: Record<number, string> = {
  0x80: "€",
  0x82: "‚",
  0x83: "ƒ",
  0x84: "„",
  0x85: "…",
  0x86: "†",
  0x87: "‡",
  0x88: "ˆ",
  0x89: "‰",
  0x8a: "Š",
  0x8b: "‹",
  0x8c: "Œ",
  0x8e: "Ž",
  0x91: "‘",
  0x92: "’",
  0x93: "“",
  0x94: "”",
  0x95: "•",
  0x96: "–",
  0x97: "—",
  0x98: "˜",
  0x99: "™",
  0x9a: "š",
  0x9b: "›",
  0x9c: "œ",
  0x9e: "ž",
  0x9f: "Ÿ",
};
const decode = (bytes: number[]) =>
  bytes.map((b) => WIN_ANSI_HIGH[b] ?? String.fromCharCode(b)).join("");

function literal(source: string): number[] {
  const out: number[] = [];
  for (let i = 0; i < source.length; i++) {
    const c = source[i]!;
    if (c !== "\\") {
      out.push(c.charCodeAt(0));
      continue;
    }
    const next = source[++i]!;
    const escapes: Record<string, number> = {
      n: 10,
      r: 13,
      t: 9,
      b: 8,
      f: 12,
    };
    if (/[0-7]/.test(next)) {
      const digits = source.slice(i, i + 3).match(/^[0-7]{1,3}/)![0];
      out.push(parseInt(digits, 8));
      i += digits.length - 1;
    } else out.push(escapes[next] ?? next.charCodeAt(0));
  }
  return out;
}
const hex = (source: string) =>
  (source.replace(/\s/g, "").match(/../g) ?? []).map((h) => parseInt(h, 16));

/** Each text-showing operation's string, in drawing order. */
export function pdfTextRuns(pdf: Buffer): string[] {
  const raw = pdf.toString("latin1");
  const runs: string[] = [];
  const stream = /stream\r?\n/g;
  let match: RegExpExecArray | null;
  while ((match = stream.exec(raw))) {
    const start = match.index + match[0].length,
      end = raw.indexOf("endstream", start);
    let content: string;
    try {
      content = inflateSync(pdf.subarray(start, end)).toString("latin1");
    } catch {
      content = raw.slice(start, end);
    }
    const op =
      /\[((?:[^\]\\]|\\.)*)\]\s*TJ|(<[0-9a-fA-F\s]*>|\((?:[^)\\]|\\.)*\))\s*Tj/g;
    let m: RegExpExecArray | null;
    while ((m = op.exec(content))) {
      const body = m[1] ?? m[2]!;
      const parts = body.match(/<[0-9a-fA-F\s]*>|\((?:[^)\\]|\\.)*\)/g) ?? [];
      runs.push(
        parts
          .map((p) =>
            decode(
              p.startsWith("<") ? hex(p.slice(1, -1)) : literal(p.slice(1, -1)),
            ),
          )
          .join(""),
      );
    }
  }
  return runs;
}

/** All drawn text, runs joined by single spaces. */
export const pdfText = (pdf: Buffer) =>
  pdfTextRuns(pdf).join(" ").replace(/\s+/g, " ").trim();

/** A supertest parser that keeps a binary response body as a Buffer. */
export function binaryBody(
  res: NodeJS.EventEmitter,
  done: (error: Error | null, body: Buffer) => void,
) {
  const chunks: Buffer[] = [];
  res.on("data", (chunk: Buffer) => chunks.push(chunk));
  res.on("end", () => done(null, Buffer.concat(chunks)));
}
