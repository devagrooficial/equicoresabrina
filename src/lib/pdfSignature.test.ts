import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { X509Certificate } from 'node:crypto';
import { PDFDocument } from 'pdf-lib';
import { checkPdfSignature, hideCpf, matchSigner, type PdfSigner, type TrustStore } from './pdfSignature';
import { signersText } from './documentSigners';

// PDFs fictícios assinados com uma AC criada só para teste (ac-teste.pem)
const file = (n: string) => new Uint8Array(readFileSync(`src/lib/__fixtures__/${n}`));
const trust: TrustStore = { roots: [{ kind: 'icp', cert: new X509Certificate(file('ac-teste.pem')) }], intermediates: [] };
const check = (b: Uint8Array) => checkPdfSignature(b, { trust });
const reason = (b: Uint8Array) => { const r = check(b); return r.ok ? 'ok' : r.reason; };
const um = file('assinado-vet.pdf');

describe('checkPdfSignature', () => {
  it('aceita assinatura válida e lê nome, CPF e data', () => {
    const r = check(um);
    expect(r).toMatchObject({ ok: true, signers: [{ name: 'ANA PAULA EXEMPLO RIBEIRO', cpf: '11144477735', kind: 'icp' }] });
    expect(r.ok && r.signers[0].signedAt).toMatch(/^2026-12-18T/);
  });
  it('aceita a segunda assinatura (chave EC, CPF só no certificado)', () => {
    const r = check(file('assinado-vet-e-dono.pdf'));
    expect(r.ok && r.signers.map(s => [s.name, s.cpf])).toEqual([
      ['ANA PAULA EXEMPLO RIBEIRO', '11144477735'], ['JOAO CARLOS EXEMPLO DA SILVA', '52998224725'],
    ]);
  });
  it('recusa arquivo alterado em um bit, antes ou depois do espaço da assinatura', () => {
    for (const at of [200, um.length - 20]) {
      const t = um.slice(); t[at] ^= 1;
      expect(reason(t)).toBe('alterado');
    }
  });
  it('recusa conteúdo acrescentado depois da assinatura', () => {
    expect(reason(new Uint8Array(Buffer.concat([um, Buffer.from('9 0 obj\n<< >>\nendobj\n')])))).toBe('alterado');
  });
  it('recusa ByteRange que não começa no início ou esconde bytes', () => {
    const t = Buffer.from(um).toString('latin1');
    const troca = (f: (n: number[]) => number[]) => {
      const m = t.match(/\/ByteRange \[ (\d+) (\d+) (\d+) (\d+) \]/)!;
      const novo = `/ByteRange [ ${f(m.slice(1, 5).map(Number)).join(' ')} ]`;
      return new Uint8Array(Buffer.from(t.replace(m[0], novo), 'latin1'));
    };
    expect(reason(troca(([, b, c, d]) => [9, b, c, d]))).toBe('invalida');
    expect(reason(troca(([a, b, c, d]) => [a, b - 5, c, d]))).toBe('invalida');
  });
  it('recusa PDF sem assinatura e PDF assinado que foi salvo de novo', async () => {
    const d = await PDFDocument.create(); d.addPage();
    expect(reason(await d.save())).toBe('sem_assinatura');
    expect(reason(await (await PDFDocument.load(um)).save({ useObjectStreams: false }))).toBe('invalida');
  });
  it('recusa certificado que não é ICP-Brasil nem gov.br (lista oficial embutida)', () => {
    expect(checkPdfSignature(um)).toMatchObject({ ok: false, reason: 'nao_confiavel' });
  });
  it('recusa assinatura com data no futuro', () => {
    expect(checkPdfSignature(um, { trust, now: new Date('2026-12-01') })).toMatchObject({ ok: false, reason: 'invalida' });
  });
});

describe('matchSigner', () => {
  const s = (name: string, cpf: string | null = null): PdfSigner => ({ name, cpf, kind: 'icp', signedAt: null });
  it('CPF decide quando os dois lados têm', () => {
    expect(matchSigner([s('OUTRO NOME', '11144477735')], { full_name: 'Ana Ribeiro', cpf: '111.444.777-35' })).toBe('cpf');
    expect(matchSigner([s('ANA RIBEIRO', '52998224725')], { full_name: 'Ana Ribeiro', cpf: '11144477735' })).toBe('outro_cpf');
  });
  it('sem CPF no cadastro compara o nome, com título, acento e nome abreviado', () => {
    const ana = [s('ANA PAULA EXEMPLO RIBEIRO', '11144477735')];
    expect(matchSigner(ana, { full_name: 'Dra. Ana Ribeiro' })).toBe('nome');
    expect(matchSigner([s('JOSE DA CONCEICAO')], { full_name: 'José Conceição' })).toBe('nome');
    expect(matchSigner(ana, { full_name: 'Paula Ribeiro' })).toBe('diferente');
    expect(matchSigner(ana, { full_name: 'Ana' })).toBe('diferente');
    expect(matchSigner(ana, {})).toBe('diferente');
  });
});

describe('selo', () => {
  it('texto do selo e CPF mascarado', () => {
    expect(hideCpf('11144477735')).toBe('***.444.777-**');
    expect(signersText([{ name: 'ANA', cpf: null, kind: 'govbr', signedAt: '2026-12-18T13:00:00.000Z' }])).toBe('Assinado por ANA (gov.br) em 18/12/2026, 10:00');
    expect(signersText(null)).toBeNull();
  });
});
