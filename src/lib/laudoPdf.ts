// Laudo montado em PDF (17/12/2026): o veterinário baixa um arquivo único para
// assinar fora do app (gov.br ou certificado digital) e depois enviar de volta.
//   pág. 1   — capa: logo, quadro de dados no formato da requisição do portal
//              SGQ (laudoDados.ts), anexos e assinaturas
//   pág. 2   — resenha do animal (imagem; se for PDF, as páginas dele)
//   pág. 3+  — laudo do laboratório (PDF original; se for imagem, uma página)
// PDF que já chega assinado digitalmente perde a assinatura ao ter as páginas
// copiadas (18/12/2026): as páginas entram só para leitura e o arquivo original,
// com a assinatura intacta, vai anexado dentro do PDF montado.
// Função pura: recebe os bytes já baixados e devolve o PDF.

import {
  PDFArray, PDFDict, PDFDocument, PDFName, PDFNumber, PDFRef, PDFStream, StandardFonts,
  concatTransformationMatrix, drawObject, popGraphicsState, pushGraphicsState, rgb,
  type PDFFont, type PDFPage, type PDFImage,
} from 'pdf-lib';
import type { FichaExam, FichaTecnica } from './fichaTecnica';
import { EXAM_LABEL } from './sgq/labels';
import { maskCpfCnpj } from './br';
import { CLASSIFICACAO_LEGENDA, laudoDados } from './laudoDados';

export interface FileBytes { bytes: Uint8Array; mime: string }

export interface LaudoPdfInput {
  ficha: FichaTecnica;
  exam: FichaExam;
  logo?: FileBytes | null;
  resenha?: FileBytes | null;
  laudo?: FileBytes | null;
  now?: Date;
}

const A4: [number, number] = [595.28, 841.89];
const M = 42;                                  // margem
const GREEN = rgb(0.075, 0.518, 0.443);        // #138471
const INK = rgb(0.09, 0.125, 0.114);
const MUTED = rgb(0.42, 0.467, 0.455);
const LINE = rgb(0.874, 0.902, 0.89);

// Helvetica padrão usa WinAnsi: troca o que não cabe nela (o resto do português cabe)
const WIN_ANSI_EXTRA = new Set('–—‘’‚“”„•…€™†‡ˆ‰Š‹ŒŽ˜šœžŸ');
export function pdfSafe(text: string | null | undefined): string {
  return [...String(text ?? '')]
    .map(ch => {
      const code = ch.codePointAt(0)!;
      if (ch === '\n' || ch === '\t') return ' ';
      if ((code >= 0x20 && code <= 0x7e) || (code >= 0xa0 && code <= 0xff) || WIN_ANSI_EXTRA.has(ch)) return ch;
      if (ch === '→') return '->';
      return '';
    })
    .join('')
    .replace(/\s+/g, ' ')
    .trim();
}

function fit(font: PDFFont, text: string, size: number, maxWidth: number): string {
  let t = pdfSafe(text);
  if (font.widthOfTextAtSize(t, size) <= maxWidth) return t;
  while (t.length > 1 && font.widthOfTextAtSize(`${t}…`, size) > maxWidth) t = t.slice(0, -1);
  return `${t}…`;
}

function wrap(font: PDFFont, text: string, size: number, maxWidth: number, maxLines = 3): string[] {
  const words = pdfSafe(text).split(' ');
  const lines: string[] = [];
  let line = '';
  for (const w of words) {
    const next = line ? `${line} ${w}` : w;
    if (font.widthOfTextAtSize(next, size) <= maxWidth) { line = next; continue; }
    if (line) lines.push(line);
    line = w;
    if (lines.length === maxLines) break;
  }
  if (line && lines.length < maxLines) lines.push(line);
  if (lines.length === maxLines && words.join(' ') !== lines.join(' ')) lines[maxLines - 1] = fit(font, `${lines[maxLines - 1]}…`, size, maxWidth);
  return lines;
}

async function embedImage(doc: PDFDocument, file: FileBytes): Promise<PDFImage | null> {
  try {
    if (/png/i.test(file.mime)) return await doc.embedPng(file.bytes);
    if (/jpe?g/i.test(file.mime)) return await doc.embedJpg(file.bytes);
  } catch { /* arquivo corrompido ou formato inesperado */ }
  return null;
}

function drawImageFitted(page: PDFPage, img: PDFImage, x: number, y: number, w: number, h: number) {
  const scale = Math.min(w / img.width, h / img.height, 1.5);
  const dw = img.width * scale, dh = img.height * scale;
  page.drawImage(img, { x: x + (w - dw) / 2, y: y + (h - dh) / 2, width: dw, height: dh });
}

const numbers = (a: PDFArray | undefined): number[] | null => {
  const n = a?.asArray().map(v => (a.context.lookup(v) instanceof PDFNumber ? (a.context.lookup(v) as PDFNumber).asNumber() : NaN));
  return n && n.length >= 4 && n.every(Number.isFinite) ? n : null;
};

/** O campo é de assinatura? (/FT pode estar no pai do widget) */
function isSignatureWidget(annot: PDFDict): boolean {
  for (let d: PDFDict | undefined = annot, i = 0; d && i < 5; i++) {
    const ft = d.lookup(PDFName.of('FT'));
    if (ft) return ft === PDFName.of('Sig');
    d = d.lookupMaybe(PDFName.of('Parent'), PDFDict);
  }
  return false;
}

/**
 * Troca os campos de assinatura pelo desenho deles. Copiados como campo, os
 * leitores de PDF acusariam "assinatura inválida" num laudo que é legítimo.
 */
function flattenSignatures(page: PDFPage) {
  const annots = page.node.Annots();
  if (!annots) return;
  for (let i = annots.size() - 1; i >= 0; i--) {
    const annot = annots.lookup(i);
    if (!(annot instanceof PDFDict) || !isSignatureWidget(annot)) continue;
    const ref = annot.lookupMaybe(PDFName.of('AP'), PDFDict)?.get(PDFName.of('N'));
    const form = ref instanceof PDFRef ? page.doc.context.lookup(ref) : undefined;
    const rect = numbers(annot.lookupMaybe(PDFName.of('Rect'), PDFArray));
    if (ref instanceof PDFRef && form instanceof PDFStream && rect) {
      const bbox = numbers(form.dict.lookupMaybe(PDFName.of('BBox'), PDFArray));
      const m = form.dict.lookupMaybe(PDFName.of('Matrix'), PDFArray);
      const [a, b, c, d, e, f] = numbers(m) ?? [1, 0, 0, 1, 0, 0];
      if (bbox) {
        // caixa do desenho (já com a /Matrix dele) esticada para o /Rect do campo
        const xs = [0, 2].flatMap(x => [1, 3].map(y => a * bbox[x] + c * bbox[y] + e));
        const ys = [0, 2].flatMap(x => [1, 3].map(y => b * bbox[x] + d * bbox[y] + f));
        const x0 = Math.min(...xs), y0 = Math.min(...ys), w = Math.max(...xs) - x0, h = Math.max(...ys) - y0;
        if (w > 0 && h > 0) {
          const sx = Math.abs(rect[2] - rect[0]) / w, sy = Math.abs(rect[3] - rect[1]) / h;
          const key = page.node.newXObject('Assinatura', ref);
          page.pushOperators(
            pushGraphicsState(),
            concatTransformationMatrix(sx, 0, 0, sy, Math.min(rect[0], rect[2]) - x0 * sx, Math.min(rect[1], rect[3]) - y0 * sy),
            drawObject(key),
            popGraphicsState(),
          );
        }
      }
    }
    annots.remove(i);
  }
}

/** Abre o PDF de um anexo e diz se ele traz assinatura digital; null = ilegível ou não é PDF. */
async function openPdf(file: FileBytes | null | undefined): Promise<{ src: PDFDocument; signed: boolean } | null> {
  if (!file || !/pdf/i.test(file.mime)) return null;
  try {
    const src = await PDFDocument.load(file.bytes, { ignoreEncryption: true });
    const signed = src.context.enumerateIndirectObjects()
      .some(([, o]) => o instanceof PDFDict && o.has(PDFName.of('ByteRange')));
    return { src, signed };
  } catch { return null; }
}

export async function buildLaudoPdf(input: LaudoPdfInput): Promise<Uint8Array> {
  const { ficha, exam } = input;
  const { equine, owner, property, vet } = ficha;
  const doc = await PDFDocument.create();
  doc.setTitle(pdfSafe(`Laudo ${exam.number} — ${equine.name}`));
  doc.setAuthor('EquiCore');
  doc.setCreator('EquiCore (equicore.com.br)');
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const logo = input.logo ? await embedImage(doc, input.logo) : null;
  const laudoPdf = await openPdf(input.laudo);

  const page = doc.addPage(A4);
  const W = A4[0] - 2 * M;
  let y = A4[1] - M;

  const text = (t: string, x: number, yy: number, size: number, f = font, color = INK) =>
    page.drawText(pdfSafe(t), { x, y: yy, size, font: f, color });

  // ── Cabeçalho ──
  if (logo) drawImageFitted(page, logo, M, y - 36, 130, 36);
  else text('EquiCore', M, y - 26, 22, bold, GREEN);
  const right = (t: string, yy: number, size: number, f: PDFFont, color = INK) => {
    const s = fit(f, t, size, W - 150);
    page.drawText(s, { x: A4[0] - M - f.widthOfTextAtSize(s, size), y: yy, size, font: f, color });
  };
  right('LAUDO DE EXAME', y - 8, 8, bold, MUTED);
  right(EXAM_LABEL[exam.exam_type] ?? 'Exame', y - 24, 15, bold);
  right(`Nº ${exam.number} · ${equine.name}`, y - 37, 9, font, MUTED);
  y -= 48;
  page.drawRectangle({ x: M, y, width: W, height: 2.5, color: GREEN });
  y -= 18;

  // ── Quadro de dados no formato da requisição do portal SGQ ──
  // caixas com borda fina, rótulo pequeno em cima e o valor embaixo
  const dados = laudoDados(ficha, exam, input.now ?? new Date());
  const BORDER = rgb(0.2, 0.2, 0.2);
  const LBL = 6.2, VAL = 8.6, LH = 10.4, PAD = 3.5;
  const box = (x: number, top: number, w: number, h: number) =>
    page.drawRectangle({ x, y: top - h, width: w, height: h, borderColor: BORDER, borderWidth: 0.6 });

  // título
  const tituloH = 17;
  box(M, y, W, tituloH);
  const titulo = fit(bold, dados.title.toUpperCase(), 9, W - 10);
  page.drawText(titulo, { x: M + (W - bold.widthOfTextAtSize(titulo, 9)) / 2, y: y - 11.5, size: 9, font: bold, color: INK });
  y -= tituloH;

  for (const row of dados.rows) {
    const cells = row.map(c => {
      const w = W * c.w, inner = w - 2 * PAD;
      const labels = wrap(font, `${c.label}:`, LBL, inner, 2);
      let size = c.big ? 12 : VAL;
      if (c.big) while (size > 8 && bold.widthOfTextAtSize(pdfSafe(c.value), size) > inner) size -= 0.5;
      const lines = c.big ? [fit(bold, c.value, size, inner)] : wrap(font, c.value, size, inner, 3);
      const top = PAD + labels.length * (LBL + 1) + 2;       // onde começa o valor, abaixo do rótulo
      return { c, w, size, labels, lines, top, h: top + lines.length * LH + (c.big ? 6 : 1) };
    });
    const rowH = Math.max(26, ...cells.map(k => k.h));
    let x = M;
    for (const { c, w, size, labels, lines, top } of cells) {
      box(x, y, w, rowH);
      labels.forEach((l, i) => page.drawText(l, { x: x + PAD, y: y - PAD - (i + 1) * (LBL + 1) + 1.5, size: LBL, font, color: INK }));
      lines.forEach((l, i) => {
        page.drawText(l, { x: x + PAD, y: y - top - (i + 1) * LH + 2 + (c.big ? -4 : 0), size, font: c.big ? bold : font, color: INK });
      });
      x += w;
    }
    y -= rowH;
  }

  // pelagem (caixa menor, solta) e descrição do animal
  y -= 6;
  const pelW = W * 0.32, pelLines = wrap(font, dados.pelagem, VAL, pelW - 2 * PAD, 2);
  const pelH = PAD + LBL + 3 + pelLines.length * LH + 1;
  box(M, y, pelW, pelH);
  text('Pelagem:', M + PAD, y - PAD - LBL + 1, LBL);
  pelLines.forEach((l, i) => text(l, M + PAD, y - PAD - LBL - 3 - (i + 1) * LH + 2, VAL));
  y -= pelH + 6;

  const descLines = wrap(font, dados.descricao, VAL, W - 2 * PAD, 5);
  const descH = Math.max(54, PAD + LBL + 6 + descLines.length * LH + 4);
  box(M, y, W, descH);
  text('Descrição do Animal:', M + PAD, y - PAD - LBL + 1, LBL);
  descLines.forEach((l, i) => text(l, M + PAD, y - PAD - LBL - 6 - (i + 1) * LH + 2, VAL));
  y -= descH + 4;
  text(CLASSIFICACAO_LEGENDA, M, y - 6, 6, font, MUTED);
  y -= 26;

  // ── Anexos ──
  text('ANEXOS DESTE DOCUMENTO', M, y, 8, bold, GREEN); y -= 8;
  const anexos = [
    input.resenha ? 'Resenha do animal (página 2)' : 'Resenha: não cadastrada pelo veterinário',
    input.laudo ? `Laudo original do laboratório (a partir da página ${input.resenha ? 3 : 2})` : 'Laudo do laboratório: ainda não disponível',
    ...(laudoPdf?.signed ? ['Arquivo original do laboratório, com a assinatura digital dele, anexado dentro deste PDF'] : []),
  ];
  y -= 4;
  for (const a of anexos) { text(`•  ${a}`, M, y, 9, font, INK); y -= 13; }

  // ── Assinaturas (rodapé da capa) ──
  const signY = M + 110;
  text('Local e data: ______________________________________, ____/____/________', M, signY + 46, 9, font, MUTED);
  const half = (W - 30) / 2;
  const signer = (x: number, name: string, sub: string) => {
    page.drawLine({ start: { x, y: signY }, end: { x: x + half, y: signY }, thickness: 0.8, color: INK });
    const n = fit(bold, name, 10, half), s = fit(font, sub, 8.5, half);
    page.drawText(n, { x: x + (half - bold.widthOfTextAtSize(n, 10)) / 2, y: signY - 14, size: 10, font: bold, color: INK });
    page.drawText(s, { x: x + (half - font.widthOfTextAtSize(s, 8.5)) / 2, y: signY - 26, size: 8.5, font, color: MUTED });
  };
  signer(M, vet?.full_name || 'Médico veterinário responsável', vet?.crmv ? `CRMV ${vet.crmv}` : 'CRMV ____________');
  signer(M + half + 30, owner?.name || 'Proprietário', owner ? `CPF/CNPJ ${maskCpfCnpj(owner.cpf_cnpj)}` : 'Proprietário');

  const now = input.now ?? new Date();
  const geradoEm = now.toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', dateStyle: 'short', timeStyle: 'short' });
  page.drawLine({ start: { x: M, y: M + 18 }, end: { x: A4[0] - M, y: M + 18 }, thickness: 0.6, color: LINE });
  text(`Documento gerado pelo EquiCore em ${geradoEm}`, M, M + 6, 7.5, font, MUTED);
  const site = 'equicore.com.br';
  page.drawText(site, { x: A4[0] - M - font.widthOfTextAtSize(site, 7.5), y: M + 6, size: 7.5, font, color: MUTED });

  // ── Página da resenha ──
  const appendFile = async (file: FileBytes, titulo: string, opened: Awaited<ReturnType<typeof openPdf>>, anexo: string) => {
    if (opened) {
      const { src, signed } = opened;
      try {
        src.getPages().forEach(flattenSignatures);
        const pages = await doc.copyPages(src, src.getPageIndices());
        pages.forEach(p => doc.addPage(p));
        if (signed) await doc.attach(file.bytes, anexo, { mimeType: 'application/pdf', description: `${titulo} (arquivo original assinado)` });
        return;
      } catch (err) { console.error('[laudoPdf] anexo', err); /* cai na página de aviso abaixo */ }
    }
    const p = doc.addPage(A4);
    p.drawText(pdfSafe(titulo.toUpperCase()), { x: M, y: A4[1] - M - 8, size: 9, font: bold, color: GREEN });
    p.drawText(pdfSafe(`${equine.name} · Nº ${exam.number}`), { x: M, y: A4[1] - M - 22, size: 9, font, color: MUTED });
    const img = await embedImage(doc, file);
    if (img) drawImageFitted(p, img, M, M, A4[0] - 2 * M, A4[1] - 2 * M - 40);
    else p.drawText(pdfSafe('Não foi possível incluir este arquivo no PDF. Abra-o no EquiCore.'), { x: M, y: A4[1] / 2, size: 11, font, color: INK });
  };
  if (input.resenha) await appendFile(input.resenha, 'Resenha do animal', await openPdf(input.resenha), 'resenha-original.pdf');
  if (input.laudo) await appendFile(input.laudo, 'Laudo do laboratório', laudoPdf, 'laudo-original-do-laboratorio.pdf');

  return doc.save();
}

export function mimeFromPath(path: string | null | undefined): string {
  const ext = String(path ?? '').split('?')[0].split('.').pop()?.toLowerCase() ?? '';
  if (ext === 'pdf') return 'application/pdf';
  if (ext === 'png') return 'image/png';
  if (ext === 'jpg' || ext === 'jpeg') return 'image/jpeg';
  if (ext === 'webp') return 'image/webp';
  return 'application/octet-stream';
}
