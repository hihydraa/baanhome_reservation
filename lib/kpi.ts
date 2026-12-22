import { prisma } from "@/lib/prisma";
import { loadPerformance } from "@/lib/performance";
import { loadPosMonth, type PosMonth } from "@/lib/pos-sheet";
import { accommodationExpectedTotal, banquetExpectedTotal } from "@/lib/payment-calc";
import { banquetRoomLabel } from "@/lib/banquet-room";
import { parseDateOnly, shiftDate, toDateOnlyString, todayDateOnly } from "@/lib/dates";
import { KPI_DEFS, gradeOf, scorePercent, targetsFor, type Grade, type KpiDef, type KpiKey, type Levels } from "@/lib/kpi-config";

/** A booking counts as a "งานจอง" when it is worth more than this (baht, VAT included). */
export const BOOKING_MIN_VALUE = 10_000;

export type KpiResult = {
  def: KpiDef;
  /** Null when the figure is not available yet (see `missing`). */
  value: number | null;
  levels: Levels | null;
  grade: Grade | null;
  /** Percent of the weight earned, 0–120. */
  scorePct: number | null;
  /** weight × scorePct / 100 */
  points: number | null;
  /** Why there is no value: waiting for typed-in input, or the POS sheet could not be read. */
  missing: "INPUT" | "POS" | null;
  /** Extra line under the value, e.g. a run-rate for the whole month. */
  hint: string | null;
  /** The same figure for the month before (null when it had none), for the up/down arrows. */
  prevValue: number | null;
};

/** How the month's sales stand against the "excellent" target at this point of the month. */
export type SalesPace = {
  elapsedDays: number;
  daysInMonth: number;
  remainingDays: number;
  /** The month's "excellent" sales target, and the share of it that should be done by now. */
  target: number;
  expectedToDate: number;
  /** Actual ÷ expected to date, as a percent. */
  toDatePct: number;
  /** Where the month ends if sales carry on at the same daily rate. */
  projected: number;
  /** What each remaining day must bring to reach the target (null once the month is over). */
  neededPerDay: number | null;
};

export type KpiMonth = {
  month: string;
  /** The month is still running, so cumulative figures are month-to-date. */
  inProgress: boolean;
  daysInMonth: number;
  elapsedDays: number;
  hasTargets: boolean;
  kpis: KpiResult[];
  /** Weighted points earned (max 120 when every KPI is above "exceed"), and how much of the 100 weight has a figure. */
  points: number;
  scoredWeight: number;
  sales: { food: number | null; accommodation: number; banquet: number; upcoming: number };
  inputs: { banquetCost: number | null; restaurantGp: number | null; evaluationPct: number | null; updatedByName: string | null; updatedAt: Date | null };
  warnings: string[];
  prevMonth: string;
  /** Weighted points of the month before, or null when it could not be worked out. */
  prevPoints: number | null;
  pace: SalesPace | null;
};

const daysIn = (month: string) => {
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
};

export type BigBooking = { id: string; kind: "BANQUET" | "STAY"; place: string; customer: string; date: string; total: number };

/** Bookings worth more than BOOKING_MIN_VALUE in the month: banquet events by event date, stays by check-in (a charter is one). */
export async function listBigBookings(from: Date, toExclusive: Date): Promise<BigBooking[]> {
  const [banquet, stays] = await Promise.all([
    prisma.banquetBooking.findMany({
      where: { status: { not: "CANCELLED" }, eventDate: { gte: from, lt: toExclusive } },
      include: { resource: true, addons: true },
    }),
    prisma.accommodationBooking.findMany({
      where: { status: { not: "CANCELLED" }, checkIn: { gte: from, lt: toExclusive } },
      include: { resource: true, addons: true },
    }),
  ]);
  const out: BigBooking[] = [];
  for (const b of banquet) {
    const total = banquetExpectedTotal(b, b.resource, b.addons, { type: b.discountType, value: b.discountValue }).expectedTotal;
    if (total > BOOKING_MIN_VALUE) out.push({ id: b.id, kind: "BANQUET", place: banquetRoomLabel(b), customer: b.customerName, date: toDateOnlyString(b.eventDate), total });
  }
  const units = new Map<string, { first: (typeof stays)[number]; total: number; rooms: number }>();
  for (const s of stays) {
    const key = s.charterGroupId ?? s.id;
    const cur = units.get(key) ?? { first: s, total: 0, rooms: 0 };
    cur.total += accommodationExpectedTotal(s, s.addons).expectedTotal;
    cur.rooms += 1;
    units.set(key, cur);
  }
  for (const u of units.values()) {
    if (u.total > BOOKING_MIN_VALUE) {
      out.push({
        id: u.first.id,
        kind: "STAY",
        place: u.rooms > 1 ? `เหมา ${u.rooms} ห้อง` : u.first.resource.name,
        customer: u.first.customerName,
        date: toDateOnlyString(u.first.checkIn),
        total: u.total,
      });
    }
  }
  return out.sort((a, b) => b.date.localeCompare(a.date));
}

export async function computeKpiMonth(month: string): Promise<Omit<KpiMonth, "prevMonth" | "prevPoints" | "pace">> {
  const today = todayDateOnly();
  const todayStr = toDateOnlyString(today);
  const monthStart = parseDateOnly(`${month}-01`);
  const days = daysIn(month);
  const monthEnd = parseDateOnly(`${month}-${String(days).padStart(2, "0")}`);
  const nextStart = shiftDate(monthEnd, 1);
  const inProgress = todayStr >= `${month}-01` && todayStr <= `${month}-${String(days).padStart(2, "0")}`;
  const future = todayStr < `${month}-01`;

  const [perf, pos, bigBookings, input] = await Promise.all([
    loadPerformance(month + "-01", toDateOnlyString(monthEnd)),
    future ? Promise.resolve(null) : loadPosMonth(month),
    listBigBookings(monthStart, nextStart).then((l) => l.length),
    // The typed-in figures live in a table added by a migration: until it has been applied, show the page without them.
    prisma.kpiMonthlyInput.findUnique({ where: { month } }).catch(() => "NO_TABLE" as const),
  ]);

  const warnings: string[] = [];
  if (input === "NO_TABLE") warnings.push("ยังไม่ได้อัปเดตฐานข้อมูล (ต้องรัน npm run db:deploy) จึงยังกรอกและแสดงตัวเลข GP/คะแนนประเมินไม่ได้");
  let posData: PosMonth | null = null;
  if (pos) {
    if ("error" in pos) warnings.push(`อ่านยอดขายร้านอาหารจาก Google Sheet ไม่สำเร็จ: ${pos.error}`);
    else posData = pos.data;
  }

  // Days the restaurant figures cover: the whole month once it is over, otherwise up to the last day with sales.
  const elapsedDays = future ? 0 : inProgress ? Number((posData?.lastDate ?? todayStr).slice(8, 10)) : days;
  const zone = (z: string) => perf.accommodationOcc.byZone.find((r) => r.zone === z)?.rate ?? null;
  const banquetRevenue = perf.revenue.banquet;
  const num = (v: unknown) => (v == null ? null : Number(v));
  const saved = input === "NO_TABLE" ? null : input;
  const banquetCost = num(saved?.banquetCost);
  const restaurantGp = num(saved?.restaurantGp);
  const evaluationPct = num(saved?.evaluationPct);

  const accommodationSales = perf.revenue.recognized.accommodation;
  const banquetSales = perf.revenue.recognized.banquet;
  const foodSales = posData ? posData.foodSales : null;
  const totalSales = foodSales == null ? null : foodSales + accommodationSales + banquetSales;

  const raw: Record<KpiKey, { value: number | null; missing?: "INPUT" | "POS"; hint?: string }> = {
    BOOKINGS: { value: future ? null : bigBookings },
    BILLS_PER_DAY: posData && elapsedDays > 0 ? { value: posData.foodBills / elapsedDays } : { value: null, missing: "POS" },
    BAHT_PER_BILL: posData && posData.foodBills > 0 ? { value: posData.foodSales / posData.foodBills } : { value: null, missing: "POS" },
    OCC_RESORT: { value: zone("RESORT") },
    OCC_POOL_VILLA: { value: zone("POOL_VILLA") },
    GP_RESTAURANT: restaurantGp == null ? { value: null, missing: "INPUT" } : { value: restaurantGp },
    GP_BANQUET:
      banquetCost == null
        ? { value: null, missing: "INPUT" }
        : banquetRevenue > 0
          ? { value: ((banquetRevenue - banquetCost) / banquetRevenue) * 100 }
          : { value: null },
    EVALUATION: evaluationPct == null ? { value: null, missing: "INPUT" } : { value: evaluationPct },
    TOTAL_SALES:
      totalSales == null
        ? { value: null, missing: "POS" }
        : {
            value: totalSales,
            hint:
              inProgress && elapsedDays >= 3
                ? `ถ้าขายได้เท่านี้ต่อวัน ทั้งเดือนประมาณ ${Math.round((totalSales / elapsedDays) * days).toLocaleString("th-TH")} บาท`
                : undefined,
          },
  };

  const kpis: KpiResult[] = KPI_DEFS.map((def) => {
    const r = raw[def.key];
    const levels = targetsFor(def.key, month);
    const hasValue = r.value != null;
    const scorePct = hasValue && levels ? scorePercent(r.value as number, levels) : null;
    return {
      def,
      value: r.value,
      levels,
      grade: hasValue && levels ? gradeOf(r.value as number, levels) : null,
      scorePct,
      points: scorePct == null ? null : (def.weight * scorePct) / 100,
      missing: r.missing ?? null,
      hint: r.hint ?? null,
      prevValue: null,
    };
  });

  return {
    month,
    inProgress,
    daysInMonth: days,
    elapsedDays,
    hasTargets: targetsFor("BOOKINGS", month) != null,
    kpis,
    points: kpis.reduce((s, k) => s + (k.points ?? 0), 0),
    scoredWeight: kpis.filter((k) => k.value != null).reduce((s, k) => s + k.def.weight, 0),
    sales: { food: foodSales, accommodation: accommodationSales, banquet: banquetSales, upcoming: perf.revenue.upcoming.total },
    inputs: {
      banquetCost,
      restaurantGp,
      evaluationPct,
      updatedByName: saved?.updatedByName ?? null,
      updatedAt: saved?.updatedAt ?? null,
    },
    warnings,
  };
}

const shiftMonth = (month: string, by: number) => {
  const [y, m] = month.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1 + by, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
};

/** The month's KPIs, each with the month before alongside, and the sales pace while the month is still running. */
export async function loadKpiMonth(month: string): Promise<KpiMonth> {
  const prevMonth = shiftMonth(month, -1);
  const [cur, prev] = await Promise.all([computeKpiMonth(month), computeKpiMonth(prevMonth).catch(() => null)]);

  const kpis = cur.kpis.map((k) => ({ ...k, prevValue: prev?.kpis.find((p) => p.def.key === k.def.key)?.value ?? null }));

  let pace: SalesPace | null = null;
  const sales = kpis.find((k) => k.def.key === "TOTAL_SALES");
  if (cur.inProgress && sales?.value != null && sales.levels && cur.elapsedDays > 0) {
    const target = sales.levels.excellent;
    const remaining = cur.daysInMonth - cur.elapsedDays;
    const expectedToDate = (target * cur.elapsedDays) / cur.daysInMonth;
    pace = {
      elapsedDays: cur.elapsedDays,
      daysInMonth: cur.daysInMonth,
      remainingDays: remaining,
      target,
      expectedToDate,
      toDatePct: expectedToDate > 0 ? (sales.value / expectedToDate) * 100 : 0,
      projected: (sales.value / cur.elapsedDays) * cur.daysInMonth,
      neededPerDay: remaining > 0 ? Math.max(0, (target - sales.value) / remaining) : null,
    };
  }

  return { ...cur, kpis, prevMonth, prevPoints: prev && prev.hasTargets ? prev.points : null, pace };
}

export type KpiSeriesPoint = {
  month: string;
  hasTargets: boolean;
  /** Later than this month: nothing to show yet. */
  future: boolean;
  points: number | null;
  sales: { food: number | null; accommodation: number; banquet: number };
  kpis: Partial<Record<KpiKey, { value: number | null; levels: Levels | null; grade: Grade | null }>>;
};

/** The `count` months up to and including `endMonth`, oldest first, for the trend charts and the half-year table. */
export async function loadKpiSeries(endMonth: string, count: number): Promise<KpiSeriesPoint[]> {
  const todayMonth = toDateOnlyString(todayDateOnly()).slice(0, 7);
  const months = Array.from({ length: count }, (_, i) => shiftMonth(endMonth, i - (count - 1)));
  return Promise.all(
    months.map(async (month): Promise<KpiSeriesPoint> => {
      if (month > todayMonth) return { month, hasTargets: targetsFor("BOOKINGS", month) != null, future: true, points: null, sales: { food: null, accommodation: 0, banquet: 0 }, kpis: {} };
      const m = await computeKpiMonth(month).catch(() => null);
      if (!m) return { month, hasTargets: false, future: false, points: null, sales: { food: null, accommodation: 0, banquet: 0 }, kpis: {} };
      return {
        month,
        hasTargets: m.hasTargets,
        future: false,
        points: m.hasTargets ? m.points : null,
        sales: { food: m.sales.food, accommodation: m.sales.accommodation, banquet: m.sales.banquet },
        kpis: Object.fromEntries(m.kpis.map((k) => [k.def.key, { value: k.value, levels: k.levels, grade: k.grade }])),
      };
    })
  );
}
