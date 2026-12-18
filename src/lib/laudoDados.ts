// Quadro de dados do laudo (17/12/2026), no formato da requisição de exame do
// portal SGQ ("Resenha Online"): proprietário, veterinário requisitante,
// animal, propriedade, pelagem e descrição, em caixas com rótulo pequeno em
// cima e o valor embaixo. Uma fonte só para a tela do laudo (LaudoDoc) e para
// a capa do laudo montado em PDF (laudoPdf.ts).

import type { FichaExam, FichaTecnica } from './fichaTecnica';
import type { ExamType } from './sgq/labels';
import { examValidity, formatBrDate, type ExamState } from './examStatus';

export interface ReqCell {
  label: string;
  value: string;
  /** fração da largura da linha (cada linha soma 1) */
  w: number;
  /** número do exame: valor grande e em negrito */
  big?: boolean;
  /** só na tela: situação da validade ao lado da data */
  pill?: { state: ExamState; label: string } | null;
}

export interface ReqDados {
  title: string;
  rows: ReqCell[][];
  pelagem: string;
  descricao: string;
}

export const REQ_TITLE: Record<ExamType, string> = {
  aieidga: 'Requisição e resultado de diagnóstico de anemia infecciosa equina por IDGA',
  aieelisa: 'Requisição e resultado de diagnóstico de anemia infecciosa equina por ELISA',
  mormoelisa: 'Requisição e resultado de diagnóstico de mormo por ELISA',
};

export const CLASSIFICACAO_LEGENDA =
  'JC: Jóquei Clube · SH: Sociedade Hípica · H: Haras · FC: Fazenda de Criação · UM: Unidade Militar · CR: Cancha Reta';

const EMPTY = '—';
const val = (v: string | number | null | undefined) => (v == null || String(v).trim() === '' ? EMPTY : String(v).trim());
const join = (parts: (string | null | undefined)[], sep = ', ') => parts.map(p => (p ?? '').trim()).filter(Boolean).join(sep);
const cityUf = (city?: string | null, uf?: string | null) => join([city, uf], '/');

/** "2 ANOS 6 M", como no portal; sem nascimento, só os anos cadastrados. */
export function idadeTexto(birthDate: string | null | undefined, ageYears: number | null | undefined, today: Date = new Date()): string {
  const m = (birthDate ?? '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) {
    let months = (today.getFullYear() - Number(m[1])) * 12 + (today.getMonth() + 1 - Number(m[2]));
    if (today.getDate() < Number(m[3])) months -= 1;
    if (months >= 0) {
      const y = Math.floor(months / 12), mo = months % 12;
      const anos = y > 0 ? `${y} ${y === 1 ? 'ANO' : 'ANOS'}` : '';
      return join([anos, mo > 0 || !anos ? `${mo} M` : ''], ' ');
    }
  }
  return ageYears != null ? `${ageYears} ${ageYears === 1 ? 'ANO' : 'ANOS'}` : EMPTY;
}

export function laudoDados(ficha: FichaTecnica, exam: FichaExam, today: Date = new Date()): ReqDados {
  const { equine, owner, property, vet } = ficha;
  const v = examValidity(exam.collection_date, today);

  // larguras das colunas do modelo: 3 colunas no topo, 4 no bloco do animal
  const [t1, t2, t3] = [0.35, 0.40, 0.25];
  const [a1, a2, a3, a4] = [0.27, 0.29, 0.15, 0.29];

  return {
    title: REQ_TITLE[exam.exam_type] ?? 'Requisição e resultado de exame',
    rows: [
      [
        { label: 'Laboratório', value: val(exam.laboratory), w: t1 },
        { label: 'Data da Colheita', value: exam.collection_date ? formatBrDate(exam.collection_date) : EMPTY, w: t2 / 2 },
        { label: 'Validade Estimada', value: v ? formatBrDate(v.until) : EMPTY, w: t2 / 2, pill: v ? { state: v.state, label: v.label } : null },
        { label: 'Número do Exame', value: val(exam.number), w: t3, big: true },
      ],
      [
        { label: 'Proprietário do Animal', value: val(owner?.name), w: t1 },
        { label: 'Endereço Completo', value: val(owner ? join([owner.address, owner.district, cityUf(owner.city, owner.uf), owner.cep]) : null), w: t2 },
        { label: 'Telefone', value: val(owner?.phone), w: t3 },
      ],
      [
        { label: 'Médico Veterinário Requisitante', value: val(vet?.full_name), w: t1 },
        { label: 'Endereço Completo', value: val(vet ? cityUf(vet.farm_city, vet.farm_state) : null), w: t2 },
        { label: 'Telefone', value: val(vet?.phone), w: t3 },
      ],
      [
        { label: 'Nome/Nº do Animal', value: val(equine.name), w: a1 },
        { label: 'Nº do Registro/Marca', value: val(equine.registry_brand), w: a2 },
        { label: 'Nº do Chip', value: val(equine.chip), w: a3 },
        { label: 'Espécie', value: val(equine.species), w: a4 },
      ],
      [
        { label: 'Raça', value: val(equine.breed), w: a1 },
        { label: 'Sexo', value: val(equine.sex), w: a2 },
        { label: 'Idade', value: idadeTexto(equine.birth_date, equine.age_years, today), w: a3 + a4 },
      ],
      [
        { label: 'Propriedade onde se encontra o animal', value: val(property?.name), w: a1 },
        { label: 'Município/UF', value: val(property ? cityUf(property.city, property.uf) : null), w: a2 },
        { label: 'Nº de Equídeos Existentes', value: val(property?.animal_count), w: a3 },
        { label: 'Classificação', value: val(property?.classification), w: a4 },
      ],
      [
        { label: 'Endereço da Propriedade', value: val(property?.address), w: a1 + a2 },
        { label: 'Nº Cadastro OESA', value: val(property?.oesa_code), w: a3 },
        { label: 'Nº do Tubo', value: EMPTY, w: a4 },
      ],
    ],
    pelagem: val(equine.coat),
    descricao: val(equine.signs_desc),
  };
}
