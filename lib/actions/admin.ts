"use server";

import bcrypt from "bcryptjs";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { prisma } from "../prisma";
import { requireUser } from "../auth";
import { audit } from "../notify";
import {
  canManageContent,
  canManageDelivery,
  canManageLeads,
  canManageOrders,
  canManageProducts,
  canManageTeam,
  canSeeAllLeads,
} from "../roles";
import { sendMail } from "../mail";
import {
  CREDIT_STATUSES,
  LEAD_STATUSES,
  STAGE_REASONS,
  ORDER_STATUSES,
  PRODUCT_STATUSES,
  ROLES,
  leadStatusLabel,
  type FormState,
  num,
  slugify,
  str,
} from "../types";

function ok(path: string): never {
  revalidatePath(path);
  revalidatePath("/");
  redirect(path);
}

export async function saveProduct(_prev: FormState, formData: FormData): Promise<FormState> {
  const user = await requireUser();
  if (!canManageProducts(user.role)) return { error: "Your role cannot edit products." };
  const id = str(formData, "id");
  const name = str(formData, "name");
  const sku = str(formData, "sku").toUpperCase();
  const categoryId = str(formData, "categoryId");
  const description = str(formData, "description");
  const unit = str(formData, "unit");
  const price = num(formData, "price");
  const promoRaw = str(formData, "promoPrice");
  const moq = num(formData, "moq");
  const weightKg = num(formData, "weightKg");
  const stockStatus = str(formData, "stockStatus");
  if (name.length < 2 || sku.length < 2 || description.length < 8 || !unit) {
    return { error: "Name, SKU, unit and description are required." };
  }
  if (!Number.isFinite(price) || price < 0 || !Number.isFinite(moq) || moq < 1 || !Number.isFinite(weightKg) || weightKg <= 0) {
    return { error: "Check the price, minimum order and weight." };
  }
  if (!PRODUCT_STATUSES.some((item) => item.id === stockStatus)) return { error: "Choose a product status." };
  const category = await prisma.category.findUnique({ where: { id: categoryId } });
  if (!category) return { error: "Choose a category." };
  const specs = str(formData, "specsText")
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const [label, ...rest] = line.split("|");
      return { label: label.trim(), value: rest.join("|").trim() };
    })
    .filter((spec) => spec.label && spec.value);
  const features = str(formData, "featuresText")
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  const images = str(formData, "imagesText")
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.startsWith("http") || line.startsWith("/"));
  const leadDaysRaw = str(formData, "leadTimeDays");
  const data = {
    name,
    sku,
    categoryId,
    description,
    unit,
    price,
    promoPrice: promoRaw ? num(formData, "promoPrice") : null,
    moq: Math.round(moq),
    weightKg,
    stockStatus,
    stockQty: str(formData, "stockQty") ? Math.round(num(formData, "stockQty")) : null,
    deliveryNotes: str(formData, "deliveryNotes") || null,
    brand: str(formData, "brand") || null,
    modelNumber: str(formData, "modelNumber") || null,
    barcode: str(formData, "barcode") || null,
    colour: str(formData, "colour") || null,
    sizeLabel: str(formData, "sizeLabel") || null,
    packSize: str(formData, "packSize") || null,
    leadTimeDays: leadDaysRaw && Number.isFinite(num(formData, "leadTimeDays"))
      ? Math.round(num(formData, "leadTimeDays"))
      : null,
    leadTimeNote: str(formData, "leadTimeNote") || null,
    useCase: str(formData, "useCase") || null,
    features: JSON.stringify(features),
    tags: str(formData, "tags"),
    images: JSON.stringify(images),
    specs: JSON.stringify(specs),
    relatedSlugs: str(formData, "relatedSlugs"),
    warranty: str(formData, "warranty") || null,
    datasheetUrl: str(formData, "datasheetUrl") || null,
    installRequired: formData.get("installRequired") === "yes",
    launchDate: str(formData, "launchDate") || null,
    featured: formData.get("featured") === "yes",
    seoTitle: str(formData, "seoTitle") || null,
    seoDescription: str(formData, "seoDescription") || null,
    active: formData.get("active") === "yes",
  };
  const skuOwner = await prisma.product.findUnique({ where: { sku } });
  if (skuOwner && skuOwner.id !== id) return { error: "That SKU is already in the catalogue." };
  if (id) {
    await prisma.product.update({ where: { id }, data });
    await audit("update", "product", id, name, user.email);
  } else {
    let slug = slugify(name) || slugify(sku);
    if (await prisma.product.findUnique({ where: { slug } })) slug = `${slug}-${sku.toLowerCase()}`;
    await prisma.product.create({ data: { ...data, slug } });
    await audit("create", "product", slug, name, user.email);
  }
  revalidatePath("/products");
  ok("/admin/products");
}

export async function deleteProduct(formData: FormData) {
  const user = await requireUser();
  if (!canManageProducts(user.role)) return;
  const id = str(formData, "id");
  await prisma.product.delete({ where: { id } });
  await audit("delete", "product", id, undefined, user.email);
  revalidatePath("/products");
  redirect("/admin/products");
}

export async function updateListingPrice(formData: FormData) {
  const user = await requireUser();
  if (!canManageProducts(user.role)) return;
  const id = str(formData, "id");
  const price = num(formData, "price");
  const promoRaw = str(formData, "promoPrice");
  if (!id || !Number.isFinite(price) || price < 0) return;
  const promoPrice = promoRaw ? num(formData, "promoPrice") : null;
  if (promoPrice != null && (!Number.isFinite(promoPrice) || promoPrice < 0)) return;
  const product = await prisma.product.update({
    where: { id },
    data: { price, promoPrice },
  });
  await audit("price", "product", id, `${product.sku} ${price}`, user.email);
  revalidatePath("/products");
  revalidatePath(`/products/${product.slug}`);
  revalidatePath("/admin/products");
}

export async function setListingVisible(formData: FormData) {
  const user = await requireUser();
  if (!canManageProducts(user.role)) return;
  const id = str(formData, "id");
  const active = formData.get("active") === "yes";
  const product = await prisma.product.update({ where: { id }, data: { active } });
  await audit(active ? "show" : "hide", "product", id, product.name, user.email);
  revalidatePath("/products");
  revalidatePath(`/products/${product.slug}`);
  revalidatePath("/admin/products");
}

export async function uploadProductImage(formData: FormData): Promise<{ url?: string; error?: string }> {
  try {
    const user = await requireUser();
    if (!canManageProducts(user.role) && !canManageContent(user.role)) {
      return { error: "Your role cannot add photos." };
    }
    const file = formData.get("file");
    if (!(file instanceof File) || file.size === 0) return { error: "Choose a photo." };
    if (file.size > 4 * 1024 * 1024) return { error: "Photos must be under 4 MB." };
    const types: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };
    const ext = types[file.type];
    if (!ext) return { error: "Use a JPG, PNG, or WebP photo." };
    const bytes = Buffer.from(await file.arrayBuffer());
    const media = await prisma.mediaFile.create({
      data: {
        filename: file.name || `photo.${ext}`,
        mimeType: file.type,
        bytes,
        size: bytes.length,
      },
    });
    await audit("upload", "media", media.id, media.filename, user.email);
    return { url: `/api/media/${media.id}` };
  } catch {
    return { error: "The photo could not be saved. Try a smaller JPG, PNG, or WebP." };
  }
}

export async function saveCategory(_prev: FormState, formData: FormData): Promise<FormState> {
  const user = await requireUser();
  if (!canManageContent(user.role)) return { error: "Your role cannot edit categories." };
  const name = str(formData, "name");
  const description = str(formData, "description");
  if (name.length < 2) return { error: "Category name is required." };
  const id = str(formData, "id");
  const base = {
    name,
    description,
    image: str(formData, "image") || null,
    sortOrder: Number.isFinite(num(formData, "sortOrder")) ? num(formData, "sortOrder") : 0,
    active: formData.get("active") === "yes",
  };
  if (id) {
    await prisma.category.update({ where: { id }, data: base });
  } else {
    let slug = slugify(name);
    if (await prisma.category.findUnique({ where: { slug } })) slug = `${slug}-${Date.now().toString().slice(-4)}`;
    await prisma.category.create({ data: { ...base, slug } });
  }
  await audit("save", "category", id || name, name, user.email);
  ok("/admin/categories");
}

async function assertLeadAccess(user: { id: string; role: string }, id: string) {
  const lead = await prisma.lead.findUnique({ where: { id } });
  if (!lead) return { error: "Lead not found." as const, lead: null };
  if (!canSeeAllLeads(user.role) && lead.assignedToId && lead.assignedToId !== user.id) {
    return { error: "This lead is assigned to someone else." as const, lead: null };
  }
  return { error: null, lead };
}

/** Board drag / detail stage move — confirmation note required when status changes. */
export async function moveLeadStage(_prev: FormState, formData: FormData): Promise<FormState> {
  const user = await requireUser();
  if (!canManageLeads(user.role)) return { error: "Your role cannot update leads." };
  const id = str(formData, "id");
  const access = await assertLeadAccess(user, id);
  if (access.error || !access.lead) return { error: access.error || "Lead not found." };
  const lead = access.lead;

  const status = str(formData, "status");
  if (!LEAD_STATUSES.some((item) => item.id === status)) return { error: "Choose a status." };

  const message = str(formData, "message").trim();
  const reason = str(formData, "reason") || null;
  if (reason && !STAGE_REASONS.some((item) => item.id === reason)) return { error: "Choose a valid reason tag." };

  const followUpDate = formData.has("followUpDate") ? str(formData, "followUpDate") || null : lead.followUpDate;
  const followUpAction = formData.has("followUpAction") ? str(formData, "followUpAction") || null : lead.nextAction;
  const statusChanged = status !== lead.status;
  const requireConfirm = statusChanged || str(formData, "confirm") === "1";

  if (requireConfirm && message.length < 5) {
    return { error: "Confirm with a short note (why this stage, what changed, what the customer wants)." };
  }
  if (statusChanged && (status === "lost" || status === "won") && !reason) {
    return { error: "Won and lost moves need a reason tag." };
  }

  const kind = statusChanged ? "stage_change" : followUpDate || followUpAction ? "follow_up" : "note";
  const body =
    message ||
    (statusChanged
      ? `Moved from ${leadStatusLabel(lead.status)} to ${leadStatusLabel(status)}.`
      : "Pipeline updated.");

  await prisma.$transaction([
    prisma.lead.update({
      where: { id },
      data: {
        status,
        followUpDate,
        nextAction: followUpAction,
        stageReason: reason ?? lead.stageReason,
        ...(formData.has("quoteValue")
          ? { quoteValue: str(formData, "quoteValue") ? num(formData, "quoteValue") : lead.quoteValue }
          : {}),
        ...(formData.has("assignedToId") ? { assignedToId: str(formData, "assignedToId") || null } : {}),
      },
    }),
    prisma.leadEvent.create({
      data: {
        leadId: id,
        authorId: user.id,
        authorName: user.name,
        kind,
        body,
        reason,
        fromStatus: lead.status,
        toStatus: status,
        followUpDate,
        followUpAction,
      },
    }),
  ]);

  await audit(statusChanged ? "stage" : "update", "lead", id, `${lead.status}→${status}`, user.email);
  revalidatePath(`/admin/leads/${id}`);
  revalidatePath("/admin/leads");
  return {
    success: statusChanged
      ? `Moved to ${leadStatusLabel(status)}.`
      : "Lead updated.",
  };
}

/** @deprecated Prefer moveLeadStage — kept so older forms still compile; enforces confirmation on status change. */
export async function updateLead(_prev: FormState, formData: FormData): Promise<FormState> {
  return moveLeadStage(_prev, formData);
}

export async function addNote(_prev: FormState, formData: FormData): Promise<FormState> {
  const user = await requireUser();
  if (!canManageLeads(user.role)) return { error: "Your role cannot add notes." };
  const leadId = str(formData, "leadId");
  const access = await assertLeadAccess(user, leadId);
  if (access.error || !access.lead) return { error: access.error || "Lead not found." };

  const body = str(formData, "body").trim();
  if (body.length < 2) return { error: "Write a note first." };
  const reason = str(formData, "reason") || null;
  if (reason && !STAGE_REASONS.some((item) => item.id === reason)) return { error: "Choose a valid reason tag." };
  const followUpDate = str(formData, "followUpDate") || null;
  const followUpAction = str(formData, "followUpAction") || null;
  const kind = followUpDate || followUpAction ? "follow_up" : "note";

  await prisma.$transaction([
    prisma.leadNote.create({
      data: { leadId, body, authorId: user.id, authorName: user.name },
    }),
    prisma.leadEvent.create({
      data: {
        leadId,
        authorId: user.id,
        authorName: user.name,
        kind,
        body,
        reason,
        fromStatus: access.lead.status,
        toStatus: access.lead.status,
        followUpDate,
        followUpAction,
      },
    }),
    ...(followUpDate || followUpAction || reason
      ? [
          prisma.lead.update({
            where: { id: leadId },
            data: {
              ...(followUpDate ? { followUpDate } : {}),
              ...(followUpAction ? { nextAction: followUpAction } : {}),
              ...(reason ? { stageReason: reason } : {}),
            },
          }),
        ]
      : []),
  ]);

  revalidatePath(`/admin/leads/${leadId}`);
  revalidatePath("/admin/leads");
  return { success: "Logged on the CRM timeline." };
}

export async function createLead(_prev: FormState, formData: FormData): Promise<FormState> {
  const user = await requireUser();
  if (!canManageLeads(user.role)) return { error: "Your role cannot create leads." };
  const name = str(formData, "name");
  const phone = str(formData, "phone");
  const location = str(formData, "location") || "Harare";
  if (name.length < 2 || phone.length < 7) return { error: "Name and phone are required." };

  const lead = await prisma.lead.create({
    data: {
      name,
      phone,
      whatsapp: str(formData, "whatsapp") || phone,
      email: str(formData, "email") || null,
      location,
      company: str(formData, "company") || null,
      customerType: str(formData, "customerType") || "retail",
      productName: str(formData, "productName") || null,
      requirements: str(formData, "requirements") || null,
      source: str(formData, "source") || "direct",
      status: "new",
      assignedToId: user.id,
      followUpDate: str(formData, "followUpDate") || null,
      nextAction: str(formData, "nextAction") || "First contact",
    },
  });

  await prisma.leadEvent.create({
    data: {
      leadId: lead.id,
      authorId: user.id,
      authorName: user.name,
      kind: "note",
      body: str(formData, "message") || "Lead created on the desk.",
      toStatus: "new",
      followUpDate: lead.followUpDate,
      followUpAction: lead.nextAction,
    },
  });

  await audit("create", "lead", lead.id, name, user.email);
  revalidatePath("/admin/leads");
  redirect(`/admin/leads/${lead.id}`);
}

export async function claimLead(formData: FormData) {
  const user = await requireUser();
  if (!canManageLeads(user.role)) return;
  const id = str(formData, "id");
  const lead = await prisma.lead.findUnique({ where: { id } });
  if (!lead || (lead.assignedToId && lead.assignedToId !== user.id && !canSeeAllLeads(user.role))) return;
  const nextStatus = lead.status === "new" ? "contacted" : lead.status;
  await prisma.$transaction([
    prisma.lead.update({
      where: { id },
      data: { assignedToId: user.id, status: nextStatus, nextAction: lead.nextAction || "Make first contact" },
    }),
    prisma.leadEvent.create({
      data: {
        leadId: id,
        authorId: user.id,
        authorName: user.name,
        kind: "claim",
        body: `Claimed by ${user.name}.`,
        fromStatus: lead.status,
        toStatus: nextStatus,
        followUpAction: lead.nextAction || "Make first contact",
      },
    }),
  ]);
  await audit("claim", "lead", id, user.name, user.email);
  revalidatePath("/admin/leads");
  redirect(`/admin/leads/${id}`);
}

export async function updateOrder(_prev: FormState, formData: FormData): Promise<FormState> {
  const user = await requireUser();
  if (!canManageOrders(user.role)) return { error: "Your role cannot update orders." };
  const id = str(formData, "id");
  const status = str(formData, "status");
  if (!ORDER_STATUSES.some((item) => item.id === status)) return { error: "Choose a status." };
  const order = await prisma.order.update({
    where: { id },
    data: {
      status,
      paymentStatus: str(formData, "paymentStatus") || "unpaid",
      vehicle: str(formData, "vehicle") || null,
      driver: str(formData, "driver") || null,
      deliveryDate: str(formData, "deliveryDate") || null,
      notes: str(formData, "notes") || null,
    },
  });
  if (order.leadId && ["confirmed", "loading", "dispatched", "in_transit", "delivered"].includes(status)) {
    await prisma.lead.update({ where: { id: order.leadId }, data: { status: "won" } });
  }
  await audit("update", "order", id, status, user.email);
  revalidatePath("/admin/orders");
  return { success: "Order updated." };
}

export async function savePromotion(_prev: FormState, formData: FormData): Promise<FormState> {
  const user = await requireUser();
  if (!canManageContent(user.role)) return { error: "Your role cannot edit promotions." };
  const title = str(formData, "title");
  const headline = str(formData, "headline");
  const description = str(formData, "description");
  if (title.length < 2 || headline.length < 2) return { error: "Title and headline are required." };
  const id = str(formData, "id");
  const data = {
    title,
    headline,
    description,
    image: str(formData, "image") || null,
    video: str(formData, "video") || null,
    model: str(formData, "model") || null,
    priceLabel: str(formData, "priceLabel") || null,
    discount: str(formData, "discount") || null,
    cta: str(formData, "cta") || "quote",
    ctaHref: str(formData, "ctaHref") || "/quote",
    targetArea: str(formData, "targetArea") || null,
    audience: str(formData, "audience") || null,
    expiresAt: str(formData, "expiresAt") || null,
    active: formData.get("active") === "yes",
  };
  if (id) await prisma.promotion.update({ where: { id }, data });
  else {
    let slug = slugify(title);
    if (await prisma.promotion.findUnique({ where: { slug } })) slug = `${slug}-${Date.now().toString().slice(-4)}`;
    await prisma.promotion.create({ data: { ...data, slug } });
  }
  await audit("save", "promotion", id || title, title, user.email);
  revalidatePath("/promotions");
  revalidatePath("/");
  ok("/admin/promotions");
}

export async function saveProject(_prev: FormState, formData: FormData): Promise<FormState> {
  const user = await requireUser();
  if (!canManageContent(user.role)) return { error: "Your role cannot edit projects." };
  const name = str(formData, "name");
  const location = str(formData, "location");
  const description = str(formData, "description");
  if (name.length < 2 || location.length < 2) return { error: "Project name and location are required." };
  const photos = str(formData, "photos")
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.startsWith("http") || line.startsWith("/"));
  const id = str(formData, "id");
  const data = {
    name,
    location,
    contractor: str(formData, "contractor") || null,
    products: str(formData, "products"),
    quantity: str(formData, "quantity") || null,
    description,
    photos: JSON.stringify(photos),
    status: str(formData, "status") || "completed",
    featured: formData.get("featured") === "yes",
  };
  if (id) await prisma.project.update({ where: { id }, data });
  else {
    let slug = slugify(name);
    if (await prisma.project.findUnique({ where: { slug } })) slug = `${slug}-${Date.now().toString().slice(-4)}`;
    await prisma.project.create({ data: { ...data, slug } });
  }
  ok("/admin/projects");
}

export async function savePost(_prev: FormState, formData: FormData): Promise<FormState> {
  const user = await requireUser();
  if (!canManageContent(user.role)) return { error: "Your role cannot edit the journal." };
  const title = str(formData, "title");
  const excerpt = str(formData, "excerpt");
  const body = str(formData, "body");
  if (title.length < 4 || body.length < 20) return { error: "Title and article body are required." };
  const id = str(formData, "id");
  const data = {
    title,
    excerpt,
    body,
    image: str(formData, "image") || null,
    kind: str(formData, "kind") === "blog" ? "blog" : "news",
    published: formData.get("published") === "yes",
  };
  if (id) await prisma.post.update({ where: { id }, data });
  else {
    let slug = slugify(title);
    if (await prisma.post.findUnique({ where: { slug } })) slug = `${slug}-${Date.now().toString().slice(-4)}`;
    await prisma.post.create({ data: { ...data, slug } });
  }
  ok("/admin/posts");
}

export async function saveFaq(_prev: FormState, formData: FormData): Promise<FormState> {
  const user = await requireUser();
  if (!canManageContent(user.role)) return { error: "Your role cannot edit FAQs." };
  const question = str(formData, "question");
  const answer = str(formData, "answer");
  if (question.length < 4 || answer.length < 4) return { error: "Question and answer are required." };
  const id = str(formData, "id");
  const data = {
    question,
    answer,
    sortOrder: Number.isFinite(num(formData, "sortOrder")) ? num(formData, "sortOrder") : 0,
    active: formData.get("active") === "yes",
  };
  if (id) await prisma.faq.update({ where: { id }, data });
  else await prisma.faq.create({ data });
  ok("/admin/faqs");
}

export async function saveDelivery(_prev: FormState, formData: FormData): Promise<FormState> {
  const user = await requireUser();
  if (!canManageDelivery(user.role)) return { error: "Your role cannot edit delivery rates." };
  await prisma.deliverySettings.update({
    where: { id: "default" },
    data: {
      depotName: str(formData, "depotName"),
      depotAddress: str(formData, "depotAddress"),
      depotLat: num(formData, "depotLat"),
      depotLng: num(formData, "depotLng"),
      baseCharge: num(formData, "baseCharge"),
      perKm: num(formData, "perKm"),
      minCharge: num(formData, "minCharge"),
      fuelSurchargePct: num(formData, "fuelSurchargePct"),
      roadFactor: num(formData, "roadFactor"),
      extraCharge: num(formData, "extraCharge"),
    },
  });
  await audit("update", "delivery", "default", "rates", user.email);
  ok("/admin/delivery");
}

export async function saveZone(_prev: FormState, formData: FormData): Promise<FormState> {
  const user = await requireUser();
  if (!canManageDelivery(user.role)) return { error: "Your role cannot edit zones." };
  const name = str(formData, "name");
  if (name.length < 2) return { error: "Zone name is required." };
  const id = str(formData, "id");
  const data = {
    name,
    area: str(formData, "area") || "Harare",
    distanceKm: num(formData, "distanceKm"),
    lat: num(formData, "lat"),
    lng: num(formData, "lng"),
    active: formData.get("active") === "yes",
  };
  if (![data.distanceKm, data.lat, data.lng].every(Number.isFinite)) return { error: "Distance and coordinates must be numbers." };
  if (id) await prisma.zone.update({ where: { id }, data });
  else await prisma.zone.create({ data });
  ok("/admin/delivery");
}

export async function saveVehicle(_prev: FormState, formData: FormData): Promise<FormState> {
  const user = await requireUser();
  if (!canManageDelivery(user.role)) return { error: "Your role cannot edit vehicles." };
  const name = str(formData, "name");
  const capacityKg = num(formData, "capacityKg");
  const surcharge = num(formData, "surcharge");
  if (name.length < 2 || !Number.isFinite(capacityKg) || capacityKg <= 0) return { error: "Vehicle name and capacity are required." };
  const id = str(formData, "id");
  const data = {
    name,
    capacityKg,
    surcharge: Number.isFinite(surcharge) ? surcharge : 0,
    sortOrder: Number.isFinite(num(formData, "sortOrder")) ? num(formData, "sortOrder") : 0,
    active: formData.get("active") === "yes",
  };
  if (id) await prisma.vehicle.update({ where: { id }, data });
  else await prisma.vehicle.create({ data });
  ok("/admin/delivery");
}

export async function saveSettings(_prev: FormState, formData: FormData): Promise<FormState> {
  const user = await requireUser();
  if (!["super_admin", "management"].includes(user.role)) return { error: "Your role cannot edit settings." };
  await prisma.siteSetting.update({
    where: { id: "default" },
    data: {
      phone: str(formData, "phone"),
      whatsapp: str(formData, "whatsapp"),
      email: str(formData, "email"),
      address: str(formData, "address"),
      hours: str(formData, "hours"),
      about: str(formData, "about"),
      validityDays: Math.max(1, Math.round(num(formData, "validityDays") || 7)),
      disclaimer: str(formData, "disclaimer"),
      bankDetails: str(formData, "bankDetails") || null,
      paynowId: str(formData, "paynowId") || null,
    },
  });
  await audit("update", "settings", "default", "site", user.email);
  ok("/admin/settings");
}

export async function saveUser(_prev: FormState, formData: FormData): Promise<FormState> {
  const actor = await requireUser();
  if (!canManageTeam(actor.role)) return { error: "Only a super administrator can manage accounts." };
  const email = str(formData, "email").toLowerCase();
  const name = str(formData, "name");
  const role = str(formData, "role");
  const password = String(formData.get("password") ?? "");
  const id = str(formData, "id");
  if (!ROLES.some((item) => item.id === role)) return { error: "Choose a role." };
  if (name.length < 2 || !email.includes("@")) return { error: "Name and email are required." };
  if (!id && password.length < 8) return { error: "New accounts need a password of at least 8 characters." };
  const existing = await prisma.user.findUnique({ where: { email } });
  if (existing && existing.id !== id) return { error: "That email is already in use." };
  const data: { name: string; email: string; role: string; phone: string | null; active: boolean; passwordHash?: string } = {
    name,
    email,
    role,
    phone: str(formData, "phone") || null,
    active: formData.get("active") === "yes",
  };
  if (password) data.passwordHash = await bcrypt.hash(password, 10);
  if (id) {
    if (actor.id === id && data.active === false) return { error: "You cannot deactivate your own account." };
    await prisma.user.update({ where: { id }, data });
  } else {
    await prisma.user.create({ data: { ...data, passwordHash: data.passwordHash! } });
  }
  await audit("save", "user", email, role, actor.email);
  ok("/admin/team");
}

export async function markNotificationsRead() {
  const user = await requireUser();
  await prisma.notification.updateMany({ data: { read: true } });
  await audit("read", "notification", undefined, undefined, user.email);
  revalidatePath("/admin");
  revalidatePath("/admin/notifications");
}

export async function updateLeadContact(_prev: FormState, formData: FormData): Promise<FormState> {
  const user = await requireUser();
  if (!canManageLeads(user.role)) return { error: "Your role cannot update leads." };
  const id = str(formData, "id");
  const lead = await prisma.lead.findUnique({ where: { id } });
  if (!lead) return { error: "Lead not found." };
  if (!canSeeAllLeads(user.role) && lead.assignedToId && lead.assignedToId !== user.id) {
    return { error: "This lead is assigned to someone else." };
  }
  const name = str(formData, "name");
  const phone = str(formData, "phone");
  if (name.length < 2 || phone.replace(/\D/g, "").length < 7) {
    return { error: "Name and a usable phone number are required." };
  }
  await prisma.lead.update({
    where: { id },
    data: {
      name,
      phone,
      whatsapp: str(formData, "whatsapp") || phone,
      email: str(formData, "email") || null,
      location: str(formData, "location") || lead.location,
      company: str(formData, "company") || null,
      customerType: str(formData, "customerType") === "contractor" ? "contractor" : "retail",
      registration: str(formData, "registration") || null,
      monthlyVolume: str(formData, "monthlyVolume") || null,
      creditRequest: str(formData, "creditRequest") || null,
      creditLimit: str(formData, "creditLimit") ? num(formData, "creditLimit") : null,
      creditStatus: CREDIT_STATUSES.some((item) => item.id === str(formData, "creditStatus"))
        ? str(formData, "creditStatus")
        : lead.creditStatus || "none",
      productName: str(formData, "productName") || lead.productName,
      quantity: str(formData, "quantity") ? num(formData, "quantity") : lead.quantity,
      requirements: str(formData, "requirements") || null,
      requiredDate: str(formData, "requiredDate") || null,
      source: str(formData, "source") || lead.source,
    },
  });
  await audit("contact", "lead", id, name, user.email);
  revalidatePath(`/admin/leads/${id}`);
  revalidatePath("/admin/customers");
  revalidatePath(`/admin/customers/${phone.replace(/\D/g, "") || id}`);
  return { success: "Customer details saved." };
}

export async function updateQuote(_prev: FormState, formData: FormData): Promise<FormState> {
  const user = await requireUser();
  if (!canManageLeads(user.role)) return { error: "Your role cannot edit quotations." };
  const id = str(formData, "id");
  const quote = await prisma.quote.findUnique({ where: { id } });
  if (!quote) return { error: "Quotation not found." };
  const customerName = str(formData, "customerName");
  const phone = str(formData, "phone");
  const location = str(formData, "location");
  const productTotal = num(formData, "productTotal");
  const deliveryCost = num(formData, "deliveryCost");
  const validDays = Math.max(1, Math.round(num(formData, "validDays") || quote.validDays));
  if (customerName.length < 2 || phone.replace(/\D/g, "").length < 7 || location.length < 2) {
    return { error: "Customer name, phone and location are required." };
  }
  if (![productTotal, deliveryCost].every(Number.isFinite) || productTotal < 0 || deliveryCost < 0) {
    return { error: "Materials and delivery amounts must be valid numbers." };
  }
  const total = Math.round((productTotal + deliveryCost) * 100) / 100;
  await prisma.quote.update({
    where: { id },
    data: {
      customerName,
      phone,
      whatsapp: str(formData, "whatsapp") || phone,
      email: str(formData, "email") || null,
      location,
      zoneName: str(formData, "zoneName") || null,
      productName: str(formData, "productName") || quote.productName,
      quantity: str(formData, "quantity") ? num(formData, "quantity") : quote.quantity,
      unit: str(formData, "unit") || quote.unit,
      unitPrice: str(formData, "unitPrice") ? num(formData, "unitPrice") : quote.unitPrice,
      productTotal,
      deliveryCost,
      total,
      validDays,
      disclaimer: str(formData, "disclaimer") || quote.disclaimer,
      items: str(formData, "items") || quote.items,
    },
  });
  if (quote.leadId) {
    await prisma.lead.update({
      where: { id: quote.leadId },
      data: {
        name: customerName,
        phone,
        whatsapp: str(formData, "whatsapp") || phone,
        email: str(formData, "email") || null,
        location,
        quoteValue: total,
      },
    });
  }
  await audit("update", "quote", quote.number, moneyTotal(total), user.email);
  revalidatePath(`/admin/quotes/${id}`);
  revalidatePath("/admin/quotes");
  return { success: "Quotation updated." };
}

export async function convertQuoteToOrder(formData: FormData) {
  const user = await requireUser();
  if (!canManageOrders(user.role)) return;
  const id = str(formData, "id");
  const quote = await prisma.quote.findUnique({ where: { id } });
  if (!quote) return;
  const existing = await prisma.order.findFirst({ where: { quoteId: quote.id } });
  if (existing) {
    redirect(`/admin/orders/${existing.id}`);
  }
  const count = await prisma.order.count();
  const number = `ORD-${new Date().getFullYear()}-${String(count + 1).padStart(4, "0")}`;
  const order = await prisma.order.create({
    data: {
      number,
      quoteId: quote.id,
      leadId: quote.leadId,
      customerName: quote.customerName,
      phone: quote.phone,
      email: quote.email,
      location: quote.location,
      items: quote.items && quote.items !== "[]"
        ? quote.items
        : JSON.stringify([{ product: quote.productName, sku: quote.sku, quantity: quote.quantity, unit: quote.unit, total: quote.productTotal }]),
      total: quote.total,
      status: "confirmed",
      paymentStatus: "unpaid",
      notes: str(formData, "notes") || null,
    },
  });
  if (quote.leadId) {
    await prisma.lead.update({ where: { id: quote.leadId }, data: { status: "negotiating" } });
  }
  await audit("convert", "order", order.number, quote.number, user.email);
  redirect(`/admin/orders/${order.id}`);
}

export async function updateOrderRecord(_prev: FormState, formData: FormData): Promise<FormState> {
  const user = await requireUser();
  if (!canManageOrders(user.role)) return { error: "Your role cannot update orders." };
  const id = str(formData, "id");
  const status = str(formData, "status");
  if (!ORDER_STATUSES.some((item) => item.id === status)) return { error: "Choose a status." };
  const customerName = str(formData, "customerName");
  const phone = str(formData, "phone");
  const location = str(formData, "location");
  const total = num(formData, "total");
  if (customerName.length < 2 || phone.replace(/\D/g, "").length < 7 || location.length < 2) {
    return { error: "Customer name, phone and location are required." };
  }
  if (!Number.isFinite(total) || total < 0) return { error: "Enter a valid order total." };
  const order = await prisma.order.update({
    where: { id },
    data: {
      status,
      paymentStatus: str(formData, "paymentStatus") || "unpaid",
      customerName,
      phone,
      email: str(formData, "email") || null,
      location,
      total,
      vehicle: str(formData, "vehicle") || null,
      driver: str(formData, "driver") || null,
      deliveryDate: str(formData, "deliveryDate") || null,
      notes: str(formData, "notes") || null,
      items: str(formData, "items") || undefined,
    },
  });
  if (order.leadId && ["confirmed", "loading", "dispatched", "in_transit", "delivered"].includes(status)) {
    await prisma.lead.update({ where: { id: order.leadId }, data: { status: status === "delivered" ? "won" : "negotiating" } });
  }
  if (order.leadId && status === "cancelled") {
    await prisma.lead.update({ where: { id: order.leadId }, data: { status: "lost" } });
  }
  await audit("update", "order", order.number, status, user.email);
  revalidatePath(`/admin/orders/${id}`);
  revalidatePath("/admin/orders");
  return { success: "Order saved." };
}

export async function deleteCategory(formData: FormData) {
  const user = await requireUser();
  if (!canManageContent(user.role)) return;
  const id = str(formData, "id");
  const linked = await prisma.product.count({ where: { categoryId: id } });
  if (linked > 0) {
    await prisma.category.update({ where: { id }, data: { active: false } });
    await audit("hide", "category", id, `${linked} products`, user.email);
  } else {
    await prisma.category.delete({ where: { id } });
    await audit("delete", "category", id, undefined, user.email);
  }
  redirect("/admin/categories");
}

export async function deletePromotion(formData: FormData) {
  const user = await requireUser();
  if (!canManageContent(user.role)) return;
  const id = str(formData, "id");
  await prisma.promotion.delete({ where: { id } });
  await audit("delete", "promotion", id, undefined, user.email);
  redirect("/admin/promotions");
}

export async function deleteProject(formData: FormData) {
  const user = await requireUser();
  if (!canManageContent(user.role)) return;
  const id = str(formData, "id");
  await prisma.project.delete({ where: { id } });
  await audit("delete", "project", id, undefined, user.email);
  redirect("/admin/projects");
}

export async function deletePost(formData: FormData) {
  const user = await requireUser();
  if (!canManageContent(user.role)) return;
  const id = str(formData, "id");
  await prisma.post.delete({ where: { id } });
  await audit("delete", "post", id, undefined, user.email);
  redirect("/admin/posts");
}

export async function deleteFaq(formData: FormData) {
  const user = await requireUser();
  if (!canManageContent(user.role)) return;
  const id = str(formData, "id");
  await prisma.faq.delete({ where: { id } });
  await audit("delete", "faq", id, undefined, user.email);
  redirect("/admin/faqs");
}

export async function deleteZone(formData: FormData) {
  const user = await requireUser();
  if (!canManageDelivery(user.role)) return;
  const id = str(formData, "id");
  await prisma.zone.delete({ where: { id } });
  await audit("delete", "zone", id, undefined, user.email);
  redirect("/admin/delivery");
}

export async function deleteVehicle(formData: FormData) {
  const user = await requireUser();
  if (!canManageDelivery(user.role)) return;
  const id = str(formData, "id");
  await prisma.vehicle.delete({ where: { id } });
  await audit("delete", "vehicle", id, undefined, user.email);
  redirect("/admin/delivery");
}

export async function deactivateUser(formData: FormData) {
  const actor = await requireUser();
  if (!canManageTeam(actor.role)) return;
  const id = str(formData, "id");
  if (actor.id === id) return;
  const person = await prisma.user.update({ where: { id }, data: { active: false } });
  await audit("deactivate", "user", person.email, undefined, actor.email);
  redirect("/admin/team");
}

export async function markQuoteFormal(formData: FormData) {
  const user = await requireUser();
  if (!canManageLeads(user.role)) return;
  const id = str(formData, "id");
  const quote = await prisma.quote.update({ where: { id }, data: { kind: "formal" } });
  if (quote.leadId) {
    await prisma.lead.update({ where: { id: quote.leadId }, data: { status: "quoted", quoteValue: quote.total } });
  }
  if (quote.email) {
    const quoteUrl = `${process.env.NEXT_PUBLIC_SITE_URL || ""}/q/${quote.publicToken}`;
    await sendMail(
      quote.email,
      `CBH formal quotation ${quote.number}`,
      `Hello ${quote.customerName},\n\nYour formal quotation ${quote.number} totals ${moneyTotal(quote.total)}.\nOpen it here: ${quoteUrl}\n\nCBH`,
    );
  }
  await audit("formalise", "quote", quote.number, undefined, user.email);
  revalidatePath(`/admin/quotes/${id}`);
  redirect(`/admin/quotes/${id}`);
}

export async function confirmOrderPayment(_prev: FormState, formData: FormData): Promise<FormState> {
  const user = await requireUser();
  if (!canManageOrders(user.role)) return { error: "Your role cannot update payments." };
  const id = str(formData, "id");
  const paymentStatus = str(formData, "paymentStatus") || "paid";
  const order = await prisma.order.update({
    where: { id },
    data: {
      paymentStatus,
      paymentRef: str(formData, "paymentRef") || undefined,
      paymentMethod: str(formData, "paymentMethod") || undefined,
      paidAt: paymentStatus === "paid" ? new Date() : null,
    },
  });
  await audit("payment", "order", order.number, paymentStatus, user.email);
  revalidatePath(`/admin/orders/${id}`);
  revalidatePath("/admin/orders");
  return { success: "Payment updated." };
}

function moneyTotal(value: number) {
  return `US$${value.toFixed(2)}`;
}

/** Remove every lead under a phone key; detach quotes/orders so history stays. */
export async function deleteCustomer(formData: FormData) {
  const user = await requireUser();
  if (!canManageLeads(user.role)) return;
  if (!canSeeAllLeads(user.role) && user.role !== "salesperson") return;
  const key = str(formData, "key");
  if (!key) return;

  const leads = await prisma.lead.findMany({
    select: { id: true, phone: true, name: true, assignedToId: true },
  });
  const group = leads.filter((lead) => (lead.phone.replace(/\D/g, "") || lead.id) === key);
  if (!group.length) {
    redirect("/admin/customers");
  }
  if (!canSeeAllLeads(user.role) && group.some((lead) => lead.assignedToId && lead.assignedToId !== user.id)) {
    redirect(`/admin/customers/${key}`);
  }

  const ids = group.map((lead) => lead.id);
  await prisma.$transaction([
    prisma.quote.updateMany({ where: { leadId: { in: ids } }, data: { leadId: null } }),
    prisma.order.updateMany({ where: { leadId: { in: ids } }, data: { leadId: null } }),
    prisma.leadEvent.deleteMany({ where: { leadId: { in: ids } } }),
    prisma.leadNote.deleteMany({ where: { leadId: { in: ids } } }),
    prisma.lead.deleteMany({ where: { id: { in: ids } } }),
  ]);
  await audit("delete", "customer", key, group[0]?.name, user.email);
  revalidatePath("/admin/customers");
  revalidatePath("/admin/leads");
  redirect("/admin/customers");
}

export async function deleteQuote(formData: FormData) {
  const user = await requireUser();
  if (!canManageLeads(user.role)) return;
  const id = str(formData, "id");
  const quote = await prisma.quote.findUnique({
    where: { id },
    include: { orders: { select: { id: true } }, lead: { select: { assignedToId: true } } },
  });
  if (!quote) {
    redirect("/admin/quotes");
  }
  if (!canSeeAllLeads(user.role) && quote.lead?.assignedToId && quote.lead.assignedToId !== user.id) {
    redirect(`/admin/quotes/${id}`);
  }
  if (quote.orders.length) {
    redirect(`/admin/quotes/${id}`);
  }
  await prisma.quote.delete({ where: { id } });
  await audit("delete", "quote", quote.number, undefined, user.email);
  revalidatePath("/admin/quotes");
  redirect("/admin/quotes");
}

export async function cancelOrder(formData: FormData) {
  const user = await requireUser();
  if (!canManageOrders(user.role)) return;
  const id = str(formData, "id");
  const order = await prisma.order.update({
    where: { id },
    data: { status: "cancelled" },
  });
  if (order.leadId) {
    await prisma.lead.update({ where: { id: order.leadId }, data: { status: "lost" } });
  }
  await audit("cancel", "order", order.number, undefined, user.email);
  revalidatePath("/admin/orders");
  revalidatePath(`/admin/orders/${id}`);
  redirect("/admin/orders");
}

export async function clearAuditLogs(formData: FormData) {
  const user = await requireUser();
  if (!["super_admin", "management"].includes(user.role)) return;
  const before = str(formData, "before") || "";
  const cutoff = before ? new Date(before) : new Date(Date.now() - 90 * 24 * 60 * 60 * 1000);
  if (Number.isNaN(cutoff.getTime())) return;
  const result = await prisma.auditLog.deleteMany({ where: { createdAt: { lt: cutoff } } });
  await audit("clear", "audit", undefined, `${result.count} rows before ${cutoff.toISOString().slice(0, 10)}`, user.email);
  revalidatePath("/admin/activity");
  redirect("/admin/activity");
}
