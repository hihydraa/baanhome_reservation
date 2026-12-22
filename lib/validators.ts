import { z } from "zod";
import { ATTACHMENT_ALLOWED_MIME_TYPES, ATTACHMENT_MAX_SIZE_BYTES } from "@/lib/r2";
import { BANQUET_OTHER_RESOURCE_ID } from "@/lib/banquet-room";

export const bookingSourceEnum = z.enum(["WALK_IN", "AGODA", "PHONE", "LINE_OA", "OTHER"]);
export const accommodationStatusEnum = z.enum([
  "RESERVED",
  "CHECKED_IN",
  "CHECKED_OUT",
  "CANCELLED",
]);
export const banquetEventTypeEnum = z.enum(["MEETING", "BANQUET", "SEMINAR", "OTHER"]);
export const banquetStatusEnum = z.enum(["RESERVED", "CONFIRMED", "CANCELLED"]);
export const paymentMethodEnum = z.enum(["CASH", "TRANSFER", "CREDIT_CARD"]);

const dateOnly = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "รูปแบบวันที่ไม่ถูกต้อง");
const timeOnly = z.string().regex(/^\d{2}:\d{2}$/, "รูปแบบเวลาไม่ถูกต้อง");

export const customerInputSchema = z.object({
  name: z.string().min(1, "กรุณากรอกชื่อลูกค้า"),
  phone: z.string().optional(),
  taxId: z.string().optional(),
  address: z.string().optional(),
});

/** Optional customer details a booking form can send; saved to the customer directory and printed on the quotation. */
export const customerDetailsSchema = z.object({
  address: z.string().trim().max(500, "ที่อยู่ยาวเกินไป").optional(),
  /** Thai national ID or juristic person number. */
  taxId: z.string().trim().max(30, "เลขประจำตัวยาวเกินไป").optional(),
});

export const addonInputSchema = z.object({
  serviceId: z.string().optional().nullable(),
  description: z.string().optional(),
  quantity: z.coerce.number().int().min(1).default(1),
  price: z.coerce.number().min(0).default(0),
});

export const specialServiceScopeEnum = z.enum(["ACCOMMODATION", "BANQUET"]);

export const specialServiceInputSchema = z.object({
  name: z.string().min(1, "กรุณากรอกชื่อบริการ"),
  price: z.coerce.number().min(0, "ราคาต้องไม่ติดลบ"),
  scope: specialServiceScopeEnum.default("ACCOMMODATION"),
});

/** Optional first deposit recorded at the moment a booking is created. */
export const initialPaymentInputSchema = z.object({
  amount: z.coerce.number().min(0).default(0),
  method: paymentMethodEnum.default("CASH"),
  notes: z.string().optional(),
});

/** A single entry recorded in a booking's payment ledger (one "receipt").
 *  `receiptNumber` is auto-generated when omitted; staff can still override it
 *  (e.g. to match a physical receipt already issued, or fix a migrated one). */
export const paymentEntryInputSchema = z.object({
  amount: z.coerce.number().positive("จำนวนเงินต้องมากกว่า 0"),
  method: paymentMethodEnum,
  paidAt: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "รูปแบบวันที่ไม่ถูกต้อง"),
  receivedById: z.string().optional().nullable(),
  notes: z.string().optional(),
  receiptNumber: z.string().trim().min(1).optional(),
});

/** Editing a recorded payment must say why — kept in PaymentEntryLog. */
export const paymentEntryUpdateInputSchema = paymentEntryInputSchema.extend({
  reason: z.string().trim().min(3, "กรุณาระบุเหตุผลการแก้ไขรายการชำระเงิน (อย่างน้อย 3 ตัวอักษร)"),
});

/** Body of a DELETE that needs a reason (payment entry, or an ADMIN deleting a booking). */
export const bulkCancelInputSchema = z.object({
  ids: z.array(z.string().min(1)).min(1, "เลือกห้องอย่างน้อย 1 ห้อง").max(100),
  reason: z.string().trim().min(3, "กรุณาระบุเหตุผลการยกเลิก (อย่างน้อย 3 ตัวอักษร)"),
});

export const deleteReasonInputSchema = z.object({
  reason: z.string().trim().min(3, "กรุณาระบุเหตุผลการลบ (อย่างน้อย 3 ตัวอักษร)"),
});

export const accommodationBookingInputSchema = z
  .object({
    resourceId: z.string().min(1, "กรุณาเลือกห้อง"),
    customerName: z.string().min(1, "กรุณากรอกชื่อลูกค้า"),
    phone: z.string().min(1, "กรุณากรอกเบอร์โทรศัพท์"),
    customerDetails: customerDetailsSchema.optional(),
    source: bookingSourceEnum.default("WALK_IN"),
    checkIn: dateOnly,
    checkOut: dateOnly,
    guestCount: z.coerce.number().int().min(1).default(1),
    roomPrice: z.coerce.number().min(0).optional().nullable(),
    status: accommodationStatusEnum.default("RESERVED"),
    notes: z.string().optional(),
    cancelReason: z.string().optional(),
    addons: z.array(addonInputSchema).default([]),
    discountType: z.enum(["BAHT", "PERCENT"]).default("BAHT"),
    discountValue: z.coerce.number().min(0, "ส่วนลดต้องไม่ติดลบ").default(0),
    discountNote: z.string().trim().optional(),
    initialPayment: initialPaymentInputSchema.optional(),
  })
  .refine((b) => b.discountType !== "PERCENT" || b.discountValue <= 100, {
    message: "ส่วนลดเป็นเปอร์เซ็นต์ต้องไม่เกิน 100",
    path: ["discountValue"],
  })
  .refine((b) => b.checkOut > b.checkIn, {
    message: "วันที่เช็คเอาท์ต้องอยู่หลังวันที่เช็คอิน",
    path: ["checkOut"],
  });

export const accommodationChargeScopeEnum = z.enum(["RESORT", "POOL_VILLA", "ALL"]);

/** Either a whole zone ("เหมา") or an explicit list of rooms ("เลือกหลายห้องเอง") — never both. */
export const accommodationBulkBookingInputSchema = z
  .object({
    scope: accommodationChargeScopeEnum.optional(),
    resourceIds: z.array(z.string().min(1)).min(1, "เลือกห้องอย่างน้อย 1 ห้อง").optional(),
    customerName: z.string().min(1, "กรุณากรอกชื่อลูกค้า"),
    phone: z.string().min(1, "กรุณากรอกเบอร์โทรศัพท์"),
    customerDetails: customerDetailsSchema.optional(),
    source: bookingSourceEnum.default("WALK_IN"),
    checkIn: dateOnly,
    checkOut: dateOnly,
    guestCount: z.coerce.number().int().min(1).default(1),
    status: accommodationStatusEnum.default("RESERVED"),
    notes: z.string().optional(),
    initialPayment: initialPaymentInputSchema.optional(),
  })
  .refine((b) => b.checkOut > b.checkIn, {
    message: "วันที่เช็คเอาท์ต้องอยู่หลังวันที่เช็คอิน",
    path: ["checkOut"],
  })
  .refine((b) => (b.scope != null) !== (b.resourceIds != null), {
    message: "เลือกโซนที่จะเหมา หรือเลือกห้องเองอย่างใดอย่างหนึ่ง",
    path: ["scope"],
  });

/** "เปลี่ยนห้อง (อัพเกรด/ลด)" — swap an existing booking onto a different room, same dates.
 *  roomPrice defaults to the new room's standard rate when left out, but staff can override it
 *  (e.g. a negotiated upgrade price). */
export const changeRoomInputSchema = z.object({
  resourceId: z.string().min(1, "กรุณาเลือกห้องใหม่"),
  roomPrice: z.coerce.number().min(0).optional().nullable(),
});

export const banquetBookingInputSchema = z
  .object({
    resourceId: z.string().min(1, "กรุณาเลือกห้อง"),
    customRoomName: z.string().trim().max(200, "ชื่อห้อง/สถานที่ยาวเกินไป").optional(),
    eventDate: dateOnly,
    startTime: timeOnly,
    endTime: timeOnly,
    eventType: banquetEventTypeEnum.default("MEETING"),
    headcount: z.coerce.number().int().min(1).default(1),
    linkedAccommodationIds: z.array(z.string()).default([]),
    status: banquetStatusEnum.default("RESERVED"),
    notes: z.string().optional(),
    cancelReason: z.string().optional(),
    customerName: z.string().min(1, "กรุณากรอกชื่อลูกค้า/ผู้ติดต่อ"),
    phone: z.string().optional(),
    customerDetails: customerDetailsSchema.optional(),
    addons: z.array(addonInputSchema).default([]),
    discountType: z.enum(["BAHT", "PERCENT"]).default("BAHT"),
    discountValue: z.coerce.number().min(0, "ส่วนลดต้องไม่ติดลบ").default(0),
    discountNote: z.string().trim().optional(),
    initialPayment: initialPaymentInputSchema.optional(),
  })
  .refine((b) => b.discountType !== "PERCENT" || b.discountValue <= 100, {
    message: "ส่วนลดเป็นเปอร์เซ็นต์ต้องไม่เกิน 100",
    path: ["discountValue"],
  })
  .refine((b) => b.endTime > b.startTime, {
    message: "เวลาสิ้นสุดต้องอยู่หลังเวลาเริ่ม",
    path: ["endTime"],
  })
  .refine((b) => b.resourceId !== BANQUET_OTHER_RESOURCE_ID || (b.customRoomName?.length ?? 0) > 0, {
    message: "กรุณาระบุชื่อห้อง/สถานที่",
    path: ["customRoomName"],
  });

export const resourcePricingInputSchema = z.object({
  price: z.coerce.number().min(0).optional().nullable(),
  hourlyPrice: z.coerce.number().min(0).optional().nullable(),
  dailyPrice: z.coerce.number().min(0).optional().nullable(),
  capacity: z.coerce.number().int().min(0).optional().nullable(),
  roomType: z.string().optional().nullable(),
  priceCondition: z.string().optional().nullable(),
  equipment: z.string().optional().nullable(),
});

export const checkConflictInputSchema = z.object({
  resourceId: z.string().min(1),
  eventDate: dateOnly,
  startTime: timeOnly,
  endTime: timeOnly,
  excludeBookingId: z.string().optional(),
});

const usernameField = z
  .string()
  .min(3, "อย่างน้อย 3 ตัวอักษร")
  .regex(/^[a-zA-Z0-9._-]+$/, "ใช้ได้เฉพาะตัวอักษร ตัวเลข . _ -");

export const userInputSchema = z.object({
  name: z.string().min(1, "กรุณากรอกชื่อ"),
  username: usernameField,
  password: z.string().min(6, "รหัสผ่านอย่างน้อย 6 ตัวอักษร"),
  role: z.enum(["ADMIN", "STAFF", "HOUSEKEEPER", "AUDITOR"]).default("STAFF"),
});

/** `password` is optional — leaving it blank keeps the user's existing password. */
export const userUpdateInputSchema = z.object({
  name: z.string().min(1, "กรุณากรอกชื่อ"),
  username: usernameField,
  password: z.union([z.literal(""), z.string().min(6, "รหัสผ่านอย่างน้อย 6 ตัวอักษร")]).optional(),
  role: z.enum(["ADMIN", "STAFF", "HOUSEKEEPER", "AUDITOR"]),
});

export const attachmentBookingTypeEnum = z.enum(["ACCOMMODATION", "BANQUET"]);

export const attachmentPresignInputSchema = z.object({
  bookingType: attachmentBookingTypeEnum,
  bookingId: z.string().min(1),
  fileName: z.string().min(1, "กรุณาระบุชื่อไฟล์").max(255),
  mimeType: z.enum(ATTACHMENT_ALLOWED_MIME_TYPES as [string, ...string[]], {
    message: "รองรับเฉพาะไฟล์รูปภาพ (JPEG, PNG, WEBP) หรือ PDF",
  }),
  size: z
    .number()
    .int()
    .positive()
    .max(ATTACHMENT_MAX_SIZE_BYTES, `ไฟล์ต้องมีขนาดไม่เกิน ${ATTACHMENT_MAX_SIZE_BYTES / 1024 / 1024}MB`),
});

export const attachmentCreateInputSchema = attachmentPresignInputSchema.extend({
  key: z.string().min(1),
});

export const cleaningRecordInputSchema = z.object({
  resourceId: z.string().min(1),
  type: z.enum(["CHECKOUT", "STAY"]),
  items: z
    .array(
      z.object({
        name: z.string().trim().min(1).max(100),
        category: z.string().nullable().optional(),
        quantity: z.coerce.number().int().min(1).max(100000),
      })
    )
    .max(30)
    .default([]),
  notes: z.string().trim().max(500).optional(),
  repairNote: z.string().trim().max(500).optional(),
  /** yyyy-mm-dd the log shows; defaults to the day before the cleaning was recorded. */
  ledgerDate: dateOnly.optional(),
});

export const cleaningRecordUpdateSchema = cleaningRecordInputSchema.extend({ serviceDate: dateOnly.optional() });

export const housekeepingStatusEnum = z.enum(["READY", "NEEDS_CLEANING", "OUT_OF_SERVICE"]);

export const housekeepingStatusInputSchema = z.object({
  housekeepingStatus: housekeepingStatusEnum,
});

export const quickAddonInputSchema = z.object({
  serviceId: z.string().min(1, "กรุณาเลือกบริการ"),
  quantity: z.coerce.number().int().min(1).default(1),
});
