// Exportación portable (ZIP con respaldo JSON restaurable + CSVs compatibles con Excel / otros sistemas).
// Sin dependencias externas: genera archivos ZIP válidos (método STORE + CRC-32 IEEE) legibles en
// Windows, macOS, Linux, Android, iOS, Excel, LibreOffice y Google Sheets.
import { fechaCaracas } from "./comun";
import { generarRespaldoNegocio } from "./salud-bd";

const enc = new TextEncoder();

// Tabla CRC-32 IEEE 802.3 precalculada
const CRC32_TABLA = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let j = 0; j < 8; j++) {
    c = (c & 1) !== 0 ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
  }
  CRC32_TABLA[i] = c >>> 0;
}

export function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc = CRC32_TABLA[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

// Fecha/hora DOS para encabezado ZIP (UTC seguro)
function fechaDos(d = new Date()): { hora: number; fecha: number } {
  const year = Math.max(1980, d.getUTCFullYear());
  const month = d.getUTCMonth() + 1;
  const day = d.getUTCDate();
  const hours = d.getUTCHours();
  const minutes = d.getUTCMinutes();
  const seconds = Math.floor(d.getUTCSeconds() / 2);
  return {
    hora: ((hours & 0x1f) << 11) | ((minutes & 0x3f) << 5) | (seconds & 0x1f),
    fecha: (((year - 1980) & 0x7f) << 9) | ((month & 0x0f) << 5) | (day & 0x1f),
  };
}

export interface ArchivoZip {
  nombre: string;
  contenido: string | Uint8Array;
}

function sanitizarNombreZip(nombre: string): string {
  return String(nombre || "archivo.txt")
    .replace(/\\/g, "/")
    .replace(/^\/+/, "")
    .split("/")
    .filter((p) => p && p !== "." && p !== "..")
    .join("/") || "archivo.txt";
}

export function crearZip(archivos: ArchivoZip[], fecha = new Date()): Uint8Array {
  const { hora, fecha: fechaD } = fechaDos(fecha);
  const locales: Uint8Array[] = [];
  const centrales: Uint8Array[] = [];
  let offset = 0;

  for (const item of archivos) {
    const nombreBytes = enc.encode(sanitizarNombreZip(item.nombre));
    const data = typeof item.contenido === "string" ? enc.encode(item.contenido) : item.contenido;
    const checksum = crc32(data);
    const size = data.byteLength;

    // Local file header (30 bytes + filename)
    const lh = new Uint8Array(30 + nombreBytes.length);
    const lv = new DataView(lh.buffer);
    lv.setUint32(0, 0x04034b50, true); // signature
    lv.setUint16(4, 20, true);         // version needed (2.0)
    lv.setUint16(6, 0x0800, true);     // flags: UTF-8 filename
    lv.setUint16(8, 0, true);          // method: STORE
    lv.setUint16(10, hora, true);
    lv.setUint16(12, fechaD, true);
    lv.setUint32(14, checksum, true);
    lv.setUint32(18, size, true);      // compressed size
    lv.setUint32(22, size, true);      // uncompressed size
    lv.setUint16(26, nombreBytes.length, true);
    lv.setUint16(28, 0, true);         // extra length
    lh.set(nombreBytes, 30);

    locales.push(lh, data);

    // Central directory header (46 bytes + filename)
    const ch = new Uint8Array(46 + nombreBytes.length);
    const cv = new DataView(ch.buffer);
    cv.setUint32(0, 0x02014b50, true); // signature
    cv.setUint16(4, 20, true);         // version made by
    cv.setUint16(6, 20, true);         // version needed
    cv.setUint16(8, 0x0800, true);     // flags: UTF-8 filename
    cv.setUint16(10, 0, true);         // method: STORE
    cv.setUint16(12, hora, true);
    cv.setUint16(14, fechaD, true);
    cv.setUint32(16, checksum, true);
    cv.setUint32(20, size, true);
    cv.setUint32(24, size, true);
    cv.setUint16(28, nombreBytes.length, true);
    cv.setUint16(30, 0, true);         // extra length
    cv.setUint16(32, 0, true);         // comment length
    cv.setUint16(34, 0, true);         // disk number
    cv.setUint16(36, 0, true);         // internal attrs
    cv.setUint32(38, 0, true);         // external attrs
    cv.setUint32(42, offset, true);    // relative offset of local header
    ch.set(nombreBytes, 46);

    centrales.push(ch);
    offset += lh.byteLength + data.byteLength;
  }

  const centralSize = centrales.reduce((a, b) => a + b.byteLength, 0);
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true); // End of central directory
  ev.setUint16(4, 0, true);
  ev.setUint16(6, 0, true);
  ev.setUint16(8, archivos.length, true);
  ev.setUint16(10, archivos.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);
  ev.setUint16(20, 0, true);

  const total = offset + centralSize + eocd.byteLength;
  const out = new Uint8Array(total);
  let pos = 0;
  for (const part of locales) { out.set(part, pos); pos += part.byteLength; }
  for (const part of centrales) { out.set(part, pos); pos += part.byteLength; }
  out.set(eocd, pos);
  return out;
}

// Neutraliza fórmulas de hoja de cálculo (=, +, @, -, tab, CR) solo en textos potencialmente ejecutables
export function celdaCsvSegura(v: unknown): string {
  if (v === null || v === undefined) return "";
  if (typeof v === "number" || typeof v === "boolean") return String(v);
  let s = typeof v === "object" ? JSON.stringify(v) : String(v);
  if (/^[=+\-@\t\r]/.test(s) && !/^-?[\d.,]+$/.test(s)) {
    s = `'${s}`;
  }
  if (/[",\r\n]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

// Genera CSV UTF-8 con BOM para compatibilidad directa con Excel en español, LibreOffice y Google Sheets
export function aCsvExcel(filas: Record<string, unknown>[], columnasForzadas?: string[]): string {
  const cols =
    columnasForzadas && columnasForzadas.length
      ? columnasForzadas
      : Array.from(new Set(filas.flatMap((f) => Object.keys(f || {}))));
  if (!cols.length) return "\uFEFF";
  const lineas: string[] = [cols.map(celdaCsvSegura).join(",")];
  for (const f of filas) {
    lineas.push(cols.map((c) => celdaCsvSegura(f?.[c])).join(","));
  }
  return "\uFEFF" + lineas.join("\r\n") + "\r\n";
}

const TABLAS_CSV_PORTABLES = [
  "perfil_emisor",
  "clientes",
  "proveedores",
  "catalogo",
  "documentos",
  "documento_renglones",
  "documento_impuestos",
  "control_fiscal_historial",
  "guias_despacho",
  "contingencia_documentos",
  "pagos",
  "compras",
  "compra_impuestos",
  "retenciones_compras",
  "movimientos_stock",
  "metodos_cobro",
  "contadores",
  "usuarios",
  "auditoria",
] as const;

export async function generarExportacionPortableZip(
  db: D1Database,
  opts?: { anio?: number; env?: Record<string, unknown>; excluirSuperAdmin?: boolean; codigo?: string }
): Promise<{ zip: Uint8Array; nombreArchivo: string; respaldo: Awaited<ReturnType<typeof generarRespaldoNegocio>> }> {
  const respaldo = await generarRespaldoNegocio(db, {
    ...(opts?.anio ? { anio: opts.anio } : {}),
    env: opts?.env,
    excluirSuperAdmin: opts?.excluirSuperAdmin,
  });
  const perfil = (respaldo.datos.perfil_emisor?.[0] ?? {}) as Record<string, unknown>;
  const nombreNegocio = String(perfil.nombre_razon_social || opts?.codigo || "Empresa").trim();
  const rif = String(perfil.rif || "SIN-RIF").trim();
  const rifArchivo = rif.replace(/[^a-zA-Z0-9-]/g, "").toUpperCase() || "EMPRESA";
  const fecha = fechaCaracas();
  const sufijoAnio = opts?.anio ? `-${opts.anio}` : "";

  const resumenConteos = TABLAS_CSV_PORTABLES
    .map((t) => `- csv/${t}.csv (${(respaldo.datos[t] ?? []).length} registros)`)
    .join("\n");

  const leeme = [
    "============================================================",
    "FACTURAYA VENEZUELA — EXPORTACIÓN PORTABLE DE DATOS",
    "============================================================",
    `Empresa: ${nombreNegocio}`,
    `RIF: ${rif}`,
    `Fecha de exportación: ${fecha}`,
    `Modo de origen: ${respaldo.modo_origen}`,
    ...(opts?.anio ? [`Filtro de año fiscal: ${opts.anio}`] : []),
    "",
    "CONTENIDO DEL PAQUETE:",
    "- respaldo-completo.json : Copia íntegra y verificada para",
    "  restaurar esta empresa dentro de FacturaYa Venezuela.",
    resumenConteos,
    "",
    "AVISO LEGAL IMPORTANTE (CUSTODIA FISCAL DE 10 AÑOS):",
    "FacturaYa Venezuela es una herramienta administrativa y de",
    "facturación digital en la nube. NO sustituye la obligación",
    "legal de conservación fiscal por 10 años, la cual corresponde",
    "al contribuyente y a su Imprenta Digital autorizada",
    "(The Factory HKA o CG La Imprenta Digital).",
    "",
    "Guarda este archivo .ZIP en un lugar seguro (tu computadora,",
    "disco externo o nube privada) para tu contabilidad y respaldo.",
    "Los archivos .CSV se abren directamente en Excel, LibreOffice",
    "o Google Sheets y facilitan llevar tus datos a otro sistema.",
    "============================================================",
    "",
  ].join("\r\n");

  const archivos: ArchivoZip[] = [
    { nombre: "LEEME.txt", contenido: leeme },
    { nombre: "respaldo-completo.json", contenido: JSON.stringify(respaldo, null, 2) },
  ];

  for (const tabla of TABLAS_CSV_PORTABLES) {
    const filas = (respaldo.datos[tabla] ?? []) as Record<string, unknown>[];
    if (tabla === "usuarios") {
      archivos.push({
        nombre: `csv/${tabla}.csv`,
        contenido: aCsvExcel(filas, ["id", "nombre", "email", "rol", "activo", "creado_en"]),
      });
    } else {
      archivos.push({
        nombre: `csv/${tabla}.csv`,
        contenido: aCsvExcel(filas),
      });
    }
  }

  const zip = crearZip(archivos);
  const nombreArchivo = `exportacion-facturaya-${rifArchivo}${sufijoAnio}-${fecha}.zip`;
  return { zip, nombreArchivo, respaldo };
}
