import { serve } from "https://deno.land/std@0.224.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const PROJECT_URL = Deno.env.get("PROJECT_URL")!;
const SERVICE_ROLE_KEY = Deno.env.get("SERVICE_ROLE_KEY")!;

const TWILIO_ACCOUNT_SID = Deno.env.get("TWILIO_ACCOUNT_SID") || "";
const TWILIO_AUTH_TOKEN = Deno.env.get("TWILIO_AUTH_TOKEN") || "";

const supabase = createClient(PROJECT_URL, SERVICE_ROLE_KEY);

const PROPERTY_TYPES = ["Departamento", "Casa", "PH", "Lote", "Terreno"];
const STATUSES = ["Publicada", "Borrador", "Reservada", "Vendida", "Alquilada", "Pausada"];
const IMAGE_BUCKET = "property-images";

type Draft = {
  title?: string;
  operation?: "venta" | "alquiler";
  type?: string;
  location?: string;
  zone?: string;
  address?: string;
  price?: string;
  expenses?: string;
  rooms?: number;
  meters?: string;
  bathrooms?: string;
  garage?: string;
  highlight?: string;
  featured?: boolean;
  publish_status?: string;
  description?: string;
  _editing?: boolean;
};

function xmlResponse(message: string) {
  return new Response(
    `<?xml version="1.0" encoding="UTF-8"?><Response><Message>${escapeXml(message)}</Message></Response>`,
    { headers: { "Content-Type": "text/xml; charset=utf-8" } },
  );
}

function escapeXml(text: string) {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

function normalizeText(value: string | null) {
  return String(value || "").trim();
}

function normalizeBody(value: string) {
  return normalizeText(value)
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
}

function isYes(value: string) {
  const clean = normalizeBody(value);
  return ["1", "si", "s", "yes", "y"].includes(clean);
}

function isNo(value: string) {
  const clean = normalizeBody(value);
  return ["2", "no", "n"].includes(clean);
}

function formatMoney(value: string) {
  const clean = value.trim();
  if (!clean) return "";
  if (clean.toLowerCase().includes("consultar")) return "Consultar";
  if (clean.toLowerCase().includes("sin expensas")) return "Sin expensas";

  if (clean.toUpperCase().startsWith("USD")) {
    const number = clean.replace(/[^\d]/g, "");
    return number ? `USD ${number.replace(/\B(?=(\d{3})+(?!\d))/g, ".")}` : clean;
  }

  if (clean.startsWith("$")) {
    const number = clean.replace(/[^\d]/g, "");
    return number ? `$ ${number.replace(/\B(?=(\d{3})+(?!\d))/g, ".")}` : clean;
  }

  const number = clean.replace(/[^\d]/g, "");
  return number ? `USD ${number.replace(/\B(?=(\d{3})+(?!\d))/g, ".")}` : clean;
}

function slugify(text: string) {
  return String(text || "propiedad")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/(^-|-$)+/g, "");
}

function extensionFromContentType(contentType: string) {
  if (contentType.includes("png")) return "png";
  if (contentType.includes("webp")) return "webp";
  return "jpg";
}

function getMenu() {
  return `Hola, soy el bot administrador de Nivel Propiedades.

¿Qué querés hacer?

1. Cargar propiedad
2. Salir`;
}

function getPhotoPrompt() {
  return `17/17 - Fotos de la propiedad:

Mandame las fotos en orden.
La primera foto que mandes queda como portada.

Cuando termines, escribí LISTO.

Si no querés cargar fotos ahora, escribí LISTO.`;
}

function generateDescription(draft: Draft) {
  const type = draft.type || "Propiedad";
  const operation = draft.operation === "alquiler" ? "en alquiler" : "en venta";
  const location = draft.location || "Zona Oeste";
  const zone = draft.zone || location;
  const rooms = draft.rooms ? `${draft.rooms} ambiente${draft.rooms === 1 ? "" : "s"}` : "";
  const meters = draft.meters ? `con una superficie aproximada de ${draft.meters}` : "";
  const highlight = draft.highlight ? `Se destaca por ${draft.highlight.toLowerCase()}.` : "";
  const garage = draft.garage && draft.garage !== "No posee" ? `Cuenta con ${draft.garage.toLowerCase()}.` : "";
  const bathrooms = draft.bathrooms && draft.bathrooms !== "No posee" ? `Dispone de ${draft.bathrooms.toLowerCase()}.` : "";
  const expenses = draft.expenses && draft.expenses !== "Consultar" ? `Expensas: ${draft.expenses}.` : "";

  if (["Lote", "Terreno"].includes(type)) {
    return `${type} ${operation} ubicado en ${zone}, ${location}. ${meters ? `Cuenta ${meters}.` : ""} ${highlight} Una opción interesante para desarrollo, inversión o proyecto propio dentro del mercado local.`
      .replace(/\s+/g, " ")
      .trim();
  }

  return `${draft.title || type} ${operation} ubicado en ${zone}, ${location}. La propiedad cuenta con ${rooms || "ambientes funcionales"} ${meters ? `y ${meters}` : ""}. ${highlight} ${garage} ${bathrooms} ${expenses} Una alternativa interesante para quienes buscan una propiedad bien ubicada, funcional y acompañada de principio a fin.`
    .replace(/\s+/g, " ")
    .trim();
}

function getSummary(draft: Draft, photos: string[] = []) {
  return `Revisá los datos:

1. Título: ${draft.title || "-"}
2. Operación: ${draft.operation || "-"}
3. Tipo: ${draft.type || "-"}
4. Ubicación: ${draft.location || "-"}
5. Zona: ${draft.zone || "-"}
6. Dirección: ${draft.address || "-"}
7. Precio: ${draft.price || "-"}
8. Expensas: ${draft.expenses || "-"}
9. Ambientes: ${draft.rooms ?? "-"}
10. Superficie: ${draft.meters || "-"}
11. Baños: ${draft.bathrooms || "-"}
12. Cochera: ${draft.garage || "-"}
13. Destacado: ${draft.highlight || "-"}
14. Destacada: ${draft.featured ? "Sí" : "No"}
15. Estado: ${draft.publish_status || "-"}
16. Descripción: ${draft.description || "-"}
17. Fotos: ${photos.length}

¿Está todo correcto?

1. Sí, guardar propiedad
2. No, corregir un dato
3. Cancelar`;
}

async function isAuthorized(phone: string) {
  const { data, error } = await supabase
    .from("whatsapp_admins")
    .select("id")
    .eq("phone", phone)
    .eq("active", true)
    .maybeSingle();

  if (error) {
    console.error(error);
    return false;
  }

  return Boolean(data);
}

async function getSession(phone: string) {
  const { data, error } = await supabase
    .from("whatsapp_sessions")
    .select("*")
    .eq("phone", phone)
    .maybeSingle();

  if (error) throw error;
  if (data) return data;

  const { data: created, error: createError } = await supabase
    .from("whatsapp_sessions")
    .insert({ phone, step: "menu", draft: {}, photos: [] })
    .select("*")
    .single();

  if (createError) throw createError;
  return created;
}

async function updateSession(phone: string, step: string, draft: Draft = {}, photos: string[] = []) {
  const { error } = await supabase
    .from("whatsapp_sessions")
    .upsert({ phone, step, draft, photos }, { onConflict: "phone" });

  if (error) throw error;
}

async function resetSession(phone: string) {
  await updateSession(phone, "menu", {}, []);
}

async function finishEditOrContinue(phone: string, draft: Draft, photos: string[], nextStep: string, nextPrompt: string) {
  if (draft._editing) {
    delete draft._editing;
    await updateSession(phone, "confirm", draft, photos);
    return getSummary(draft, photos);
  }

  await updateSession(phone, nextStep, draft, photos);
  return nextPrompt;
}

async function uploadTwilioMedia(mediaUrl: string, contentType: string, draft: Draft, index: number) {
  if (!TWILIO_ACCOUNT_SID || !TWILIO_AUTH_TOKEN) {
    throw new Error("Faltan TWILIO_ACCOUNT_SID y TWILIO_AUTH_TOKEN en secrets.");
  }

  const basicAuth = btoa(`${TWILIO_ACCOUNT_SID}:${TWILIO_AUTH_TOKEN}`);

  const response = await fetch(mediaUrl, {
    headers: { Authorization: `Basic ${basicAuth}` },
  });

  if (!response.ok) throw new Error("No se pudo descargar la foto desde Twilio.");

  const arrayBuffer = await response.arrayBuffer();
  const ext = extensionFromContentType(contentType);
  const filePath = `whatsapp/${Date.now()}-${slugify(draft.title || "propiedad")}-${index + 1}.${ext}`;

  const { error } = await supabase.storage
    .from(IMAGE_BUCKET)
    .upload(filePath, new Uint8Array(arrayBuffer), {
      contentType: contentType || "image/jpeg",
      upsert: false,
    });

  if (error) throw error;

  const { data } = supabase.storage.from(IMAGE_BUCKET).getPublicUrl(filePath);
  return data.publicUrl;
}

async function uploadIncomingPhotos(formData: FormData, draft: Draft, existingPhotos: string[]) {
  const numMedia = Number(formData.get("NumMedia")?.toString() || "0");
  if (!numMedia) return existingPhotos;

  const photos = [...existingPhotos];

  for (let i = 0; i < numMedia; i++) {
    const mediaUrl = normalizeText(formData.get(`MediaUrl${i}`)?.toString() || "");
    const contentType = normalizeText(formData.get(`MediaContentType${i}`)?.toString() || "image/jpeg");

    if (!mediaUrl || !contentType.startsWith("image/")) continue;

    const publicUrl = await uploadTwilioMedia(mediaUrl, contentType, draft, photos.length);
    photos.push(publicUrl);
  }

  return photos;
}

async function saveProperty(draft: Draft, photos: string[]) {
  const details = [
    draft.rooms ? `${draft.rooms} ambiente${draft.rooms === 1 ? "" : "s"}` : "",
    draft.meters || "",
    draft.highlight || "",
  ].filter(Boolean);

  const keywords = [draft.title, draft.operation, draft.type, draft.location, draft.zone, draft.address, draft.highlight]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();

  const { error } = await supabase.from("properties").insert({
    title: draft.title,
    operation: draft.operation,
    type: draft.type,
    location: draft.location,
    zone: draft.zone,
    address: draft.address,
    rooms: draft.rooms || 0,
    price: draft.price,
    expenses: draft.expenses,
    meters: draft.meters,
    bathrooms: draft.bathrooms,
    garage: draft.garage,
    highlight: draft.highlight,
    details,
    description: draft.description,
    keywords,
    featured: draft.featured || false,
    publish_status: draft.publish_status || "Borrador",
    image: photos[0] || "",
    images: photos,
  });

  if (error) throw error;
}

async function handleMessage(phone: string, body: string, formData: FormData) {
  const lowerBody = normalizeBody(body);

  if (["hola", "menu", "inicio", "volver"].includes(lowerBody)) {
    await resetSession(phone);
    return getMenu();
  }

  if (["salir", "cancelar"].includes(lowerBody)) {
    await resetSession(phone);
    return "Conversación cancelada. Escribí HOLA cuando quieras empezar de nuevo.";
  }

  const session = await getSession(phone);
  const step = session.step;
  const draft: Draft = session.draft || {};
  const photos: string[] = Array.isArray(session.photos) ? session.photos : [];

  if (step === "menu") {
    if (body === "1") {
      await updateSession(phone, "title", {}, []);
      return "Perfecto. Vamos a cargar una propiedad.\n\n1/17 - Escribí el título:";
    }
    if (body === "2") {
      await resetSession(phone);
      return "Listo. Conversación finalizada.";
    }
    return getMenu();
  }

  if (step === "title") {
    draft.title = body;
    return await finishEditOrContinue(phone, draft, photos, "operation", "2/17 - Operación:\n\n1. Venta\n2. Alquiler");
  }

  if (step === "operation") {
    if (body === "1") draft.operation = "venta";
    else if (body === "2") draft.operation = "alquiler";
    else return "Respondé con 1 para Venta o 2 para Alquiler.";
    return await finishEditOrContinue(phone, draft, photos, "type", "3/17 - Tipo de propiedad:\n\n1. Departamento\n2. Casa\n3. PH\n4. Lote\n5. Terreno");
  }

  if (step === "type") {
    const index = Number(body) - 1;
    if (!PROPERTY_TYPES[index]) return "Elegí una opción válida:\n\n1. Departamento\n2. Casa\n3. PH\n4. Lote\n5. Terreno";
    draft.type = PROPERTY_TYPES[index];
    return await finishEditOrContinue(phone, draft, photos, "location", "4/17 - Ubicación principal:\n\nEj: Ramos Mejía, Parque Leloir, Haedo, Morón, etc.");
  }

  if (step === "location") {
    draft.location = body;
    return await finishEditOrContinue(phone, draft, photos, "zone", "5/17 - Zona o barrio específico:\n\nEj: Centro, Norte, Sur, Barrio cerrado, etc.\n\nSi no aplica, escribí NO.");
  }

  if (step === "zone") {
    draft.zone = lowerBody === "no" ? draft.location : body;
    return await finishEditOrContinue(phone, draft, photos, "address", "6/17 - Dirección exacta:\n\nEj: Av. de Mayo 325, Ramos Mejía.");
  }

  if (step === "address") {
    draft.address = body;
    return await finishEditOrContinue(phone, draft, photos, "price", "7/17 - Precio:\n\nEj: USD 150000, $ 500000 o Consultar.");
  }

  if (step === "price") {
    draft.price = formatMoney(body);
    return await finishEditOrContinue(phone, draft, photos, "expenses", "8/17 - Expensas:\n\nEj: $ 85000, Sin expensas o Consultar.");
  }

  if (step === "expenses") {
    draft.expenses = formatMoney(body);
    return await finishEditOrContinue(phone, draft, photos, "rooms", "9/17 - Ambientes:\n\nEscribí solo el número. Ej: 3.\n\nSi no aplica, escribí 0.");
  }

  if (step === "rooms") {
    const rooms = Number(body);
    if (Number.isNaN(rooms)) return "Escribí solo un número. Ej: 3.";
    draft.rooms = rooms;
    return await finishEditOrContinue(phone, draft, photos, "meters", "10/17 - Superficie:\n\nEscribí solo el número de m². Ej: 85.");
  }

  if (step === "meters") {
    const meters = body.replace(/[^\d]/g, "");
    if (!meters) return "Escribí solo el número de m². Ej: 85.";
    draft.meters = `${meters} m²`;
    return await finishEditOrContinue(phone, draft, photos, "bathrooms", "11/17 - Baños:\n\nEscribí solo el número. Ej: 1.\n\nSi no posee, escribí 0.");
  }

  if (step === "bathrooms") {
    const bathrooms = Number(body);
    if (Number.isNaN(bathrooms)) return "Escribí solo un número. Ej: 1.";
    draft.bathrooms = bathrooms <= 0 ? "No posee" : `${bathrooms} baño${bathrooms === 1 ? "" : "s"}`;
    return await finishEditOrContinue(phone, draft, photos, "garage", "12/17 - Cochera:\n\n0. No posee\n1. 1 cochera\n2. 2 cocheras\n3. 3 cocheras\n4. 4+ cocheras");
  }

  if (step === "garage") {
    if (body === "0") draft.garage = "No posee";
    else if (["1", "2", "3"].includes(body)) draft.garage = `${body} cochera${body === "1" ? "" : "s"}`;
    else if (body === "4") draft.garage = "4+ cocheras";
    else return "Elegí una opción válida: 0, 1, 2, 3 o 4.";
    return await finishEditOrContinue(phone, draft, photos, "highlight", "13/17 - Punto destacado:\n\nEj: Terraza propia, jardín, pileta, cochera, luminoso, excelente ubicación.");
  }

  if (step === "highlight") {
    draft.highlight = body;
    return await finishEditOrContinue(phone, draft, photos, "featured", "14/17 - ¿Querés marcarla como destacada?\n\n1. Sí\n2. No");
  }

  if (step === "featured") {
    if (body === "1") draft.featured = true;
    else if (body === "2") draft.featured = false;
    else return "Respondé 1 para Sí o 2 para No.";
    return await finishEditOrContinue(phone, draft, photos, "publish_status", "15/17 - Estado de publicación:\n\n1. Publicada\n2. Borrador\n3. Reservada\n4. Vendida\n5. Alquilada\n6. Pausada");
  }

  if (step === "publish_status") {
    const index = Number(body) - 1;
    if (!STATUSES[index]) return "Elegí una opción válida:\n\n1. Publicada\n2. Borrador\n3. Reservada\n4. Vendida\n5. Alquilada\n6. Pausada";
    draft.publish_status = STATUSES[index];
    return await finishEditOrContinue(phone, draft, photos, "photos", getPhotoPrompt());
  }

  if (step === "photos") {
    const uploadedPhotos = await uploadIncomingPhotos(formData, draft, photos);
    const hasNewPhotos = uploadedPhotos.length > photos.length;

    if (hasNewPhotos) {
      await updateSession(phone, "photos", draft, uploadedPhotos);
      return `Foto recibida y cargada. Total: ${uploadedPhotos.length}.\n\nMandá otra foto o escribí LISTO para seguir.`;
    }

    if (lowerBody === "listo") {
      if (draft._editing) {
        delete draft._editing;
        await updateSession(phone, "confirm", draft, uploadedPhotos);
        return getSummary(draft, uploadedPhotos);
      }
      await updateSession(phone, "description_choice", draft, uploadedPhotos);
      return "Descripción:\n\n1. Generar automáticamente\n2. Escribir manualmente";
    }

    return getPhotoPrompt();
  }

  if (step === "description_choice") {
    if (body === "1") {
      draft.description = generateDescription(draft);
      return await finishEditOrContinue(phone, draft, photos, "confirm", getSummary(draft, photos));
    }
    if (body === "2") {
      await updateSession(phone, "description_manual", draft, photos);
      return "Escribí la descripción de la propiedad:";
    }
    return "Respondé 1 para generar automáticamente o 2 para escribir manualmente.";
  }

  if (step === "description_manual") {
    draft.description = body;
    return await finishEditOrContinue(phone, draft, photos, "confirm", getSummary(draft, photos));
  }

  if (step === "confirm") {
    if (body === "1") {
      await saveProperty(draft, photos);
      await resetSession(phone);
      return "Listo. Propiedad guardada correctamente en la web.";
    }
    if (body === "2") {
      await updateSession(phone, "edit_select", draft, photos);
      return "¿Qué dato querés corregir? Respondé con el número:\n\n1. Título\n2. Operación\n3. Tipo\n4. Ubicación\n5. Zona\n6. Dirección\n7. Precio\n8. Expensas\n9. Ambientes\n10. Superficie\n11. Baños\n12. Cochera\n13. Destacado\n14. Destacada\n15. Estado\n16. Descripción\n17. Fotos";
    }
    if (body === "3") {
      await resetSession(phone);
      return "Carga cancelada. Escribí HOLA para empezar de nuevo.";
    }
    return "Respondé 1 para guardar, 2 para corregir o 3 para cancelar.";
  }

  if (step === "edit_select") {
    const fieldNumber = Number(body);
    const editMap: Record<number, string> = {
      1: "title", 2: "operation", 3: "type", 4: "location", 5: "zone", 6: "address", 7: "price", 8: "expenses", 9: "rooms", 10: "meters", 11: "bathrooms", 12: "garage", 13: "highlight", 14: "featured", 15: "publish_status", 16: "description_choice", 17: "photos",
    };
    const nextStep = editMap[fieldNumber];
    if (!nextStep) return "Elegí un número válido del 1 al 17.";

    draft._editing = true;

    if (fieldNumber === 17) {
      await updateSession(phone, "photos", draft, []);
      return "Perfecto. Vamos a reemplazar las fotos.\n\nMandame las fotos en orden.\nLa primera queda como portada.\n\nCuando termines, escribí LISTO.";
    }

    await updateSession(phone, nextStep, draft, photos);

    if (nextStep === "title") return "Nuevo título:";
    if (nextStep === "operation") return "Nueva operación:\n\n1. Venta\n2. Alquiler";
    if (nextStep === "type") return "Nuevo tipo:\n\n1. Departamento\n2. Casa\n3. PH\n4. Lote\n5. Terreno";
    if (nextStep === "location") return "Nueva ubicación principal:";
    if (nextStep === "zone") return "Nueva zona o barrio específico:";
    if (nextStep === "address") return "Nueva dirección exacta:";
    if (nextStep === "price") return "Nuevo precio:";
    if (nextStep === "expenses") return "Nuevas expensas:";
    if (nextStep === "rooms") return "Nueva cantidad de ambientes:";
    if (nextStep === "meters") return "Nueva superficie en m²:";
    if (nextStep === "bathrooms") return "Nueva cantidad de baños:";
    if (nextStep === "garage") return "Nueva cochera:\n\n0. No posee\n1. 1 cochera\n2. 2 cocheras\n3. 3 cocheras\n4. 4+ cocheras";
    if (nextStep === "highlight") return "Nuevo punto destacado:";
    if (nextStep === "featured") return "¿Destacada?\n\n1. Sí\n2. No";
    if (nextStep === "publish_status") return "Nuevo estado:\n\n1. Publicada\n2. Borrador\n3. Reservada\n4. Vendida\n5. Alquilada\n6. Pausada";
    if (nextStep === "description_choice") return "Nueva descripción:\n\n1. Generar automáticamente\n2. Escribir manualmente";
    return "Perfecto. Enviá el nuevo dato.";
  }

  await resetSession(phone);
  return getMenu();
}

serve(async (req) => {
  try {
    if (req.method !== "POST") return new Response("OK", { status: 200 });

    const formData = await req.formData();
    const from = normalizeText(formData.get("From")?.toString() || "");
    const body = normalizeText(formData.get("Body")?.toString() || "");

    if (!from) return xmlResponse("No pude identificar el número.");

    const authorized = await isAuthorized(from);
    if (!authorized) return xmlResponse("No tenés permiso para usar este bot administrador.");

    const reply = await handleMessage(from, body, formData);
    return xmlResponse(reply);
  } catch (error) {
    console.error(error);
    return xmlResponse("Hubo un error procesando el mensaje. Escribí HOLA para reiniciar.");
  }
});
