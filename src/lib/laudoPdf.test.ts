import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { PDFArray, PDFDict, PDFDocument, PDFName, PDFRawStream, decodePDFRawStream } from 'pdf-lib';
import { buildLaudoPdf, mimeFromPath, pdfSafe } from './laudoPdf';
import { idadeTexto, laudoDados } from './laudoDados';

const ficha: any = {
  equine: { id: 'e1', name: 'TROVÃO DA SERRA', species: 'Equino', breed: 'Quarto de Milha', coat: 'Alazã Tostada', sex: 'Macho',
    birth_date: '2019-03-12', age_years: 7, registry_brand: 'ABQM 123456', chip: '982000123456789',
    signs_desc: 'Estrela na testa → calçado do posterior esquerdo 🐴', resenha_url: null, owner_id: 'o', property_id: 'p', vet_id: 'v' },
  owner: { id: 'o', name: 'José da Conceição', cpf_cnpj: '12345678909' },
  property: { id: 'p', name: 'Haras Boa Vista', city: 'Cuiabá', uf: 'MT', classification: null, oesa_code: null },
  vet: { id: 'v', full_name: 'Dra. Exemplo', crmv: 'MT-1234', specialty: null },
  exams: [], healthGroups: [], resenhaUrl: null, resenhaIsImage: false, photoUrl: null, photoIsImage: false,
};
const exam: any = { id: 'x1', equine_id: 'e1', exam_type: 'aieidga', number: '2026/0451', collection_date: '2026-11-28', laboratory: 'Lab Central', laudo_available: true, sgq_code: '1' };

async function fakePdf(pages: number): Promise<Uint8Array> {
  const d = await PDFDocument.create();
  for (let i = 0; i < pages; i++) d.addPage();
  return d.save();
}

describe('buildLaudoPdf', () => {
  it('monta capa + resenha (imagem) + laudo (PDF de 2 páginas)', async () => {
    const logo = { bytes: new Uint8Array(readFileSync('public/images/logodark.png')), mime: 'image/png' };
    const resenha = { bytes: new Uint8Array(readFileSync('public/images/favicon.png')), mime: 'image/png' };
    const laudo = { bytes: await fakePdf(2), mime: 'application/pdf' };
    const out = await buildLaudoPdf({ ficha, exam, logo, resenha, laudo });
    const parsed = await PDFDocument.load(out);
    expect(parsed.getPageCount()).toBe(4);
  });

  it('funciona sem logo, resenha e laudo (só a capa)', async () => {
    const parsed = await PDFDocument.load(await buildLaudoPdf({ ficha, exam }));
    expect(parsed.getPageCount()).toBe(1);
  });

  it('laudo já assinado: páginas sem campo de assinatura e original anexado byte a byte', async () => {
    const original = new Uint8Array(readFileSync('src/lib/__fixtures__/assinado-vet.pdf'));
    const out = await PDFDocument.load(await buildLaudoPdf({ ficha, exam, laudo: { bytes: original, mime: 'application/pdf' } }));
    expect(out.getPageCount()).toBe(2);
    expect(out.getPage(1).node.Annots()?.size() ?? 0).toBe(0);
    // o desenho da assinatura continua na página
    const xobjects = out.getPage(1).node.Resources()!.lookup(PDFName.of('XObject'), PDFDict);
    expect(xobjects.keys().some(k => k.asString().startsWith('/Assinatura'))).toBe(true);
    const files = out.catalog.lookup(PDFName.of('Names'), PDFDict).lookup(PDFName.of('EmbeddedFiles'), PDFDict).lookup(PDFName.of('Names'), PDFArray);
    const stream = files.lookup(1, PDFDict).lookup(PDFName.of('EF'), PDFDict).lookup(PDFName.of('F')) as PDFRawStream;
    expect(Buffer.from(decodePDFRawStream(stream).decode()).equals(Buffer.from(original))).toBe(true);
  });

  it('laudo sem assinatura digital não vira anexo', async () => {
    const out = await PDFDocument.load(await buildLaudoPdf({ ficha, exam, laudo: { bytes: await fakePdf(1), mime: 'application/pdf' } }));
    expect(out.catalog.has(PDFName.of('Names'))).toBe(false);
  });

  it('PDF de laudo corrompido vira página de aviso, sem quebrar', async () => {
    const out = await buildLaudoPdf({ ficha, exam, laudo: { bytes: new Uint8Array([1, 2, 3]), mime: 'application/pdf' } });
    expect((await PDFDocument.load(out)).getPageCount()).toBe(2);
  });
});

describe('pdfSafe e mimeFromPath', () => {
  it('mantém acentos e troca o que a fonte não tem', () => {
    expect(pdfSafe('Alazã · Conceição → ok 🐴')).toBe('Alazã · Conceição -> ok');
  });
  it('tipo pelo final do caminho', () => {
    expect(mimeFromPath('a/b/laudo.PDF')).toBe('application/pdf');
    expect(mimeFromPath('x.jpeg?token=1')).toBe('image/jpeg');
  });
});

describe('laudoDados (quadro no formato da requisição SGQ)', () => {
  it('idade em anos e meses, como no portal', () => {
    const hoje = new Date(2026, 11, 17);
    expect(idadeTexto('2024-05-10', 2, hoje)).toBe('2 ANOS 7 M');
    expect(idadeTexto('2025-12-17', null, hoje)).toBe('1 ANO');
    expect(idadeTexto('2026-09-01', null, hoje)).toBe('3 M');
    expect(idadeTexto(null, 7, hoje)).toBe('7 ANOS');
    expect(idadeTexto(null, null, hoje)).toBe('—');
  });
  it('campos na ordem do modelo e título do exame', () => {
    const d = laudoDados(ficha, exam, new Date(2026, 11, 17));
    expect(d.title).toMatch(/anemia infecciosa equina por IDGA/);
    expect(d.rows.map(r => r[0].label)).toEqual(['Laboratório', 'Proprietário do Animal', 'Médico Veterinário Requisitante', 'Nome/Nº do Animal', 'Raça', 'Propriedade onde se encontra o animal', 'Endereço da Propriedade']);
    for (const r of d.rows) expect(r.reduce((s, c) => s + c.w, 0)).toBeCloseTo(1, 5);
    expect(d.pelagem).toBe('Alazã Tostada');
  });
});
