import { serve } from "https://deno.land/std@0.224.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import * as cheerio from "https://esm.sh/cheerio@1.0.0";

const PROJECT_URL = Deno.env.get("PROJECT_URL")!;
const SERVICE_ROLE_KEY = Deno.env.get("SERVICE_ROLE_KEY")!;

const KITE_BASE_URL = "https://nivelpropiedades.kitepropcrm.com";
const BUCKET = "property-images";
const MAX_IMAGES_PER_PROPERTY = 30;
const IMPORT_TOKEN = "nivel-import-2422";

const supabase = createClient(PROJECT_URL, SERVICE_ROLE_KEY, {
  auth: { persistSession: false },
});

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function jsonResponse(data: unknown, status = 200) {
  return new Response(JSON.stringify(data, null, 2), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    },
  });
}

function absUrl(value = "") {
  try {
    return new URL(value, KITE_BASE_URL).toString();
  } catch {
    return "";
  }
}

function cleanText(value = "") {
  return String(value)
    .replace(/\r/g, "\n")
    .replace(/\t/g, " ")
    .replace(/\u00a0/g, " ")
    .replace(/[ ]{2,}/g, " ")
    .replace(/\n[ \t]+/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function slugify(text = "propiedad") {
  return String(text)
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/(^-|-$)+/g, "")
    .slice(0, 90);
}

function norm(value = "") {
  return String(value || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^\w\d]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function digits(value = "") {
  return String(value || "").replace(/[^\d]/g, "");
}

function formatNumber(value = "") {
  const onlyDigits = digits(value);
  return onlyDigits ? onlyDigits.replace(/\B(?=(\d{3})+(?!\d))/g, ".") : "";
}

function normalizePrice(value = "") {
  const clean = cleanText(value).replace(/\s+-\s+EN\s+(VENTA|ALQUILER)/i, "");
  if (!clean || /consultar/i.test(clean)) return "Consultar";

  const number = formatNumber(clean);
  const upper = clean.toUpperCase();

  if (upper.includes("USD")) return number ? `USD ${number}` : clean;
  if (upper.includes("ARS") || clean.startsWith("$")) return number ? `$ ${number}` : clean;

  return clean;
}

function normalizeExpenses(value = "") {
  const clean = cleanText(value);
  if (!clean) return "Consultar";
  if (/sin expensas/i.test(clean)) return "Sin expensas";
  if (/consultar/i.test(clean)) return "Consultar";

  const rawDigits = digits(clean);
  if (!rawDigits || rawDigits === "000") return "Consultar";

  let fixedDigits = rawDigits;

  // KiteProp a veces devuelve 10000000 cuando visualmente corresponde $100.000.
  if (rawDigits.length >= 7) {
    fixedDigits = rawDigits.slice(0, -2);
  }

  const number = fixedDigits.replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  const upper = clean.toUpperCase();

  if (upper.includes("USD")) return `USD ${number}`;
  return `$ ${number}`;
}

function normalizeType(category = "", title = "") {
  const text = `${category} ${title}`.toLowerCase();

  if (text.includes("departamento") || text.includes("depto")) return "Departamento";
  if (text.includes("ph") || text.includes("duplex") || text.includes("dúplex") || text.includes("triplex")) return "PH";
  if (text.includes("casa")) return "Casa";
  if (text.includes("terreno") || text.includes("lote")) return "Terreno";
  if (text.includes("local")) return "Local";
  if (text.includes("oficina")) return "Oficina";
  if (text.includes("galpon") || text.includes("galpón")) return "Galpón";

  return category || "Propiedad";
}

function getHighlight(title = "", description = "") {
  const text = `${title} ${description}`.toLowerCase();

  const options: Array<[string, string]> = [
    ["pileta", "Pileta"],
    ["terraza", "Terraza"],
    ["balcon", "Balcón"],
    ["balcón", "Balcón"],
    ["patio", "Patio"],
    ["cochera", "Cochera"],
    ["garage", "Cochera"],
    ["jardin", "Jardín"],
    ["jardín", "Jardín"],
    ["frente", "Al frente"],
    ["oportunidad", "Oportunidad"],
    ["centro", "Céntrico"],
    ["luminoso", "Luminoso"],
    ["lote", "Lote propio"],
  ];

  for (const [needle, label] of options) {
    if (text.includes(needle)) return label;
  }

  return "Buena ubicación";
}

async function fetchHtml(url: string) {
  const response = await fetch(url, {
    headers: {
      "User-Agent": "Mozilla/5.0 NivelPropiedadesImporter/6.0",
      "Accept": "text/html,application/xhtml+xml",
    },
  });

  if (!response.ok) throw new Error(`HTTP ${response.status} en ${url}`);
  return await response.text();
}

function getImageFromElement($: cheerio.CheerioAPI, el: any) {
  const attrs = ["src", "data-src", "data-original", "data-lazy", "srcset"];

  for (const attr of attrs) {
    const raw = $(el).attr(attr);
    if (!raw) continue;

    const first = raw.split(",")[0].trim().split(/\s+/)[0];
    const url = absUrl(first);
    if (isValidImageUrl(url)) return url;
  }

  return "";
}

function isValidImageUrl(url = "") {
  if (!url) return false;
  if (!/\.(jpg|jpeg|png|webp)(\?|$)/i.test(url)) return false;
  if (/logo|favicon|facebook|twitter|google|whatsapp|blank|placeholder|default|no-image|sin-imagen/i.test(url)) return false;
  return true;
}

function findCoverNearLink($: cheerio.CheerioAPI, linkEl: any) {
  let current = $(linkEl);

  for (let depth = 0; depth < 7; depth++) {
    const imgs = current.find("img, source").toArray();

    for (const img of imgs) {
      const image = getImageFromElement($, img);
      if (image) return image;
    }

    current = current.parent();
    if (!current || current.length === 0) break;
  }

  return "";
}

async function discoverPropertyItems() {
  const queue = [
    `${KITE_BASE_URL}/site/properties/sale`,
    `${KITE_BASE_URL}/site/properties/rental`,
  ];

  const visited = new Set<string>();
  const byUrl = new Map<string, { url: string; coverFromList: string }>();

  while (queue.length) {
    const url = queue.shift();
    if (!url || visited.has(url)) continue;

    visited.add(url);

    const html = await fetchHtml(url);
    const $ = cheerio.load(html);

    $("a[href]").each((_, el) => {
      const href = absUrl($(el).attr("href") || "").split("#")[0];
      if (!href) return;

      if (/\/site\/properties\/\d+(\/|$)/.test(href)) {
        if (!byUrl.has(href)) {
          byUrl.set(href, {
            url: href,
            coverFromList: findCoverNearLink($, el),
          });
        } else {
          const existing = byUrl.get(href)!;
          if (!existing.coverFromList) existing.coverFromList = findCoverNearLink($, el);
        }
        return;
      }

      const isList =
        href.includes("/site/properties/sale") ||
        href.includes("/site/properties/rental");

      if (isList && !visited.has(href) && visited.size < 90) {
        queue.push(href);
      }
    });

    await wait(100);
  }

  return [...byUrl.values()];
}

function getLines($: cheerio.CheerioAPI) {
  return cleanText($("body").text())
    .split("\n")
    .map((line) => cleanText(line))
    .filter(Boolean);
}

function getDetailLines(lines: string[]) {
  const start = lines.findIndex((line) => line.toLowerCase() === "detalles");
  const end = lines.findIndex((line) => line.toLowerCase() === "descripción");

  if (start >= 0 && end > start) return lines.slice(start + 1, end);
  return lines;
}

function getValue(lines: string[], label: string) {
  const lowerLabel = label.toLowerCase();

  const exact = lines.find((line) => line.toLowerCase().startsWith(lowerLabel + " "));
  if (exact) return cleanText(exact.slice(label.length));

  const index = lines.findIndex((line) => line.toLowerCase() === lowerLabel);
  if (index >= 0 && lines[index + 1]) return lines[index + 1];

  return "";
}

function getTitle($: cheerio.CheerioAPI, lines: string[]) {
  const h2 = cleanText($("h2").first().text());
  if (h2) return h2;

  const h1 = cleanText($("h1").first().text());
  if (h1) return h1;

  return lines.find((line) => line.length > 12 && !line.includes(" - EN ")) || "Propiedad Nivel";
}

function getPriceLine($: cheerio.CheerioAPI, lines: string[]) {
  const candidates = [
    ...$("h3, h4").map((_, el) => cleanText($(el).text())).get(),
    ...lines,
  ];

  return candidates.find((line) => /(\bUSD\b|\bARS\b|\$).+EN\s+(VENTA|ALQUILER)/i.test(line)) || "";
}

function getDescription(lines: string[]) {
  const index = lines.findIndex((line) => line.toLowerCase() === "descripción");
  if (index < 0) return "Propiedad publicada por Nivel Propiedades.";

  const stopWords = [
    "contactar",
    "whatsapp",
    "compartir en redes",
    "mapa del sitio",
    "redes sociales",
    "nivel propiedades",
    "powered by",
  ];

  const parts: string[] = [];

  for (let i = index + 1; i < lines.length; i++) {
    const lower = lines[i].toLowerCase();
    if (stopWords.some((word) => lower.includes(word))) break;
    parts.push(lines[i]);
  }

  return cleanText(parts.join("\n"))
    .replace(/Av\.?\s*Gaona\s*2422[\s\S]*$/i, "")
    .replace(/Nivel Propiedades[\s\S]*$/i, "")
    .replace(/AVISO LEGAL[\s\S]*$/i, "")
    .replace(/Las medidas son meramente[\s\S]*$/i, "")
    .trim() || "Propiedad publicada por Nivel Propiedades.";
}

function extractImageUrls($: cheerio.CheerioAPI) {
  const urls = new Set<string>();

  $("img, source").each((_, el) => {
    const image = getImageFromElement($, el);
    if (image) urls.add(image);
  });

  $("a[href]").each((_, el) => {
    const href = absUrl($(el).attr("href") || "");
    if (isValidImageUrl(href)) urls.add(href);
  });

  return [...urls]
    .filter((url) => /kitepropcrm|kiteprop|cloudinary|amazonaws|storage/i.test(url))
    .slice(0, MAX_IMAGES_PER_PROPERTY);
}

async function uploadImage(imageUrl: string, title: string, index: number) {
  const response = await fetch(imageUrl, {
    headers: {
      "User-Agent": "Mozilla/5.0 NivelPropiedadesImporter/6.0",
      "Accept": "image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.8",
    },
  });

  if (!response.ok) throw new Error(`No pude descargar imagen ${response.status}`);

  const contentType = response.headers.get("content-type") || "image/jpeg";

  // Evita SVG, HTML, placeholders y cualquier cosa que no sea una foto real.
  const isAllowedType =
    contentType.includes("jpeg") ||
    contentType.includes("jpg") ||
    contentType.includes("png") ||
    contentType.includes("webp");

  if (!isAllowedType) {
    console.warn("Imagen ignorada por content-type:", imageUrl, contentType);
    return "";
  }

  let ext = "jpg";
  if (contentType.includes("png")) ext = "png";
  if (contentType.includes("webp")) ext = "webp";

  const arrayBuffer = await response.arrayBuffer();

  // La foto blanca/placeholder normalmente pesa muy poco.
  // Las fotos reales de propiedades suelen pesar bastante más.
  if (arrayBuffer.byteLength < 15000) {
    console.warn("Imagen ignorada por tamaño muy chico:", imageUrl, arrayBuffer.byteLength);
    return "";
  }

  const filePath = `kiteprop/${Date.now()}-${slugify(title)}-${index + 1}.${ext}`;

  const { error } = await supabase.storage
    .from(BUCKET)
    .upload(filePath, new Uint8Array(arrayBuffer), {
      contentType,
      upsert: false,
    });

  if (error) throw error;

  const { data } = supabase.storage.from(BUCKET).getPublicUrl(filePath);
  return data.publicUrl;
}

function uniqueImagesWithCoverFirst(coverFromList: string, detailImages: string[]) {
  const result: string[] = [];
  const seen = new Set<string>();

  function add(url: string) {
    if (!isValidImageUrl(url)) return;
    const key = url.split("?")[0];
    if (seen.has(key)) return;
    seen.add(key);
    result.push(url);
  }

  // IMPORTANTE:
  // La portada del listado de KiteProp sirve para saber cuál es la portada,
  // pero muchas veces es la misma foto de la galería en menor calidad.
  // Por eso NO la agregamos acá si ya tenemos galería real.
  // Así evitamos duplicar la portada en otra calidad.
  for (const img of detailImages) add(img);

  // Si por algún motivo la ficha no trae imágenes, usamos la portada del listado como fallback.
  if (result.length === 0) add(coverFromList);

  return result;
}

async function parseProperty(item: { url: string; coverFromList: string }, uploadImages: boolean) {
  const html = await fetchHtml(item.url);
  const $ = cheerio.load(html);
  const lines = getLines($);
  const detailLines = getDetailLines(lines);

  const title = getTitle($, lines);
  const priceLine = getPriceLine($, lines);
  const operation = /EN\s+ALQUILER/i.test(priceLine) ? "alquiler" : "venta";
  const price = normalizePrice(priceLine);

  const category = getValue(detailLines, "Categoría");
  const address = getValue(detailLines, "Ubicación");
  const zone = getValue(detailLines, "Zona") || "Zona";
  const barrio = getValue(detailLines, "Barrio");
  const localidad = getValue(detailLines, "Localidad").split(",")[0];
  const location = barrio || localidad || "Zona Oeste";

  const type = normalizeType(category, title);

  const rooms = Number(getValue(detailLines, "Ambientes").replace(/[^\d]/g, "")) || 0;
  const bathroomsNumber = Number(getValue(detailLines, "Baños").replace(/[^\d]/g, "")) || 0;
  const garageNumber = Number(getValue(detailLines, "Estacionamientos").replace(/[^\d]/g, "")) || 0;

  const totalMeters =
    getValue(detailLines, "Mts totales (mt²)") ||
    getValue(detailLines, "Mts cubiertos (mt²)") ||
    getValue(detailLines, "Tamaño terreno (mt²)");

  const metersNumber = totalMeters ? String(Math.round(Number(totalMeters.replace(",", ".")) || 0)) : "";
  const meters = metersNumber ? `${metersNumber} m²` : "";

  const rawExpenses = getValue(detailLines, "Expensas");
  const expenses = operation === "venta" ? "Consultar" : normalizeExpenses(rawExpenses);

  const description = getDescription(lines);
  const highlight = getHighlight(title, description);

  const details = [
    rooms ? `${rooms} ambiente${rooms === 1 ? "" : "s"}` : "",
    meters,
    highlight,
  ].filter(Boolean);

  const detailImages = extractImageUrls($);
  const orderedImageUrls = uniqueImagesWithCoverFirst(item.coverFromList, detailImages);
  const uploadedImages: string[] = [];

  if (uploadImages) {
    for (let i = 0; i < orderedImageUrls.length; i++) {
      try {
        const uploaded = await uploadImage(orderedImageUrls[i], title, uploadedImages.length);
        if (uploaded) uploadedImages.push(uploaded);
        await wait(70);
      } catch (error) {
        console.warn("No se pudo subir imagen", orderedImageUrls[i], error);
      }
    }
  }

  const finalImages = uploadImages ? uploadedImages : orderedImageUrls;

  // La portada final queda como la primera foto real de la galería.
  // Si no hay galería, usamos la portada del listado.
  // Esto evita tener portada duplicada en baja calidad.
  const coverImage = finalImages[0] || item.coverFromList || "";

  return {
    title,
    operation,
    type,
    location,
    zone,
    address,
    rooms,
    price,
    expenses,
    meters,
    bathrooms: bathroomsNumber > 0 ? `${bathroomsNumber} baño${bathroomsNumber === 1 ? "" : "s"}` : "No posee",
    garage: garageNumber > 0 ? `${garageNumber} cochera${garageNumber === 1 ? "" : "s"}` : "No posee",
    highlight,
    details,
    description,
    keywords: [title, operation, type, location, zone, address, highlight].filter(Boolean).join(" ").toLowerCase(),
    featured: false,
    publishStatus: "Publicada",
    image: coverImage,
    images: finalImages,
    sourceUrl: item.url,
    coverFromList: item.coverFromList,
    imageCountDetected: orderedImageUrls.length,
  };
}

async function getExistingProperties() {
  const { data, error } = await supabase
    .from("properties")
    .select("id,title,address,price,operation");

  if (error) throw error;
  return data || [];
}

function existsAlready(property: any, existing: any[]) {
  const pTitle = norm(property.title);
  const pAddress = norm(property.address);
  const pPriceDigits = digits(property.price);
  const pOperation = norm(property.operation);

  return existing.some((item) => {
    const sameOperation = !item.operation || norm(item.operation) === pOperation;
    const sameTitle = norm(item.title) === pTitle;
    const sameAddress = pAddress && norm(item.address) === pAddress;
    const samePrice = pPriceDigits && digits(item.price) === pPriceDigits;

    if (sameOperation && sameTitle && sameAddress) return true;
    if (sameOperation && sameAddress && samePrice) return true;
    if (sameOperation && sameTitle && samePrice) return true;

    return false;
  });
}

async function insertProperty(property: any) {
  const { error } = await supabase.from("properties").insert({
    title: property.title,
    operation: property.operation,
    type: property.type,
    location: property.location,
    zone: property.zone,
    address: property.address,
    rooms: property.rooms,
    price: property.price,
    expenses: property.expenses,
    meters: property.meters,
    bathrooms: property.bathrooms,
    garage: property.garage,
    highlight: property.highlight,
    details: property.details,
    description: property.description,
    keywords: property.keywords,
    featured: property.featured,
    publish_status: property.publishStatus,
    image: property.image || property.images?.[0] || "",
    images: property.images,
  });

  if (error) throw error;
}

serve(async (req) => {
  try {
    const url = new URL(req.url);

    if (req.method === "OPTIONS") {
      return new Response("ok", {
        headers: {
          "Access-Control-Allow-Origin": "*",
          "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
        },
      });
    }

    if (url.searchParams.get("token") !== IMPORT_TOKEN) {
      return jsonResponse({ ok: false, error: "Token inválido" }, 401);
    }

    const dryRun = url.searchParams.get("dry") === "1";
    const uploadImages = !dryRun;
    const limitParam = Number(url.searchParams.get("limit") || "1");
    const offsetParam = Number(url.searchParams.get("offset") || "0");

    const allItems = await discoverPropertyItems();
    const items = allItems.slice(offsetParam, offsetParam + Math.max(1, Math.min(limitParam, 3)));
    const existing = await getExistingProperties();

    const imported: any[] = [];
    const skipped: any[] = [];
    const failed: any[] = [];

    for (const item of items) {
      try {
        const property = await parseProperty(item, uploadImages);

        if (existsAlready(property, existing)) {
          skipped.push({
            title: property.title,
            address: property.address,
            price: property.price,
            operation: property.operation,
            reason: "ya existe",
            sourceUrl: item.url,
          });
          continue;
        }

        if (!dryRun) {
          await insertProperty(property);
          existing.push(property);
        }

        imported.push({
          title: property.title,
          operation: property.operation,
          price: property.price,
          expenses: property.expenses,
          location: property.location,
          address: property.address,
          coverFromList: property.coverFromList,
          coverSaved: property.image,
          imagesDetected: property.imageCountDetected,
          imagesSaved: dryRun ? 0 : property.images.length,
          sourceUrl: property.sourceUrl,
        });

        await wait(120);
      } catch (error) {
        failed.push({
          sourceUrl: item.url,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }

    return jsonResponse({
      ok: true,
      dryRun,
      uploadImages,
      totalInKiteProp: allItems.length,
      offset: offsetParam,
      limit: limitParam,
      foundInThisRun: items.length,
      imported: imported.length,
      skipped: skipped.length,
      failed: failed.length,
      nextOffset: offsetParam + items.length,
      done: offsetParam + items.length >= allItems.length,
      importedItems: imported,
      skippedItems: skipped,
      failedItems: failed,
      note: dryRun
        ? "Prueba. No insertó nada ni subió fotos."
        : "Importación finalizada.",
    });
  } catch (error) {
    return jsonResponse({
      ok: false,
      error: error instanceof Error ? error.message : String(error),
    }, 500);
  }
});
