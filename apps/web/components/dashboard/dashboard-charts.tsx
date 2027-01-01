"use client";

import { useLocale, useTranslations } from "next-intl";
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
  ResponsiveContainer,
  PieChart,
  Pie,
  Cell,
  LineChart,
  Line,
} from "recharts";
import { formatCurrency, localeForCountry } from "@/lib/locale/format";

const SPECIES_COLORS: Record<string, string> = {
  Canine: "#3b82f6",
  Feline: "#f59e0b",
  Avian: "#10b981",
  Rabbit: "#8b5cf6",
  Reptile: "#ef4444",
  Equine: "#06b6d4",
  Other: "#6b7280",
};

type AppointmentChartPoint = {
  date: string;
  completed: number;
  scheduled: number;
  cancelled: number;
};

type SpeciesChartPoint = {
  name: string;
  value: number;
};

type RevenueChartPoint = {
  date: string;
  revenue: number;
};

type ProductionByDoctorPoint = {
  doctorName: string;
  production: number;
};

function PieLabel({
  cx,
  cy,
  midAngle,
  innerRadius,
  outerRadius,
  percent,
  name,
}: {
  cx: number;
  cy: number;
  midAngle: number;
  innerRadius: number;
  outerRadius: number;
  percent: number;
  name: string;
}) {
  const RADIAN = Math.PI / 180;
  const radius = innerRadius + (outerRadius - innerRadius) * 1.4;
  const x = cx + radius * Math.cos(-midAngle * RADIAN);
  const y = cy + radius * Math.sin(-midAngle * RADIAN);
  if (percent < 0.03) return null;
  return (
    <text
      x={x}
      y={y}
      fill="currentColor"
      className="text-xs fill-foreground"
      textAnchor={x > cx ? "start" : "end"}
      dominantBaseline="central"
    >
      {name} ({(percent * 100).toFixed(0)}%)
    </text>
  );
}

export function DashboardCharts({
  appointmentsByDay,
  speciesDistribution,
  revenueByDay,
  productionByDoctor,
  currency,
  country,
}: {
  appointmentsByDay: AppointmentChartPoint[];
  speciesDistribution: SpeciesChartPoint[];
  revenueByDay: RevenueChartPoint[];
  productionByDoctor: ProductionByDoctorPoint[];
  currency: string;
  country: string;
}) {
  const tr = useTranslations("dashboardDashboardCharts");
  const locale = useLocale();
  const species = useTranslations("species");
  // The dashboard API returns abbreviated English weekdays and PostgreSQL Mon DD labels.
  const weekday = new Intl.DateTimeFormat(locale, { weekday: "short", timeZone: "UTC" });
  const calendarDays = appointmentsByDay.map((point) => {
    const index = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(point.date);
    return index < 0 ? point : {
      ...point,
      date: weekday.format(Date.UTC(2023, 0, 1 + index)),
    };
  });
  const monthDay = new Intl.DateTimeFormat(locale, {
    day: "numeric", month: "short", timeZone: "UTC",
  });
  const revenueDays = revenueByDay.map((point) => {
    const [month, day] = point.date.split(" ");
    const index = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"].indexOf(month ?? "");
    if (index < 0 || !day || !/^\d{2}$/.test(day) || locale === "en") return point;
    // A leap year preserves February 29 in labels that carry no year.
    return { ...point, date: monthDay.format(Date.UTC(2000, index, Number(day))) };
  });
  const speciesData = speciesDistribution.map((point) => {
    const key = point.name.toLowerCase() as Parameters<typeof species.has>[0];
    return { ...point, name: species.has(key) ? species(key) : point.name };
  });
  const fmtMoney = (value: number) => formatCurrency(value, currency, country);
  const fmtAxisMoney = (value: number) =>
    new Intl.NumberFormat(localeForCountry(country), {
      style: "currency",
      currency: currency.toUpperCase(),
      minimumFractionDigits: 0,
      maximumFractionDigits: 0,
    }).format(value);

  return (
    <>
      <div className="grid gap-4 md:grid-cols-2">
        <div className="rounded-lg border border-border bg-card p-6">
          <h2 className="mb-4 font-heading text-lg font-semibold">
            {tr("appointmentsThisWeek")}
          </h2>
          <ResponsiveContainer width="100%" height={300}>
            <BarChart data={calendarDays}>
              <CartesianGrid strokeDasharray="3 3" className="stroke-border" />
              <XAxis
                dataKey="date"
                className="text-xs fill-muted-foreground"
                tick={{ fontSize: 12 }}
              />
              <YAxis
                allowDecimals={false}
                className="text-xs fill-muted-foreground"
                tick={{ fontSize: 12 }}
              />
              <Tooltip
                contentStyle={{
                  backgroundColor: "hsl(var(--card))",
                  border: "1px solid hsl(var(--border))",
                  borderRadius: "0.5rem",
                  fontSize: "0.875rem",
                }}
              />
              <Legend wrapperStyle={{ fontSize: "0.75rem" }} />
              <Bar
                dataKey="completed"
                name={tr("completed")}
                stackId="a"
                fill="#22c55e"
                radius={[0, 0, 0, 0]}
              />
              <Bar
                dataKey="scheduled"
                name={tr("scheduled")}
                stackId="a"
                fill="#3b82f6"
                radius={[0, 0, 0, 0]}
              />
              <Bar
                dataKey="cancelled"
                name={tr("cancelled")}
                stackId="a"
                fill="#ef4444"
                radius={[4, 4, 0, 0]}
              />
            </BarChart>
          </ResponsiveContainer>
        </div>

        <div className="rounded-lg border border-border bg-card p-6">
          <h2 className="mb-4 font-heading text-lg font-semibold">
            {tr("speciesDistribution")}
          </h2>
          <ResponsiveContainer width="100%" height={300}>
            <PieChart>
              <Pie
                data={speciesData}
                cx="50%"
                cy="50%"
                outerRadius={100}
                dataKey="value"
                label={PieLabel}
              >
                {speciesDistribution.map((entry) => (
                  <Cell
                    key={entry.name}
                    fill={SPECIES_COLORS[entry.name] ?? "#6b7280"}
                  />
                ))}
              </Pie>
              <Tooltip
                contentStyle={{
                  backgroundColor: "hsl(var(--card))",
                  border: "1px solid hsl(var(--border))",
                  borderRadius: "0.5rem",
                  fontSize: "0.875rem",
                }}
              />
            </PieChart>
          </ResponsiveContainer>
        </div>
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        <div className="rounded-lg border border-border bg-card p-6">
          <h2 className="mb-4 font-heading text-lg font-semibold">
            {tr("netCollectionsLast30Days")}
          </h2>
          <ResponsiveContainer width="100%" height={300}>
            <LineChart data={revenueDays}>
              <CartesianGrid strokeDasharray="3 3" className="stroke-border" />
              <XAxis
                dataKey="date"
                className="text-xs fill-muted-foreground"
                tick={{ fontSize: 12 }}
              />
              <YAxis
                className="text-xs fill-muted-foreground"
                tick={{ fontSize: 12 }}
                tickFormatter={fmtAxisMoney}
              />
              <Tooltip
                contentStyle={{
                  backgroundColor: "hsl(var(--card))",
                  border: "1px solid hsl(var(--border))",
                  borderRadius: "0.5rem",
                  fontSize: "0.875rem",
                }}
                formatter={(value: number) => [fmtMoney(value), tr("netCollections")]}
              />
              <Line
                type="monotone"
                dataKey="revenue"
                name={tr("netCollections")}
                stroke="#0d9488"
                strokeWidth={2}
                dot={false}
                activeDot={{ r: 4, fill: "#0d9488" }}
              />
            </LineChart>
          </ResponsiveContainer>
        </div>

        <div className="rounded-lg border border-border bg-card p-6">
          <h2 className="mb-4 font-heading text-lg font-semibold">
            {tr("netCollectionsByDoctorMTD")}
          </h2>
          <ResponsiveContainer width="100%" height={300}>
            <BarChart
              data={productionByDoctor.map((row) => row.doctorName === "Unassigned"
              ? { ...row, doctorName: tr("unassigned") }
              : row)}
              layout="vertical"
              margin={{ left: 16, right: 24 }}
            >
              <CartesianGrid strokeDasharray="3 3" className="stroke-border" />
              <XAxis
                type="number"
                className="text-xs fill-muted-foreground"
                tick={{ fontSize: 12 }}
                tickFormatter={fmtAxisMoney}
              />
              <YAxis
                dataKey="doctorName"
                type="category"
                width={120}
                className="text-xs fill-muted-foreground"
                tick={{ fontSize: 12 }}
              />
              <Tooltip
                contentStyle={{
                  backgroundColor: "hsl(var(--card))",
                  border: "1px solid hsl(var(--border))",
                  borderRadius: "0.5rem",
                  fontSize: "0.875rem",
                }}
                formatter={(value: number) => [fmtMoney(value), tr("netCollections")]}
              />
              <Bar
                dataKey="production"
                name={tr("netCollections")}
                fill="#14b8a6"
                radius={[0, 4, 4, 0]}
              />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>
    </>
  );
}
