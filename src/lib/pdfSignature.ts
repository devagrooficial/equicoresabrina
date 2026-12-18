// Conferência da assinatura digital de um PDF (18/12/2026). Server-only.
//
// O que é conferido, sem sair do servidor:
//   1. o PDF tem assinatura e o conteúdo não mudou depois dela (ByteRange + hash);
//   2. a assinatura foi feita com a chave do certificado que está no arquivo;
//   3. o certificado vem da ICP-Brasil ou do gov.br (cadeia até uma raiz conhecida)
//      e estava na validade na data da assinatura.
// O que NÃO é conferido: revogação do certificado (lista do emissor) e carimbo do
// tempo. A conferência oficial e completa é a do https://validar.iti.gov.br.

import * as asn1js from 'asn1js';
import { constants, createHash, verify as cryptoVerify, X509Certificate, type KeyObject } from 'node:crypto';
import { isValidCPF } from './br';
import cadeias from './certificadosConfiaveis.json';

export type SignatureKind = 'icp' | 'govbr';

export interface PdfSigner {
  name: string;
  cpf: string | null;          // só dígitos
  kind: SignatureKind;
  signedAt: string | null;     // ISO; data informada por quem assinou
}

export type SignatureFailure = 'sem_assinatura' | 'alterado' | 'invalida' | 'nao_confiavel' | 'formato';

export type PdfSignatureResult =
  | { ok: true; signers: PdfSigner[] }
  | { ok: false; reason: SignatureFailure; message: string };

export const FAILURE_MESSAGE: Record<SignatureFailure, string> = {
  sem_assinatura: 'Este PDF não tem assinatura digital. Assine no gov.br ou com o seu certificado e envie o arquivo que o assinador devolver, sem imprimir nem salvar de novo.',
  alterado: 'Este PDF foi alterado depois de assinado. Envie o arquivo exatamente como o assinador devolveu.',
  invalida: 'A assinatura deste PDF não é válida. Isso acontece quando o arquivo assinado é impresso, juntado ou salvo de novo. Envie o arquivo original do assinador.',
  nao_confiavel: 'O certificado usado não é da ICP-Brasil nem do gov.br, ou estava vencido na data da assinatura.',
  formato: 'Não foi possível ler o formato desta assinatura. Confira o arquivo em validar.iti.gov.br ou assine de novo pelo gov.br.',
};

// ─── Raízes e ACs intermediárias ─────────────────────────────────────────────

export interface TrustStore {
  roots: { kind: SignatureKind; cert: X509Certificate }[];
  intermediates: X509Certificate[];
}

let defaultTrust: TrustStore | null = null;
function loadTrust(): TrustStore {
  if (!defaultTrust) {
    const der = (b64: string) => new X509Certificate(Buffer.from(b64, 'base64'));
    defaultTrust = {
      roots: cadeias.roots.map(r => ({ kind: r.kind as SignatureKind, cert: der(r.der) })),
      intermediates: cadeias.intermediates.map(der),
    };
  }
  return defaultTrust;
}

// ─── ASN.1 ───────────────────────────────────────────────────────────────────

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Node = any;

function parse(bytes: Uint8Array): Node {
  const { result, offset } = asn1js.fromBER(new Uint8Array(bytes).buffer);
  if (offset === -1) throw new Error('ASN.1 inválido');
  return result;
}
const kids = (n: Node): Node[] => (Array.isArray(n?.valueBlock?.value) ? n.valueBlock.value : []);
const raw = (n: Node): Buffer => Buffer.from(n.valueBeforeDecodeView);
const isContext = (n: Node, tag: number) => n?.idBlock?.tagClass === 3 && n.idBlock.tagNumber === tag;
const oid = (n: Node): string => n?.valueBlock?.toString?.() ?? '';
/** Conteúdo de um OCTET STRING, inclusive o fatiado do BER. */
function octets(n: Node): Buffer {
  // sem o isConstructed: a asn1js também põe em `value` o ASN.1 que achar dentro de um campo inteiro
  return n.idBlock.isConstructed ? Buffer.concat(kids(n).map(octets)) : Buffer.from(n.valueBlock.valueHexView);
}

interface CertFields { issuer: Buffer; serial: Buffer; ski: Buffer | null; cpf: string | null }

const OID_SKI = '2.5.29.14', OID_SAN = '2.5.29.17';
const OID_ICP_PESSOA_FISICA = '2.16.76.1.3.1';   // nascimento (8) + CPF (11) + ...

function certFields(der: Uint8Array): CertFields {
  const tbs = kids(kids(parse(der))[0]);
  const i = isContext(tbs[0], 0) ? 1 : 0;        // [0] version é opcional
  const out: CertFields = { serial: Buffer.from(tbs[i].valueBlock.valueHexView), issuer: raw(tbs[i + 2]), ski: null, cpf: null };
  const exts = tbs.find(n => isContext(n, 3));
  for (const ext of kids(kids(exts)[0])) {
    const parts = kids(ext), id = oid(parts[0]);
    if (id !== OID_SKI && id !== OID_SAN) continue;
    const value = parse(octets(parts[parts.length - 1]));
    if (id === OID_SKI) { out.ski = octets(value); continue; }
    for (const name of kids(value)) {
      if (!isContext(name, 0)) continue;         // otherName
      const [type, wrapped] = kids(name);
      if (oid(type) !== OID_ICP_PESSOA_FISICA) continue;
      // só o conteúdo: o byte de tamanho do campo também pode ser lido como dígito
      const inner = kids(wrapped)[0], all = raw(inner);
      const digits = all.subarray(all.length - inner.lenBlock.length).toString('latin1').match(/^\d{8}(\d{11})/);
      if (digits && isValidCPF(digits[1])) out.cpf = digits[1];
    }
  }
  return out;
}

// ─── Assinaturas dentro do PDF ───────────────────────────────────────────────

interface RawSignature { start: number; gapEnd: number; end: number; cms: Buffer; dict: string }

/** Assinaturas com ByteRange coerente: começa no byte 0 e pula só o próprio /Contents. */
function findSignatures(pdf: Buffer): { found: RawSignature[]; broken: number } {
  const text = pdf.toString('latin1');
  const found: RawSignature[] = [];
  let broken = 0;
  for (const m of text.matchAll(/\/ByteRange\s*\[\s*(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s*\]/g)) {
    const [a, b, c, d] = m.slice(1, 5).map(Number);
    const hex = a === 0 && b < c && c + d <= pdf.length ? text.slice(b, c).match(/^<([0-9a-fA-F\s]*)>$/) : null;
    if (!hex) { broken++; continue; }
    const from = text.lastIndexOf(' obj', m.index), to = text.indexOf('endobj', Math.max(m.index, c));
    const dict = text.slice(Math.max(0, from), b) + text.slice(c, to === -1 ? c : to);
    found.push({ start: b, gapEnd: c, end: c + d, cms: Buffer.from(hex[1].replace(/\s+/g, ''), 'hex'), dict });
  }
  return { found, broken };
}

function pdfDate(dict: string): Date | null {
  const m = dict.match(/\/M\s*\(D:(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})(?:([+\-Z])(?:(\d{2})'?(\d{2})?)?)?/);
  if (!m) return null;
  const off = m[7] === '+' || m[7] === '-' ? `${m[7]}${m[8] ?? '00'}:${m[9] ?? '00'}` : 'Z';
  const d = new Date(`${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}${off}`);
  return Number.isNaN(d.getTime()) ? null : d;
}

// ─── Verificação criptográfica ───────────────────────────────────────────────

const DIGEST: Record<string, string> = {
  '2.16.840.1.101.3.4.2.1': 'sha256', '2.16.840.1.101.3.4.2.2': 'sha384', '2.16.840.1.101.3.4.2.3': 'sha512',
};
const SIGNATURE_DIGEST: Record<string, string> = {
  '1.2.840.113549.1.1.11': 'sha256', '1.2.840.113549.1.1.12': 'sha384', '1.2.840.113549.1.1.13': 'sha512',
  '1.2.840.10045.4.3.2': 'sha256', '1.2.840.10045.4.3.3': 'sha384', '1.2.840.10045.4.3.4': 'sha512',
};
const OID_RSA_PSS = '1.2.840.113549.1.1.10';
const OID_MESSAGE_DIGEST = '1.2.840.113549.1.9.4', OID_SIGNING_TIME = '1.2.840.113549.1.9.5';

interface CheckedSignature { cert: X509Certificate; cpf: string | null; embedded: X509Certificate[]; signedAt: Date | null }

class SignatureError extends Error { constructor(public reason: SignatureFailure) { super(reason); } }

function checkCms(pdf: Buffer, sig: RawSignature): CheckedSignature {
  let signedData: Node[], signerInfo: Node[];
  try {
    signedData = kids(kids(kids(parse(sig.cms))[1])[0]);
    signerInfo = kids(kids(signedData[signedData.length - 1])[0]);
    if (signerInfo.length < 5) throw new Error('SignerInfo incompleto');
  } catch { throw new SignatureError('formato'); }

  const [, sid, digestAlg] = signerInfo;
  const hasAttrs = isContext(signerInfo[3], 0);
  const sigAlg = signerInfo[hasAttrs ? 4 : 3], sigValue = signerInfo[hasAttrs ? 5 : 4];
  const digest = DIGEST[oid(kids(digestAlg)[0])];
  if (!digest || !sigValue) throw new SignatureError('formato');   // SHA-1 e afins não são aceitos

  // certificados embutidos e o de quem assinou
  const ders = kids(signedData.find(n => isContext(n, 0))).map(raw);
  const embedded: X509Certificate[] = [];
  let signer: { cert: X509Certificate; cpf: string | null } | null = null;
  const sidParts = kids(sid);
  for (const der of ders) {
    let cert: X509Certificate, f: CertFields;
    try { cert = new X509Certificate(der); f = certFields(der); } catch { continue; }
    embedded.push(cert);
    const match = isContext(sid, 0)
      ? !!f.ski?.equals(octets(sid))
      : raw(sidParts[0]).equals(f.issuer) && Buffer.from(sidParts[1].valueBlock.valueHexView).equals(f.serial);
    if (match) signer = { cert, cpf: f.cpf };
  }
  if (!signer) throw new SignatureError('formato');

  const content = [pdf.subarray(0, sig.start), pdf.subarray(sig.gapEnd, sig.end)];
  let signedBytes: Buffer, signedAt: Date | null = null;
  if (hasAttrs) {
    const attrs = new Map<string, Node>(kids(signerInfo[3]).map(a => [oid(kids(a)[0]), kids(kids(a)[1])[0]]));
    const md = attrs.get(OID_MESSAGE_DIGEST);
    const hash = createHash(digest).update(content[0]).update(content[1]).digest();
    if (!md) throw new SignatureError('formato');
    if (!octets(md).equals(hash)) throw new SignatureError('alterado');
    signedAt = attrs.get(OID_SIGNING_TIME)?.toDate?.() ?? null;
    signedBytes = raw(signerInfo[3]);
    signedBytes[0] = 0x31;                        // assina-se como SET OF, não como [0]
  } else {
    signedBytes = Buffer.concat(content);
  }

  const sigOid = oid(kids(sigAlg)[0]);
  const key: KeyObject = signer.cert.publicKey;
  let valid = false;
  try {
    valid = cryptoVerify(
      SIGNATURE_DIGEST[sigOid] ?? digest, signedBytes,
      sigOid === OID_RSA_PSS ? { key, padding: constants.RSA_PKCS1_PSS_PADDING, saltLength: constants.RSA_PSS_SALTLEN_AUTO } : key,
      octets(sigValue),
    );
  } catch { throw new SignatureError('formato'); }
  if (!valid) throw new SignatureError(hasAttrs ? 'invalida' : 'alterado');

  return { ...signer, embedded, signedAt: signedAt ?? pdfDate(sig.dict) };
}

/** Sobe a cadeia até uma raiz conhecida, com todos os certificados válidos em `at`. */
function trustedKind(leaf: X509Certificate, embedded: X509Certificate[], trust: TrustStore, at: Date): SignatureKind | null {
  const inDate = (c: X509Certificate) => new Date(c.validFrom) <= at && at <= new Date(c.validTo);
  const issued = (child: X509Certificate, ca: X509Certificate) => {
    try { return ca.ca && child.checkIssued(ca) && child.verify(ca.publicKey); } catch { return false; }
  };
  const pool = [...embedded, ...trust.intermediates];
  const climb = (cert: X509Certificate, depth: number): SignatureKind | null => {
    if (depth > 5 || !inDate(cert)) return null;
    const root = trust.roots.find(r => inDate(r.cert) && issued(cert, r.cert));
    if (root) return root.kind;
    for (const ca of pool) {
      if (ca.fingerprint256 === cert.fingerprint256 || !issued(cert, ca)) continue;
      const kind = climb(ca, depth + 1);
      if (kind) return kind;
    }
    return null;
  };
  return leaf.ca ? null : climb(leaf, 0);
}

function signerName(cert: X509Certificate): { name: string; cpf: string | null } {
  const cn = cert.subject.match(/^CN=(.+)$/m)?.[1] ?? '';
  const m = cn.match(/^(.*?):(\d{11})$/);         // e-CPF: "NOME:CPF"
  return { name: (m ? m[1] : cn.replace(/:\d{14}$/, '')).trim() || 'Nome não informado', cpf: m ? m[2] : null };
}

export function checkPdfSignature(bytes: Uint8Array, opts: { trust?: TrustStore; now?: Date } = {}): PdfSignatureResult {
  const fail = (reason: SignatureFailure): PdfSignatureResult => ({ ok: false, reason, message: FAILURE_MESSAGE[reason] });
  const pdf = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const now = opts.now ?? new Date();
  const { found, broken } = findSignatures(pdf);
  // carimbo do tempo do documento não identifica quem assinou
  const sigs = found.filter(s => !/\/ETSI\.RFC3161/.test(s.dict));
  if (sigs.length === 0) return fail(broken > 0 ? 'invalida' : 'sem_assinatura');

  try {
    const trust = opts.trust ?? loadTrust();
    const signers: PdfSigner[] = [];
    for (const sig of sigs) {
      const c = checkCms(pdf, sig);
      const at = c.signedAt ?? now;
      if (at.getTime() > now.getTime() + 86_400_000) return fail('invalida');   // data no futuro
      const kind = trustedKind(c.cert, c.embedded, trust, at);
      if (!kind) continue;
      const { name, cpf } = signerName(c.cert);
      signers.push({ name, cpf: cpf ?? c.cpf, kind, signedAt: c.signedAt?.toISOString() ?? null });
    }
    // Nada pode ter sido acrescentado depois da última assinatura. Uma segunda
    // assinatura (ex.: a do proprietário) é aceita porque também é conferida.
    const end = Math.max(...sigs.map(s => s.end));
    if (pdf.subarray(end).toString('latin1').trim() !== '') return fail('alterado');
    return signers.length ? { ok: true, signers } : fail('nao_confiavel');
  } catch (err) {
    if (err instanceof SignatureError) return fail(err.reason);
    console.error('[pdfSignature]', err);
    return fail('formato');
  }
}

// ─── Quem assinou é o veterinário do exame? ──────────────────────────────────

export type SignerMatch = 'cpf' | 'nome' | 'diferente' | 'outro_cpf';

const TITULOS = new Set(['dr', 'dra', 'doutor', 'doutora', 'de', 'da', 'do', 'das', 'dos', 'e', 'mv']);
const nameWords = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
  .split(/[^a-z]+/).filter(w => w && !TITULOS.has(w));

/** CPF manda quando os dois lados têm; senão compara o nome (o do cadastro pode ser abreviado). */
export function matchSigner(signers: PdfSigner[], vet: { full_name?: string | null; cpf?: string | null }): SignerMatch {
  const cpf = (vet.cpf ?? '').replace(/\D/g, '');
  if (cpf.length === 11 && signers.some(s => s.cpf)) return signers.some(s => s.cpf === cpf) ? 'cpf' : 'outro_cpf';
  const mine = nameWords(vet.full_name ?? '');
  if (mine.length < 2) return 'diferente';
  const same = signers.some(s => {
    const theirs = nameWords(s.name);
    return theirs[0] === mine[0] && mine.every(w => theirs.includes(w));
  });
  return same ? 'nome' : 'diferente';
}

/** CPF com o miolo à mostra, para não expor o número inteiro na tela e no banco. */
export const hideCpf = (cpf: string | null) => (cpf ? `***.${cpf.slice(3, 6)}.${cpf.slice(6, 9)}-**` : null);
