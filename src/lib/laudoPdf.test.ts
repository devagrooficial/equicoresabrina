import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { PDFDocument } from 'pdf-lib';
import { buildLaudoPdf, mimeFromPath, pdfSafe } from './laudoPdf';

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
