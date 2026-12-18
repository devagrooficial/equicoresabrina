// Laudo montado em PDF (17/12/2026): o veterinário baixa um arquivo único para
// assinar fora do app (gov.br ou certificado digital) e depois enviar de volta.
//   pág. 1   — capa: logo, animal, proprietário, propriedade, exame, assinaturas
//   pág. 2   — resenha do animal (imagem; se for PDF, as páginas dele)
//   pág. 3+  — laudo do laboratório (PDF original; se for imagem, uma página)
// Função pura: recebe os bytes já baixados e devolve o PDF.

import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage, type PDFImage } from 'pdf-lib';
import type { FichaExam, FichaTecnica } from './fichaTecnica';
import { EXAM_LABEL } from './sgq/labels';
import { examValidity, formatBrDate } from './examStatus';
import { maskCpfCnpj } from './br';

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

  // ── Grade de dados ──
  const section = (title: string) => { text(title.toUpperCase(), M, y, 8, bold, GREEN); y -= 8; };
  const grid = (cells: [string, string | null | undefined, number?][]) => {
    // cada linha soma 3 colunas; [rótulo, valor, colunas]
    const colW = W / 3, rowH = 30;
    let col = 0;
    const rows: [string, string | null | undefined, number][][] = [[]];
    for (const [l, v, span = 1] of cells) {
      if (col + span > 3) { rows.push([]); col = 0; }
      rows[rows.length - 1].push([l, v, span]);
      col += span;
    }
    for (const row of rows) {
      let x = M;
      for (const [label, value, span] of row) {
        const w = colW * span;
        page.drawRectangle({ x, y: y - rowH, width: w, height: rowH, borderColor: LINE, borderWidth: 0.8 });
        text(label.toUpperCase(), x + 6, y - 10, 6.5, bold, MUTED);
        page.drawText(fit(bold, value || '—', 9.5, w - 12), { x: x + 6, y: y - 23, size: 9.5, font: bold, color: INK });
        x += w;
      }
      y -= rowH;
    }
    y -= 14;
  };

  const age = equine.age_years != null ? `${equine.age_years} ${equine.age_years === 1 ? 'ano' : 'anos'}` : null;
  section('Animal');
  grid([
    ['Nome', equine.name, 2], ['Espécie', equine.species],
    ['Raça', equine.breed], ['Pelagem', equine.coat], ['Sexo', equine.sex],
    ['Nascimento', [equine.birth_date ? formatBrDate(equine.birth_date) : null, age].filter(Boolean).join(' · ') || null],
    ['Nº do chip', equine.chip], ['Registro/Marca', equine.registry_brand],
  ]);
  if (equine.signs_desc) {
    const lines = wrap(font, `Sinais: ${equine.signs_desc}`, 8.5, W, 3);
    for (const l of lines) { text(l, M, y + 4, 8.5, font, INK); y -= 11; }
    y -= 6;
  }

  section('Proprietário e propriedade');
  grid([
    ['Proprietário', owner?.name, 2], ['CPF/CNPJ', owner ? maskCpfCnpj(owner.cpf_cnpj) : null],
    ['Propriedade', property?.name, 2], ['Cidade/UF', property ? [property.city, property.uf].filter(Boolean).join('/') : null],
  ]);

  const v = examValidity(exam.collection_date);
  section('Exame');
  grid([
    ['Exame', EXAM_LABEL[exam.exam_type]], ['Nº da requisição', exam.number], ['Colheita', formatBrDate(exam.collection_date)],
    ['Laboratório', exam.laboratory, 2], ['Validade estimada', v ? formatBrDate(v.until) : null],
  ]);

  // ── Anexos ──
  section('Anexos deste documento');
  const anexos = [
    input.resenha ? 'Resenha do animal (página 2)' : 'Resenha: não cadastrada pelo veterinário',
    input.laudo ? `Laudo original do laboratório (a partir da página ${input.resenha ? 3 : 2})` : 'Laudo do laboratório: ainda não disponível',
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
  const appendFile = async (file: FileBytes, titulo: string) => {
    if (/pdf/i.test(file.mime)) {
      try {
        const src = await PDFDocument.load(file.bytes, { ignoreEncryption: true });
        const pages = await doc.copyPages(src, src.getPageIndices());
        pages.forEach(p => doc.addPage(p));
        return;
      } catch { /* PDF ilegível: cai na página de aviso abaixo */ }
    }
    const p = doc.addPage(A4);
    p.drawText(pdfSafe(titulo.toUpperCase()), { x: M, y: A4[1] - M - 8, size: 9, font: bold, color: GREEN });
    p.drawText(pdfSafe(`${equine.name} · Nº ${exam.number}`), { x: M, y: A4[1] - M - 22, size: 9, font, color: MUTED });
    const img = await embedImage(doc, file);
    if (img) drawImageFitted(p, img, M, M, A4[0] - 2 * M, A4[1] - 2 * M - 40);
    else p.drawText(pdfSafe('Não foi possível incluir este arquivo no PDF. Abra-o no EquiCore.'), { x: M, y: A4[1] / 2, size: 11, font, color: INK });
  };
  if (input.resenha) await appendFile(input.resenha, 'Resenha do animal');
  if (input.laudo) await appendFile(input.laudo, 'Laudo do laboratório');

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
