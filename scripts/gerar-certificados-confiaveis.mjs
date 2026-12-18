// Gera src/lib/certificadosConfiaveis.json, usado por src/lib/pdfSignature.ts.
// Rodar de novo quando o ITI credenciar ACs novas (assinatura boa recusada como
// "não é da ICP-Brasil"):
//   1. baixe e extraia https://acraiz.icpbrasil.gov.br/credenciadas/CertificadosAC-ICP-Brasil/ACcompactado.zip
//   2. baixe http://repo.iti.br/docs/Cadeia_GovBr-der.p7b e converta:
//      openssl pkcs7 -inform DER -in Cadeia_GovBr-der.p7b -print_certs -out govbr.pem
//   3. node scripts/gerar-certificados-confiaveis.mjs <pasta-icp> <govbr.pem>
// As raízes são fixadas pela impressão digital abaixo: um arquivo trocado no
// caminho não entra. Raiz nova só entra depois de conferida e incluída aqui.
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { X509Certificate } from 'node:crypto';

const RAIZES = {
  'CA:A5:3F:C6:09:1C:69:51:88:7C:97:6E:37:8F:6E:F8:9A:A6:37:7C:55:D9:7B:64:75:42:2B:71:ED:7E:9B:17': 'icp',   // v5
  '3B:DB:9B:50:93:52:F1:D3:D7:1C:2B:F6:4D:9A:38:A4:E6:CE:BD:A2:78:09:D7:7F:7A:C4:76:CB:DE:6E:31:4A': 'icp',   // v6
  '56:57:E7:05:80:EB:67:89:83:F3:ED:7D:FC:E0:91:D8:4C:AE:65:49:38:9A:47:FC:CD:A8:D0:E4:DC:2C:F5:76': 'icp',   // v7
  '6E:0B:FF:06:9A:26:99:4C:15:DE:2C:48:88:CC:54:AF:84:88:2E:54:95:B7:FB:F6:6B:E9:CC:FF:EC:74:89:F6': 'icp',   // v10
  '14:06:71:00:58:18:0F:A4:08:1A:AB:3F:24:6F:17:02:42:9C:55:2A:11:FA:31:43:B8:4C:88:CB:3A:B8:E5:E7': 'icp',   // v11
  'D8:47:8E:37:CE:19:C6:90:CF:65:73:81:E6:8F:E6:00:E4:E1:A0:42:53:68:30:F0:68:47:E0:3E:55:4C:4B:01': 'icp',   // v12
  '16:3B:D0:03:BC:0D:F2:BE:AB:88:17:4B:6D:5B:45:0B:6E:1D:C9:73:A6:4B:2D:C2:A3:32:18:54:4F:49:EF:4E': 'govbr', // gov.br v1
};

const [dir, govPem] = process.argv.slice(2);
const files = readdirSync(dir).map(f => readFileSync(join(dir, f)));
const gov = readFileSync(govPem, 'utf8').match(/-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/g) ?? [];
const certs = new Map();
for (const c of [...files, ...gov]) {
  try { const x = new X509Certificate(c); certs.set(x.fingerprint256, x); } catch { console.warn('ignorado: não é certificado'); }
}

const b64 = x => x.raw.toString('base64');
const roots = [...certs.values()].filter(x => RAIZES[x.fingerprint256]);
const faltam = Object.keys(RAIZES).length - roots.length;
if (faltam) throw new Error(`${faltam} raiz(es) esperada(s) não encontrada(s)`);

// Só entram ACs vigentes que sobem até uma das raízes fixadas
const ok = new Set(roots);
for (let mudou = true; mudou;) {
  mudou = false;
  for (const x of certs.values()) {
    if (ok.has(x) || !x.ca || new Date(x.validTo) < new Date()) continue;
    let sobe = false;
    for (const p of ok) { try { if (x.checkIssued(p) && x.verify(p.publicKey)) { sobe = true; break; } } catch { /* algoritmo não suportado */ } }
    if (sobe) { ok.add(x); mudou = true; }
  }
}
const intermediates = [...ok].filter(x => !roots.includes(x));
writeFileSync('src/lib/certificadosConfiaveis.json', JSON.stringify({
  geradoEm: new Date().toISOString().slice(0, 10),
  roots: roots.map(x => ({ kind: RAIZES[x.fingerprint256], der: b64(x) })),
  intermediates: intermediates.map(b64),
}, null, 1) + '\n');
console.log(`${roots.length} raízes, ${intermediates.length} intermediárias, ${certs.size - ok.size} fora (vencidas ou sem cadeia)`);
