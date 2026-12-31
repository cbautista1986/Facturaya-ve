// Calendario Fiscal Oficial SENIAT 2027 — Gaceta Oficial N.° 43.530 Ordinaria (28/12/2026)
// Fuente: Providencia Administrativa SNAT/2026/000102 (22/12/2026) y Calendario 2027 de la
// Contribución Especial para la Protección de las Pensiones de Seguridad Social.
// Datos puros y de solo lectura; jamás usa punto flotante ni dependencias externas.

export const MESES_CORTOS_2027 = ["ENE", "FEB", "MAR", "ABR", "MAY", "JUN", "JUL", "AGO", "SEP", "OCT", "NOV", "DIC"];

// Matriz A — Días 16 al 31 de cada mes:
// · IVA, Anticipos de ISLR, IGTF y Retenciones de IVA practicadas entre días 01 al 15.
// · Autoliquidación de ISLR Ejercicios Irregulares (ENE, FEB y ABR–DIC).
// · Contribución Especial para la Protección de las Pensiones (mismas fechas exactas; Art. 2: conversión BCV).
export const MATRIZ_A_2027 = {
  "0": [25, 23, 18, 30, 28, 25, 23, 19, 27, 26, 17, 20],
  "1": [21, 19, 16, 20, 20, 21, 19, 23, 30, 28, 30, 30],
  "2": [22, 26, 30, 23, 21, 28, 22, 25, 22, 25, 25, 17],
  "3": [20, 17, 29, 27, 25, 18, 20, 20, 28, 22, 18, 28],
  "4": [28, 24, 19, 21, 19, 16, 27, 18, 20, 20, 23, 21],
  "5": [19, 16, 31, 28, 26, 23, 21, 17, 17, 21, 19, 27],
  "6": [27, 26, 22, 22, 18, 17, 30, 30, 23, 19, 24, 16],
  "7": [26, 18, 17, 16, 27, 22, 29, 27, 29, 27, 29, 29],
  "8": [18, 22, 23, 29, 31, 29, 26, 24, 24, 18, 22, 23],
  "9": [29, 25, 24, 26, 24, 30, 28, 26, 21, 29, 26, 22],
};

// Matriz B — Días 01 al 15 de cada mes:
// · IVA, Anticipos de ISLR, IGTF y Retenciones de IVA practicadas entre días 16 y último del mes.
// · Estimadas de ISLR (porciones), Retenciones de ISLR, IVA minero/hidrocarburos y trimestral exento.
export const MATRIZ_B_2027 = {
  "0": [8, 12, 2, 9, 12, 11, 13, 2, 13, 13, 8, 1],
  "1": [6, 1, 4, 6, 7, 2, 6, 6, 8, 11, 10, 14],
  "2": [11, 15, 12, 14, 4, 9, 7, 3, 7, 7, 3, 2],
  "3": [13, 2, 3, 8, 13, 3, 9, 5, 3, 8, 5, 8],
  "4": [15, 12, 10, 7, 10, 7, 2, 9, 9, 4, 11, 6],
  "5": [4, 3, 8, 13, 14, 15, 1, 4, 6, 6, 2, 3],
  "6": [12, 10, 11, 2, 5, 4, 8, 10, 15, 1, 4, 7],
  "7": [5, 11, 5, 5, 6, 14, 14, 12, 14, 14, 9, 13],
  "8": [7, 4, 9, 12, 11, 10, 12, 11, 10, 5, 12, 10],
  "9": [14, 5, 15, 15, 3, 8, 15, 13, 2, 15, 15, 9],
};

// Literal f) Autoliquidación Anual de ISLR (Ejercicio fiscal 01/01/2026 al 31/12/2026)
export const ISLR_ANUAL_2026_POR_RIF = {
  "0": "04/03/2027",
  "1": "12/03/2027",
  "2": "09/03/2027",
  "3": "29/01/2027",
  "4": "04/03/2027",
  "5": "29/01/2027",
  "6": "09/03/2027",
  "7": "26/02/2027",
  "8": "12/03/2027",
  "9": "26/02/2027",
};

/**
 * Extrae el último dígito numérico del RIF (0–9). Retorna null si no tiene dígitos.
 * @param {string | null | undefined} rif
 * @returns {string | null}
 */
export function digitoTerminalRif(rif) {
  const m = /(\d)\D*$/.exec(String(rif ?? "").trim());
  return m ? m[1] : null;
}

/**
 * Devuelve las fechas oficiales del Calendario SENIAT 2027 para un dígito terminal de RIF.
 * @param {string | number | null | undefined} digitoORif
 */
export function obtenerCalendario2027PorRif(digitoORif) {
  const raw = String(digitoORif ?? "").trim();
  const dig = /^[0-9]$/.test(raw) ? raw : (digitoTerminalRif(raw) ?? "0");
  const matrizA = /** @type {Record<string, number[]>} */ (MATRIZ_A_2027)[dig];
  const matrizB = /** @type {Record<string, number[]>} */ (MATRIZ_B_2027)[dig];
  const islrAnual2026 = /** @type {Record<string, string>} */ (ISLR_ANUAL_2026_POR_RIF)[dig];
  return {
    digito: dig,
    islrAnual2026,
    matrizA: [...matrizA],
    matrizB: [...matrizB],
    meses: MESES_CORTOS_2027.map((mes, idx) => ({
      mes,
      matrizA: String(matrizA[idx]).padStart(2, "0"),
      matrizB: String(matrizB[idx]).padStart(2, "0"),
    })),
  };
}

// Estructura multi-año normalizada (respaldo oficial integrado 2027; editable por Súper Admin para 2028+)
export const CALENDARIO_BASE_2027 = {
  anio: 2027,
  gaceta: "G.O. N.° 43.530 Ordinaria (28/12/2026)",
  providencia: "SNAT/2026/000102",
  meses: [...MESES_CORTOS_2027],
  matriz_a: Object.fromEntries(Object.entries(MATRIZ_A_2027).map(([k, v]) => [k, [...v]])),
  matriz_b: Object.fromEntries(Object.entries(MATRIZ_B_2027).map(([k, v]) => [k, [...v]])),
  islr_anual: { ...ISLR_ANUAL_2026_POR_RIF },
  nota: "Matriz A (16–31): IVA, Anticipos, IGTF, Ret. IVA días 1–15 y Contribución de Pensiones (Art. 2: conversión BCV). Matriz B (1–15): IVA, Anticipos, IGTF, Ret. IVA días 16–fin, Ret. ISLR y Estimadas. PN SPE: 2.ª porción +20 días, 3.ª +40 días continuos (Art. 4°).",
};

/**
 * Devuelve las fechas del calendario fiscal SENIAT para un año y dígito terminal de RIF.
 * Si el año aún no está publicado en el mapa recibido, retorna `null` sin inventar fechas.
 * @param {Record<string, any>} calendariosPorAnio
 * @param {string | number} anio
 * @param {string | number | null | undefined} digitoORif
 */
export function obtenerCalendarioPorAnioYRif(calendariosPorAnio, anio, digitoORif) {
  const key = String(Math.trunc(Number(anio)));
  const entry = calendariosPorAnio?.[key];
  if (!entry || !entry.matriz_a || !entry.matriz_b || !entry.islr_anual) return null;
  const raw = String(digitoORif ?? "").trim();
  const dig = /^[0-9]$/.test(raw) ? raw : (digitoTerminalRif(raw) ?? "0");
  const matrizA = entry.matriz_a[dig];
  const matrizB = entry.matriz_b[dig];
  const islrAnual = entry.islr_anual[dig];
  if (!Array.isArray(matrizA) || !Array.isArray(matrizB) || matrizA.length !== 12 || matrizB.length !== 12) return null;
  const mesesNombres = Array.isArray(entry.meses) && entry.meses.length === 12 ? entry.meses : MESES_CORTOS_2027;
  return {
    anio: Number(entry.anio || key),
    gaceta: String(entry.gaceta || ""),
    providencia: String(entry.providencia || ""),
    nota: String(entry.nota || ""),
    digito: dig,
    islrAnual: String(islrAnual || "—"),
    matrizA: [...matrizA],
    matrizB: [...matrizB],
    meses: mesesNombres.map((mes, idx) => ({
      mes: String(mes),
      matrizA: String(matrizA[idx]).padStart(2, "0"),
      matrizB: String(matrizB[idx]).padStart(2, "0"),
    })),
  };
}

